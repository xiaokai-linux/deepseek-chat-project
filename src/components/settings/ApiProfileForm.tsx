import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate, type TranslationMessage } from '../../i18n/index.js'
import { ApiError, verifyCredentials } from '../../services/api/client.js'
import { classifyApiError } from '../../services/api/errors.js'
import {
  normalizeBaseUrl,
  toRequestConfig,
  validateProfileInput,
  type ApiProfile,
  type ApiProfileInput,
  type ApiProfileKind,
} from '../../services/apiProfiles.js'
import { addApiProfile, updateApiProfile, useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { IconEditOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import styles from './ApiProfiles.module.css'

/** 凭据校验失败时显示在表单内的可读原因 */
const describeVerifyError = (cause: unknown): TranslationMessage => {
  const condition = classifyApiError(cause)
  if (condition === 'unauthorized') {
    if (cause instanceof ApiError && /invalid backend access password/i.test(cause.message)) {
      return { key: 'serverPasswordInvalid' }
    }
    return { key: 'apiProfileVerifyInvalid' }
  }
  if (condition === 'network') {
    return { key: 'commonNetworkErrorToast' }
  }
  return {
    key: 'apiProfileVerifyFailed',
    params: { message: cause instanceof Error ? cause.message : String(cause) },
  }
}

/**
 * 新增 / 编辑 API 配置的表单弹窗。
 * 保存前先用临时配置校验凭据（P1-3），校验失败不落盘。
 */
export const ApiProfileForm = ({
  profile,
  onClose,
  onSaved,
}: {
  /** 传入表示编辑，缺省表示新增 */
  profile?: ApiProfile
  onClose: () => void
  onSaved: () => void
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const profiles = useSettings((state) => state.profiles)
  const activeProfileId = useSettings((state) => state.activeProfileId)
  const [name, setName] = useState(profile?.name ?? '')
  const [baseUrl, setBaseUrl] = useState(profile?.baseUrl ?? '')
  const [kind, setKind] = useState<ApiProfileKind>(profile?.kind ?? 'direct')
  const [apiKey, setApiKey] = useState(profile?.apiKey ?? '')
  const [keyEditing, setKeyEditing] = useState(profile === undefined)
  const [providerId, setProviderId] = useState(profile?.providerId ?? '')
  const [note, setNote] = useState(profile?.note ?? '')
  const [advanced, setAdvanced] = useState(false)
  const [error, setError] = useState<TranslationMessage | null>(null)
  const [verifying, setVerifying] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(
    () => () => {
      controllerRef.current?.abort()
    },
    []
  )

  const input: ApiProfileInput = { name, baseUrl, kind, apiKey, providerId, note }

  const submit = async () => {
    if (verifying) {
      return
    }
    const validation = validateProfileInput(
      input,
      { version: 1, profiles, activeId: activeProfileId },
      profile?.id
    )
    if (validation) {
      setError(validation)
      return
    }
    setVerifying(true)
    setError(null)
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      await verifyCredentials(
        toRequestConfig({
          id: profile?.id ?? '',
          name: name.trim(),
          baseUrl: normalizeBaseUrl(baseUrl),
          kind,
          apiKey,
          model: profile?.model ?? '',
          providerId: providerId.trim(),
          createdAt: 0,
          updatedAt: 0,
        }),
        controller.signal
      )
      if (controller.signal.aborted) {
        return
      }
      if (profile) {
        updateApiProfile(profile.id, input)
      } else {
        addApiProfile(input)
      }
      onSaved()
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(describeVerifyError(cause))
      }
    } finally {
      setVerifying(false)
    }
  }

  const savedKeyMask = '*'.repeat(Math.max(apiKey.length, 1))

  return (
    <Modal
      title={t(profile ? 'apiProfileFormEditTitle' : 'apiProfileFormAddTitle')}
      closable
      className={styles.formDialog}
      mainClassName={styles.formMain}
      onClose={onClose}
      footer={
        <div className={styles.formActions}>
          <Button
            variant="outlined"
            size="m"
            className={styles.formActionButton}
            disabled={verifying}
            onClick={onClose}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            size="m"
            className={styles.formActionButton}
            disabled={verifying}
            onClick={() => void submit()}
          >
            {t(verifying ? 'apiKeyVerifying' : 'save')}
          </Button>
        </div>
      }
    >
      <label className={styles.field}>
        <span className={styles.fieldLabel}>
          {t('apiProfileNameLabel')}
          <span className={styles.fieldRequired}>*</span>
        </span>
        <input
          className={styles.input}
          type="text"
          autoComplete="off"
          spellCheck={false}
          // 移动端打开时不弹键盘，点编辑后才聚焦
          autoFocus={!isMobile}
          placeholder={t('apiProfileNamePlaceholder')}
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
        />
      </label>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>{t('apiProfileKindLabel')}</span>
        <div className={styles.kindRow} role="radiogroup" aria-label={t('apiProfileKindLabel')}>
          {(['direct', 'gateway'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              className={clsx(styles.kindOption, kind === value && styles.kindOptionSelected)}
              onClick={() => {
                setKind(value)
                setError(null)
              }}
            >
              {t(value === 'direct' ? 'apiProfileKindDirect' : 'apiProfileKindGateway')}
            </button>
          ))}
        </div>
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

      <div className={styles.field}>
        <span className={styles.fieldLabel}>
          {t('apiProfileApiKeyLabel')}
          <span className={styles.fieldRequired}>*</span>
        </span>
        {keyEditing ? (
          <input
            className={styles.input}
            type="password"
            autoComplete="off"
            spellCheck={false}
            // 移动端打开时不弹键盘，点编辑后才聚焦
            autoFocus={!isMobile || profile !== undefined}
            placeholder={t('apiProfileApiKeyPlaceholder')}
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value)
              setError(null)
            }}
          />
        ) : (
          <div className={styles.savedKey}>
            <span className={styles.savedKeyMask}>{savedKeyMask}</span>
            <IconButton
              tone="primary"
              icon={<IconEditOutline16 />}
              tooltip={t('apiProfileApiKeyEdit')}
              onClick={() => setKeyEditing(true)}
            />
          </div>
        )}
      </div>

      <button
        type="button"
        className={styles.advancedToggle}
        aria-expanded={advanced}
        onClick={() => setAdvanced((value) => !value)}
      >
        {t('apiProfileAdvancedToggle')}
      </button>

      {advanced ? (
        <>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t('apiProfileProviderIdLabel')}</span>
            <input
              className={styles.input}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={providerId}
              onChange={(event) => setProviderId(event.target.value)}
            />
            <span className={styles.description}>{t('apiProfileProviderIdHint')}</span>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t('apiProfileNoteLabel')}</span>
            <input
              className={styles.input}
              type="text"
              autoComplete="off"
              placeholder={t('apiProfileNotePlaceholder')}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </>
      ) : null}

      {error ? <div className={styles.error}>{t(error.key, error.params)}</div> : null}
    </Modal>
  )
}
