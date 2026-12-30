import { createRoot } from 'react-dom/client'
import {
  clearLegacyChatData,
  hydrateBasicSettings,
  hydrateApiProfiles,
  initializeDeviceStorage,
  reportDeviceStorageError,
} from './services/localDeviceStorage.js'
import './app/theme.css'
import './app/global.css'

const start = async () => {
  let storageError: unknown
  try {
    await initializeDeviceStorage()
    await hydrateApiProfiles()
    await hydrateBasicSettings()
    await clearLegacyChatData()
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
  }
}

void start()
