import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { FALLBACK_MODELS, fetchModels, getCachedModels } from '../../services/api/models.js'
import { DEFAULT_MODEL } from '../../services/api/types.js'
import { toRequestConfig, type ApiProfile } from '../../services/apiProfiles.js'
import {
  removeApiProfile,
  setActiveApiProfile,
  setActiveModel,
  useSettings,
} from '../../services/settings.js'
import { Button } from '../base/Button.js'
import {
  IconEditOutline16,
  IconLoadingOutline16,
  IconRefreshOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { ApiProfileForm } from './ApiProfileForm.js'
import styles from './ApiProfiles.module.css'

/** 下拉底部「手动输入模型名…」的哨兵值，不与真实模型名冲突 */
const MANUAL_VALUE = '__manual_model__'

/** API 配置与模型：配置列表（单选当前 / 编辑 / 删除）+ 当前配置的模型选择 */
export const ApiProfilesSection = () => {
  const t = useTranslate()
  const profiles = useSettings((state) => state.profiles)
  const activeProfileId = useSettings((state) => state.activeProfileId)
  const active = profiles.find((profile) => profile.id === activeProfileId) ?? null
  const [formTarget, setFormTarget] = useState<{ profile?: ApiProfile } | null>(null)
  const [deleting, setDeleting] = useState<ApiProfile | null>(null)

  return (
    <div className={styles.section}>
      <div className={styles.cell}>
        <div className={styles.headerRow}>
          <div className={styles.sectionTitle}>{t('apiProfileSectionTitle')}</div>
          <Button
            variant="outlined"
            size="s"
            className={styles.addButton}
            onClick={() => setFormTarget({})}
          >
            {t('apiProfileAdd')}
          </Button>
        </div>
        {profiles.length === 0 ? (
          <div className={styles.empty}>{t('apiProfileEmpty')}</div>
        ) : (
          <ul className={styles.list}>
            {profiles.map((profile) => (
              <li
                key={profile.id}
                className={clsx(styles.item, profile.id === activeProfileId && styles.itemActive)}
              >
                <button
                  type="button"
                  className={styles.itemMain}
                  aria-pressed={profile.id === activeProfileId}
                  onClick={() => setActiveApiProfile(profile.id)}
                >
                  <span
                    className={clsx(
                      styles.radio,
                      profile.id === activeProfileId && styles.radioChecked
                    )}
                    aria-hidden
                  />
                  <span className={styles.itemText}>
                    <span className={styles.itemName}>{profile.name}</span>
                    <span className={styles.itemMeta}>
                      <span className={styles.itemBaseUrl}>{profile.baseUrl}</span>
                      <span className={styles.itemKeyMask}>
                        {'*'.repeat(Math.max(profile.apiKey.length, 1))}
                      </span>
                      <span className={styles.itemModel}>
                        {profile.model || DEFAULT_MODEL}
                      </span>
                    </span>
                  </span>
                </button>
                <span className={styles.itemActions}>
                  <IconButton
                    icon={<IconEditOutline16 />}
                    tooltip={t('apiProfileEdit')}
                    aria-label={t('apiProfileEdit')}
                    onClick={() => setFormTarget({ profile })}
                  />
                  <IconButton
                    icon={<IconTrashOutline16 />}
                    tooltip={t('apiProfileDelete')}
                    aria-label={t('apiProfileDelete')}
                    onClick={() => setDeleting(profile)}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {active ? <CurrentModel profile={active} /> : null}

      {formTarget ? (
        <ApiProfileForm
          profile={formTarget.profile}
          onClose={() => setFormTarget(null)}
          onSaved={() => {
            setFormTarget(null)
            showToast({ key: 'apiProfileSaved' })
          }}
        />
      ) : null}

      {deleting ? (
        <DeleteProfileConfirm profile={deleting} onClose={() => setDeleting(null)} />
      ) : null}
    </div>
  )
}

/** 当前配置的模型选择：下拉来自缓存（为空回落内置清单），可刷新，可手动输入模型名 */
const CurrentModel = ({ profile }: { profile: ApiProfile }) => {
  const t = useTranslate()
  const [models, setModels] = useState<string[]>(() => getCachedModels(profile.id) ?? [])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [manual, setManual] = useState(false)
  const [manualValue, setManualValue] = useState('')
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => {
    setModels(getCachedModels(profile.id) ?? [])
    setFailed(false)
    setManual(false)
    return () => {
      controllerRef.current?.abort()
    }
  }, [profile.id])

  const options = useMemo(() => {
    const list = models.length > 0 ? models : [...FALLBACK_MODELS]
    const items = list.map((model) => ({ value: model, label: model }))
    // 手动输入的模型名不在列表中时仍显示为已选项，并标注「自定义」
    if (profile.model && !list.includes(profile.model)) {
      items.push({
        value: profile.model,
        label: `${profile.model}（${t('modelListCustom')}）`,
      })
    }
    items.push({ value: MANUAL_VALUE, label: t('modelListManualEntry') })
    return items
  }, [models, profile.model, t])

  const refresh = async () => {
    if (loading) {
      return
    }
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setLoading(true)
    setFailed(false)
    try {
      setModels(await fetchModels(toRequestConfig(profile), controller.signal))
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true)
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
      }
    }
  }

  const commitManual = () => {
    const value = manualValue.trim()
    if (!value) {
      return
    }
    setActiveModel(value)
    setManual(false)
  }

  return (
    <div className={styles.cell}>
      <div className={styles.sectionTitle}>{t('modelCurrentLabel')}</div>
      <div className={styles.modelRow}>
        {manual ? (
          <div className={styles.modelInput}>
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('modelListManualPlaceholder')}
              value={manualValue}
              onChange={(event) => setManualValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  commitManual()
                }
              }}
            />
            <button
              type="button"
              className={styles.inlineConfirm}
              disabled={!manualValue.trim()}
              onClick={commitManual}
            >
              {t('confirm')}
            </button>
          </div>
        ) : (
          <Select
            className={styles.modelSelect}
            ariaLabel={t('modelListLabel')}
            value={profile.model || DEFAULT_MODEL}
            options={options}
            onChange={(value) => {
              if (value === MANUAL_VALUE) {
                setManualValue(profile.model)
                setManual(true)
                return
              }
              setActiveModel(value)
            }}
          />
        )}
        <IconButton
          icon={loading ? <IconLoadingOutline16 /> : <IconRefreshOutline16 />}
          tooltip={t('modelListRefresh')}
          aria-label={t('modelListRefresh')}
          disabled={loading}
          onClick={() => void refresh()}
        />
      </div>
      {loading ? <div className={styles.description}>{t('modelListLoading')}</div> : null}
      {!loading && failed ? (
        <div className={styles.error}>{t('modelListFailed')}</div>
      ) : null}
      {!loading && !failed && models.length === 0 ? (
        <div className={styles.description}>{t('modelListEmpty')}</div>
      ) : null}
      {!profile.model ? (
        <div className={styles.description}>{t('modelDefaultHint', { model: DEFAULT_MODEL })}</div>
      ) : null}
    </div>
  )
}

