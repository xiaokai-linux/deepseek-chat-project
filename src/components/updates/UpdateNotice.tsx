import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  checkForAppUpdate,
  getDomesticApkMirrorUrl,
  type AppUpdate,
} from '../../services/updateCheck.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import styles from './UpdateNotice.module.css'

export const UpdateNotice = () => {
  const [update, setUpdate] = useState<AppUpdate | null>(null)

  useEffect(() => {
    let active = true
    const check = () => {
      void checkForAppUpdate()
        .then((available) => {
          if (
            active &&
            available &&
            sessionStorage.getItem('chat-demo:update-dismissed') !== 'true'
          ) {
            setUpdate(available)
          }
        })
        .catch((error: unknown) => {
          // eslint-disable-next-line no-console
          console.warn('[updates] unable to check for a new APK', error)
        })
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        check()
      }
    }
    check()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  const dismiss = () => {
    sessionStorage.setItem('chat-demo:update-dismissed', 'true')
    setUpdate(null)
  }

  return update ? (
    <UpdateDialog update={update} onClose={dismiss} />
  ) : null
}

/** 版本更新详情与下载入口：手动检查更新和自动提示共用。 */
export const UpdateDialog = ({
  update,
  onClose,
}: {
  update: AppUpdate
  onClose: () => void
}) => {
  const t = useTranslate()
  const openDownload = (url: string) => {
    window.open(url, '_system')
  }
  return (
    <Modal
      title={t('updateAvailableTitle')}
      closable
      onClose={onClose}
      footer={
        <div className={styles.actions}>
          <Button variant="outlined" size="m" onClick={onClose}>
            {t('updateLater')}
          </Button>
          <Button variant="outlined" size="m" onClick={() => openDownload(update.releaseUrl)}>
            {t('updateDownloadOfficial')}
          </Button>
          <Button
            variant="primary"
            size="m"
            onClick={() => openDownload(getDomesticApkMirrorUrl(update.apkUrl))}
          >
            {t('updateDownloadMirror')}
          </Button>
        </div>
      }
    >
      <div className={styles.details}>
        <strong>{t('updateAvailableVersion', { version: update.version })}</strong>
        <p>{t('updateInstallNote')}</p>
        {update.requiresReinstall ? <p>{t('updateReinstallWarning')}</p> : null}
        {update.notes ? <pre>{update.notes}</pre> : null}
      </div>
    </Modal>
  )
}
