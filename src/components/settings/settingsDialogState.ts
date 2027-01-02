import { create } from 'zustand'
import { hasUsableProfile } from '../../services/settings.js'

/** 设置弹窗的分组：通用设置 / API 配置与模型 / Token 用量 / 数据管理 / 版本与更新 */
export type SettingsSection = 'general' | 'api' | 'usage' | 'data' | 'about'

/** 设置弹窗：侧边栏底部、没有可用配置时的操作与 401 提示都可以打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
}))

export const openSettings = (section: SettingsSection) =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

/** 没有可用 API 配置时打开设置并选中「API 配置与模型」，返回是否已有可用配置 */
export const ensureApiKey = () => {
  if (hasUsableProfile()) {
    return true
  }
  openSettings('api')
  return false
}
