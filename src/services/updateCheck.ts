import { Capacitor } from '@capacitor/core'

const RELEASE_URL =
  'https://api.github.com/repos/xiaokai-linux/deepseek-chat-project/releases/latest'
const LAST_CHECK_KEY = 'chat-demo:release-check-at'
const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000

type GitHubRelease = {
  tag_name?: unknown
  html_url?: unknown
  body?: unknown
  assets?: unknown
}

export type AppUpdate = {
  version: string
  notes: string
  releaseUrl: string
  apkUrl: string
  requiresReinstall: boolean
}

/** 仅 Android 原生应用支持应用内检查并下载更新。 */
export const supportsAppUpdate = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

const parseVersion = (value: string): number[] | null => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(value.trim())
  return match ? match.slice(1, 4).map(Number) : null
}

const isNewerVersion = (candidate: string, current: string): boolean => {
  const next = parseVersion(candidate)
  const installed = parseVersion(current)
  if (!next || !installed) {
    return false
  }
  for (let index = 0; index < next.length; index += 1) {
    if (next[index] !== installed[index]) {
      return next[index] > installed[index]
    }
  }
  return false
}

export const checkForAppUpdate = async (
  options: { force?: boolean } = {}
): Promise<AppUpdate | null> => {
  if (!supportsAppUpdate()) {
    return null
  }
  const lastCheck = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0)
  if (
    !options.force &&
    Number.isFinite(lastCheck) &&
    Date.now() - lastCheck < CHECK_INTERVAL_MS
  ) {
    return null
  }

  const response = await fetch(RELEASE_URL, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    throw new Error(`GitHub release check failed with HTTP ${response.status}`)
  }
  const release: GitHubRelease = await response.json()
  if (typeof release.tag_name !== 'string' || !Array.isArray(release.assets)) {
    throw new Error('GitHub latest release has an invalid format')
  }
  localStorage.setItem(LAST_CHECK_KEY, String(Date.now()))
  if (!isNewerVersion(release.tag_name, __APP_VERSION__)) {
    return null
  }
  const apk = release.assets.find(
    (asset): asset is { name: string; browser_download_url: string } =>
      typeof asset === 'object' &&
      asset !== null &&
      'name' in asset &&
      typeof asset.name === 'string' &&
      asset.name.toLowerCase().endsWith('.apk') &&
      'browser_download_url' in asset &&
      typeof asset.browser_download_url === 'string'
  )
  if (!apk) {
    return null
  }
  return {
    version: release.tag_name.replace(/^v/, ''),
    notes: typeof release.body === 'string' ? release.body : '',
    releaseUrl: typeof release.html_url === 'string' ? release.html_url : RELEASE_URL,
    apkUrl: apk.browser_download_url,
    requiresReinstall: isNewerVersion('0.1.5', __APP_VERSION__),
  }
}

export const getDomesticApkMirrorUrl = (apkUrl: string): string =>
  `https://gh-proxy.com/${apkUrl}`
