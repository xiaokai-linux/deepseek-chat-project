import { createRoot } from 'react-dom/client'
import {
  hydrateBasicSettings,
  hydrateApiProfiles,
  initializeDeviceStorage,
  reportDeviceStorageError,
} from './services/localDeviceStorage.js'
import { initializeChatStorage } from './services/chat/db.js'
import './app/theme.css'
import './app/global.css'

const start = async () => {
  let storageError: unknown
  let chatStorageFallback = false
  try {
    await initializeDeviceStorage()
    await hydrateApiProfiles()
    await hydrateBasicSettings()
    chatStorageFallback = (await initializeChatStorage()).fallback
  } catch (error) {
    storageError = error
    reportDeviceStorageError('initialize Android local files', error)
  }

  const [{ App }, { setupTheme }, { ensureKatex }] = await Promise.all([
    import('./app/App.js'),
    import('./app/theme.js'),
    import('./services/markdown/katex.js'),
  ])
  ensureKatex()
  setupTheme()
  createRoot(document.getElementById('root') as HTMLElement).render(<App />)
  if (storageError) {
    const { showToast } = await import('./components/base/toastState.js')
    showToast({ key: 'deviceStorageInitFailed' })
  } else if (chatStorageFallback) {
    const { showToast } = await import('./components/base/toastState.js')
    showToast({ key: 'chatStorageFallbackNotice', type: 'error' })
  }
}

void start()
