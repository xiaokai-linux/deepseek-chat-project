import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16, IconPhotoErrorFill20 } from '../base/icons.js'
import { isTopModalToken, popModalToken, pushModalToken, type ModalToken } from '../base/Modal.js'
import { closeImageViewer, useImageViewer } from './imageViewerState.js'
import { useImageViewerGestures } from './useImageViewerGestures.js'
import styles from './ImageViewer.module.css'

/**
 * 全屏图片查看器。
 * - 图片按屏幕可用区域等比缩放（object-fit: contain），横竖图、旋转屏幕都不会溢出；
 * - 轻触图片或四周黑色区域立即关闭返回对话；右上角关闭按钮始终可点；
 * - 保留双指捏合 / 缩放后拖动，但不再用双击缩放，避免单击退出被双击判定吞掉。
 */
export const ImageViewer = () => {
  const t = useTranslate()
  const hintId = useId()
  const open = useImageViewer((state) => state.open)
  const src = useImageViewer((state) => state.src)
  const name = useImageViewer((state) => state.name)
  const trigger = useImageViewer((state) => state.trigger)
  const [failed, setFailed] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const wasOpenRef = useRef(false)
  const { view, reset, measure, handlers } = useImageViewerGestures({
    onClose: closeImageViewer,
  })

  const close = useCallback(() => {
    closeImageViewer()
  }, [])

  // 打开时登记弹窗栈（Esc 只关最上层）、聚焦关闭按钮；关闭时注销并把焦点还给触发元素
  useEffect(() => {
    if (!open) {
      return
    }
    const token: ModalToken = {}
    pushModalToken(token)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopModalToken(token)) {
        close()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    closeRef.current?.focus({ preventScroll: true })
    return () => {
      popModalToken(token)
      document.removeEventListener('keydown', onKeyDown)
      // 关闭后焦点回到原缩略图；缩略图仍挂载，不影响其持有的 url
      requestAnimationFrame(() => trigger?.focus({ preventScroll: true }))
    }
  }, [open, close, trigger])

  // 每次打开重置缩放与加载失败态
  useEffect(() => {
    if (open) {
      setFailed(false)
      reset()
    }
  }, [open, reset])

  // 关闭后的短暂点击保护：避免连点/触摸穿透把刚关闭的查看器又点开
  useEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = open
    if (!wasOpen || open) {
      return
    }
    const swallowClick = (event: MouseEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    document.addEventListener('click', swallowClick, true)
    const timer = window.setTimeout(() => {
      document.removeEventListener('click', swallowClick, true)
    }, 350)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('click', swallowClick, true)
    }
  }, [open])

  // 横竖屏切换 / 地址栏显隐后重新测量舞台，保证缩放后的平移边界正确
  useEffect(() => {
    if (!open) {
      return
    }
    const stage = stageRef.current
    const update = () => measure(imageRef.current, canvasRef.current)
    const frame = window.requestAnimationFrame(update)
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => update())
    if (stage) {
      observer?.observe(stage)
    }
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
      observer?.disconnect()
    }
  }, [open, measure])

  if (!open || !src) {
    return null
  }

  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      aria-describedby={hintId}
    >
      {/* 手势舞台铺满视口，外层留出顶部标题栏与底部提示的安全区域 */}
      <div ref={stageRef} className={styles.stage} {...handlers}>
        <div ref={canvasRef} className={styles.canvas}>
          {failed ? (
            <div className={styles.failed}>
              <span className={styles.failedIcon}>
                <IconPhotoErrorFill20 />
              </span>
              <span className={styles.failedName}>{name}</span>
            </div>
          ) : (
            <img
              ref={imageRef}
              className={styles.image}
              src={src}
              alt={name}
              draggable={false}
              style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})` }}
              onLoad={() => measure(imageRef.current, canvasRef.current)}
              onError={() => setFailed(true)}
            />
          )}
        </div>
      </div>
      <div className={styles.topBar}>
        <span className={styles.name}>{name}</span>
        <button
          ref={closeRef}
          type="button"
          className={styles.closeButton}
          aria-label={t('close')}
          onClick={close}
        >
          <IconCloseOutline16 />
        </button>
      </div>
      <div id={hintId} className={styles.hint}>
        {t(failed ? 'imageViewerTapToClose' : 'imageViewerHint')}
      </div>
    </div>,
    document.body
  )
}
