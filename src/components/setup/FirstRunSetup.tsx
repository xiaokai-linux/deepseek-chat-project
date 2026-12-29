import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useTranslate, type TranslationMessage } from '../../i18n/index.js'
import { verifyCredentials } from '../../services/api/client.js'
import {
  normalizeBaseUrl,
  normalizeCredential,
  toRequestConfig,
  validateProfileInput,
  type ApiProfile,
  type ApiProfileKind,
} from '../../services/apiProfiles.js'
import { isAndroidApp } from '../../services/localDeviceStorage.js'
import { addApiProfile, useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { closeSettings } from '../settings/settingsDialogState.js'
import { describeVerifyError } from '../settings/verifyErrorMessage.js'
import styles from './FirstRunSetup.module.css'

const DEFAULT_PROFILE_NAME = 'Default'

const uniqueProfileName = (profiles: ApiProfile[]): string => {
  if (!profiles.some((profile) => profile.name === DEFAULT_PROFILE_NAME)) {
    return DEFAULT_PROFILE_NAME
  }
  let index = 2
  while (profiles.some((profile) => profile.name === `${DEFAULT_PROFILE_NAME} ${index}`)) {
    index += 1
  }
  return `${DEFAULT_PROFILE_NAME} ${index}`
}

/**
 * 首次进入（本机还没有可用 API 配置）时的配置页：
 * 必须填写 API 凭据和 Base URL 并校验通过后才保存进入；之后启动直接读取本机配置。
 */
export const FirstRunSetup = () => {
  const t = useTranslate()
  const [kind, setKind] = useState<ApiProfileKind>('direct')
  const [baseUrl, setBaseUrl] = useState(__API_ORIGIN__)
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState<TranslationMessage | null>(null)
  const [verifying, setVerifying] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => {
    // 首次配置页与设置弹窗互斥，避免配置完成后残留弹窗
    closeSettings()
    return () => {
      controllerRef.current?.abort()
    }
  }, [])

  const submit = async () => {
    if (verifying) {
      return
    }
    const state = useSettings.getState()
    const name = uniqueProfileName(state.profiles)
    const input = {
      name,
      baseUrl,
      kind,
      apiKey,
      model: '',
      providerId: '',
      note: '',
    }
    const validation = validateProfileInput(input, {
      version: 1,
      profiles: state.profiles,
      activeId: state.activeProfileId,
    })
    if (validation) {
      setError(validation)
      return
    }
    setVerifying(true)
    setError(null)
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      const profile: ApiProfile = {
        id: '',
        name,
        baseUrl: normalizeBaseUrl(baseUrl),
        kind,
        apiKey: normalizeCredential(kind, apiKey),
        model: '',
        providerId: '',
        createdAt: 0,
        updatedAt: 0,
      }
      await verifyCredentials(toRequestConfig(profile), controller.signal)
      if (controller.signal.aborted) {
        return
      }
      addApiProfile(input)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(describeVerifyError(cause))
      }
    } finally {
      if (!controller.signal.aborted) {
        setVerifying(false)
      }
    }
  }

  const credentialLabel = kind === 'direct' ? 'apiProfileApiKeyLabel' : 'apiProfileGatewayPasswordLabel'
  const credentialPlaceholder =
    kind === 'direct' ? 'apiProfileApiKeyPlaceholder' : 'serverPasswordPlaceholder'

  return (
    <div className={styles.page}>
      <form
        className={styles.card}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className={styles.header}>
          <h1 className={styles.title}>{t('firstRunTitle')}</h1>
          <p className={styles.description}>{t('firstRunDescription')}</p>
        </div>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>{t('apiProfileKindLabel')}</span>
          <div
            className={styles.kindRow}
            role="radiogroup"
            aria-label={t('apiProfileKindLabel')}
          >
            {(['direct', 'gateway'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={kind === value}
                className={clsx(styles.kindOption, kind === value && styles.kindOptionSelected)}
                onClick={() => {
                  setKind(value)
                  // 切换到自建网关时清掉官方默认地址，避免误把后端访问密码发往官方接口
                  if (value === 'gateway' && baseUrl === __API_ORIGIN__) {
                    setBaseUrl('')
                  } else if (value === 'direct' && baseUrl === '') {
                    setBaseUrl(__API_ORIGIN__)
                  }
                  setError(null)
                }}
              >
                {t(value === 'direct' ? 'apiProfileKindDirect' : 'apiProfileKindGateway')}
              </button>
            ))}
          </div>
          <span className={styles.hint}>
            {t(kind === 'direct' ? 'apiProfileKindDirectHint' : 'apiProfileKindGatewayHint')}
          </span>
        </div>

        <label className={styles.field}>
          <span className={styles.fieldLabel}>
            {t('apiProfileBaseUrlLabel')}
            <span className={styles.fieldRequired}>*</span>
          </span>
          <input
            className={styles.input}
            type="url"
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            placeholder={t('apiProfileBaseUrlPlaceholder')}
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value)
              setError(null)
            }}
          />
        </label>

        <label className={styles.field}>
          <span className={styles.fieldLabel}>
            {t(credentialLabel)}
            <span className={styles.fieldRequired}>*</span>
          </span>
          <input
            className={styles.input}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={t(credentialPlaceholder)}
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value)
              setError(null)
            }}
          />
        </label>

        {error ? (
          <div className={styles.error} role="alert">
            {t(error.key, error.params)}
          </div>
        ) : null}

        <Button variant="primary" size="l" block type="submit" disabled={verifying}>
          {t(verifying ? 'apiKeyVerifying' : 'firstRunSubmit')}
        </Button>

        <p className={styles.hint}>
          {t(isAndroidApp() ? 'firstRunStorageHintAndroid' : 'firstRunStorageHint')}
        </p>
      </form>
    </div>
  )
}