/** 删除配置的二次确认；删除当前配置时说明切换目标，仅剩一条时说明回到未配置状态 */
const DeleteProfileConfirm = ({
  profile,
  onClose,
}: {
  profile: ApiProfile
  onClose: () => void
}) => {
  const t = useTranslate()
  const profiles = useSettings((state) => state.profiles)
  const activeProfileId = useSettings((state) => state.activeProfileId)
  const remaining = profiles.filter((item) => item.id !== profile.id)
  const isActive = profile.id === activeProfileId

  return (
    <Modal
      title={t('apiProfileDeleteConfirmTitle')}
      className={styles.deleteConfirm}
      onClose={onClose}
      footer={
        <div className={styles.deleteActions}>
          <Button variant="outlined" size="m" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            size="m"
            onClick={() => {
              // removeApiProfile 内部同步清理该配置的内存模型缓存
              removeApiProfile(profile.id)
              onClose()
            }}
          >
            {t('delete')}
          </Button>
        </div>
      }
    >
      <div className={styles.deleteConfirmText}>
        <span>{t('apiProfileDeleteConfirmDescription')}</span>
        {isActive && remaining.length === 0 ? (
          <span>{t('apiProfileDeleteConfirmEmpty')}</span>
        ) : null}
        {isActive && remaining.length > 0 ? (
          <span>{t('apiProfileDeleteConfirmSwitch', { name: remaining[0].name })}</span>
        ) : null}
      </div>
    </Modal>
  )
}
