import { create } from 'zustand'

/**
 * 图片查看器的全局状态。
 * 只存缩略图已经持有的 URL 字符串，**不新建任何 blob**；
 * 关闭时也**不 revoke**（缩略图组件仍然挂载并持有该 url）。
 */
type ImageViewerState = {
  open: boolean
  src: string | null
  name: string
  /** 打开查看器的触发元素；关闭后焦点回到它 */
  trigger: HTMLElement | null
}

export const useImageViewer = create<ImageViewerState>(() => ({
  open: false,
  src: null,
  name: '',
  trigger: null,
}))

export type ImageViewerPayload = { src: string; name: string; trigger: HTMLElement | null }

export const openImageViewer = (payload: ImageViewerPayload) =>
  useImageViewer.setState({ open: true, ...payload })

export const closeImageViewer = () =>
  useImageViewer.setState({ open: false, src: null, name: '', trigger: null })
