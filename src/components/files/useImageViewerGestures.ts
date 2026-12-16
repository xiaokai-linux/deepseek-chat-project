import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

/** 单击判定的最大位移：超过即视为拖动 / 平移，不关闭（留出手机触屏的轻微抖动余量） */
export const TAP_MOVE_THRESHOLD = 16
export const MIN_SCALE = 1
export const MAX_SCALE = 4

type Point = { x: number; y: number }

type Gesture = {
  startX: number
  startY: number
  /** 位移是否已超过阈值（拖动 / 平移） */
  moved: boolean
  /** 本次手势期间是否出现过第二根手指；为 true 时本次手势全程不关闭 */
  multi: boolean
}

type Pinch = {
  distance: number
  startScale: number
  midX: number
  midY: number
  startTx: number
  startTy: number
}

type View = { scale: number; tx: number; ty: number }

type Metrics = { naturalWidth: number; naturalHeight: number; width: number; height: number }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/**
 * 全屏查看器的手势状态机：单击关闭 / 双指捏合 / 缩放态单指平移。
 *
 * 单击关闭不再等待双击判定：pointerup 只记录「这是一次单击」，真正的关闭放在随后
 * 的 click 事件里，这样既能立即响应单指轻触，又不会出现关闭后 click 穿透到聊天页的问题。
 * 出现第二根手指、拖动超过阈值或触摸被系统取消时，本次手势都不会关闭查看器。
 */
export const useImageViewerGestures = ({ onClose }: { onClose: () => void }) => {
  const [view, setView] = useState<View>({ scale: MIN_SCALE, tx: 0, ty: 0 })
  const viewRef = useRef<View>({ scale: MIN_SCALE, tx: 0, ty: 0 })
  const pointersRef = useRef(new Map<number, Point>())
  const gestureRef = useRef<Gesture | null>(null)
  const pinchRef = useRef<Pinch | null>(null)
  const metricsRef = useRef<Metrics>({ naturalWidth: 0, naturalHeight: 0, width: 0, height: 0 })
  /** 上一次 pointerup 是否是合格的单击；由紧随其后的 click 消费 */
  const tapReadyRef = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  /**
   * 限制平移范围，避免图片被拖出视口。
   * 基准是 contain 后的显示尺寸，再乘以当前缩放。
   */
  const clampView = useCallback((next: View): View => {
    if (next.scale <= MIN_SCALE) {
      return { scale: MIN_SCALE, tx: 0, ty: 0 }
    }
    const { naturalWidth, naturalHeight, width, height } = metricsRef.current
    if (naturalWidth === 0 || naturalHeight === 0 || width === 0 || height === 0) {
      return next
    }
    const ratio = Math.min(width / naturalWidth, height / naturalHeight)
    const displayWidth = naturalWidth * ratio * next.scale
    const displayHeight = naturalHeight * ratio * next.scale
    const maxTx = Math.max(0, (displayWidth - width) / 2)
    const maxTy = Math.max(0, (displayHeight - height) / 2)
    return {
      scale: next.scale,
      tx: clamp(next.tx, -maxTx, maxTx),
      ty: clamp(next.ty, -maxTy, maxTy),
    }
  }, [])

  const applyView = useCallback(
    (next: View) => {
      const clamped = clampView(next)
      viewRef.current = clamped
      setView(clamped)
    },
    [clampView]
  )

  const measure = useCallback((image: HTMLImageElement | null, stage: HTMLDivElement | null) => {
    if (!image || !stage) {
      return
    }
    metricsRef.current = {
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
      width: stage.clientWidth,
      height: stage.clientHeight,
    }
  }, [])

  /** 每次打开都回到未缩放、未平移的初始态 */
  const reset = useCallback(() => {
    tapReadyRef.current = false
    pointersRef.current.clear()
    gestureRef.current = null
    pinchRef.current = null
    applyView({ scale: MIN_SCALE, tx: 0, ty: 0 })
  }, [applyView])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    tapReadyRef.current = false
    const pointers = pointersRef.current
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size === 1) {
      gestureRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        multi: false,
      }
      pinchRef.current = null
      return
    }
    // 任何多指参与 → 本次手势整体作废，绝不关闭
    if (gestureRef.current) {
      gestureRef.current.multi = true
    }
    const [first, second] = [...pointers.values()]
    if (first && second) {
      const mid = midpoint(first, second)
      pinchRef.current = {
        distance: distance(first, second) || 1,
        startScale: viewRef.current.scale,
        midX: mid.x,
        midY: mid.y,
        startTx: viewRef.current.tx,
        startTy: viewRef.current.ty,
      }
    }
  }, [])

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const pointers = pointersRef.current
      const previous = pointers.get(event.pointerId)
      if (!previous) {
        return
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      const pinch = pinchRef.current
      if (pinch && pointers.size >= 2) {
        const [first, second] = [...pointers.values()]
        const mid = midpoint(first, second)
        applyView({
          scale: clamp(
            (pinch.startScale * distance(first, second)) / pinch.distance,
            MIN_SCALE,
            MAX_SCALE
          ),
          tx: pinch.startTx + (mid.x - pinch.midX),
          ty: pinch.startTy + (mid.y - pinch.midY),
        })
        return
      }
      const gesture = gestureRef.current
      if (!gesture || gesture.multi) {
        return
      }
      if (
        !gesture.moved &&
        Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) >
          TAP_MOVE_THRESHOLD
      ) {
        gesture.moved = true
      }
      // 缩放态下，单指拖动是平移，不是关闭；未超过阈值的小抖动不移动图片
      if (gesture.moved && viewRef.current.scale > MIN_SCALE) {
        applyView({
          scale: viewRef.current.scale,
          tx: viewRef.current.tx + (event.clientX - previous.x),
          ty: viewRef.current.ty + (event.clientY - previous.y),
        })
      }
    },
    [applyView]
  )

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current
    pointers.delete(event.pointerId)
    if (pointers.size > 0) {
      // 还有手指未抬起，继续当前手势
      return
    }
    const gesture = gestureRef.current
    gestureRef.current = null
    pinchRef.current = null
    tapReadyRef.current = !!gesture && !gesture.multi && !gesture.moved
  }, [])

  const onPointerCancel = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current
    pointers.delete(event.pointerId)
    tapReadyRef.current = false
    if (pointers.size === 0) {
      gestureRef.current = null
      pinchRef.current = null
    } else if (gestureRef.current) {
      gestureRef.current.multi = true
      pinchRef.current = null
    }
  }, [])

  /** 单击图片或四周黑色区域：pointerup 已判定为单击，这里直接关闭 */
  const onClick = useCallback(() => {
    if (!tapReadyRef.current) {
      return
    }
    tapReadyRef.current = false
    onCloseRef.current()
  }, [])

  return {
    view,
    reset,
    measure,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClick },
  }
}
