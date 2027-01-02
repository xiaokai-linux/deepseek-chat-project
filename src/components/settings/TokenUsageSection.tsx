import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  emptyUsageDay,
  isDateKey,
  loadUsage,
  localDateKey,
  monthStartKey,
  shiftDateKey,
  totalTokens,
  useUsage,
  type UsageDay,
} from '../../services/usage.js'
import { Button } from '../base/Button.js'
import styles from './TokenUsageSection.module.css'

type Period = 'today' | 'last7' | 'last30' | 'month' | 'custom'

const periodKeys = {
  today: 'usageToday',
  last7: 'usageLast7Days',
  last30: 'usageLast30Days',
  month: 'usageThisMonth',
  custom: 'usageCustom',
} as const

const periods: Period[] = ['today', 'last7', 'last30', 'month', 'custom']

type UsageSummary = UsageDay

const summarise = (days: UsageDay[]): UsageSummary => {
  const summary = emptyUsageDay()
  for (const day of days) {
    summary.requests += day.requests
    summary.missingUsageRequests += day.missingUsageRequests
    summary.inputTokens += day.inputTokens
    summary.cacheCreationInputTokens += day.cacheCreationInputTokens
    summary.cacheReadInputTokens += day.cacheReadInputTokens
    summary.outputTokens += day.outputTokens
  }
  return summary
}

export const TokenUsageSection = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const status = useUsage((state) => state.status)
  const ledger = useUsage((state) => state.ledger)
  const error = useUsage((state) => state.error)
  const [period, setPeriod] = useState<Period>('last7')
  const today = localDateKey(Date.now())
  const [customStart, setCustomStart] = useState(() => shiftDateKey(today, -6))
  const [customEnd, setCustomEnd] = useState(today)

  useEffect(() => {
    void loadUsage()
  }, [])

  const formatNumber = useMemo(() => {
    const formatter = new Intl.NumberFormat(locale)
    return (value: number) => formatter.format(value)
  }, [locale])

  const range = useMemo(() => {
    switch (period) {
      case 'today':
        return { start: today, end: today, valid: true }
      case 'last7':
        return { start: shiftDateKey(today, -6), end: today, valid: true }
      case 'last30':
        return { start: shiftDateKey(today, -29), end: today, valid: true }
      case 'month':
        return { start: monthStartKey(today), end: today, valid: true }
      case 'custom': {
        const valid = isDateKey(customStart) && isDateKey(customEnd) && customStart <= customEnd
        return { start: customStart, end: customEnd, valid }
      }
    }
  }, [customEnd, customStart, period, today])

  const allEntries = useMemo(() => Object.entries(ledger.days), [ledger.days])
  const history = useMemo(() => summarise(allEntries.map(([, day]) => day)), [allEntries])
  const rows = useMemo(
    () =>
      range.valid
        ? allEntries
            .filter(([date]) => date >= range.start && date <= range.end)
            .sort(([a], [b]) => b.localeCompare(a))
        : [],
    [allEntries, range]
  )
  const current = useMemo(() => summarise(rows.map(([, day]) => day)), [rows])
  const loading = status === 'idle' || status === 'loading'

  const metrics = [
    { key: 'usageTotalTokens', value: totalTokens(current), strong: true },
    { key: 'usageInputTokens', value: current.inputTokens, strong: false },
    { key: 'usageCacheWriteTokens', value: current.cacheCreationInputTokens, strong: false },
    { key: 'usageCacheReadTokens', value: current.cacheReadInputTokens, strong: false },
    { key: 'usageOutputTokens', value: current.outputTokens, strong: false },
  ] as const

  return (
    <div className={styles.root}>
      <p className={styles.description}>{t('usageDescription')}</p>

      <section className={styles.historyCard} aria-label={t('usageHistoryTotal')}>
        <div className={styles.historyLabel}>{t('usageHistoryTotal')}</div>
        <div className={styles.historyValue}>
          {loading ? '—' : formatNumber(totalTokens(history))}
        </div>
        <div className={styles.historyMeta}>
          {t('usageRequests', { count: loading ? '—' : formatNumber(history.requests) })}
        </div>
        {history.missingUsageRequests > 0 ? (
          <div className={styles.historyMeta}>
            {t('usageMissingUsage', {
              count: formatNumber(history.missingUsageRequests),
            })}
          </div>
        ) : null}
      </section>

      <div className={styles.filterRow}>
        <div className={styles.periods} role="tablist" aria-label={t('usagePeriodLabel')}>
          {periods.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={period === item}
              className={clsx(styles.period, period === item && styles.periodSelected)}
              onClick={() => setPeriod(item)}
            >
              {t(periodKeys[item])}
            </button>
          ))}
        </div>
        {period === 'custom' ? (
          <div className={styles.customRange}>
            <label className={styles.dateField}>
              <span>{t('usageCustomStart')}</span>
              <input
                type="date"
                value={customStart}
                max={customEnd || undefined}
                onChange={(event) => setCustomStart(event.target.value)}
              />
            </label>
            <label className={styles.dateField}>
              <span>{t('usageCustomEnd')}</span>
              <input
                type="date"
                value={customEnd}
                min={customStart || undefined}
                onChange={(event) => setCustomEnd(event.target.value)}
              />
            </label>
          </div>
        ) : null}
      </div>

      {status === 'error' ? (
        <div className={styles.errorBox} role="alert">
          <span>{t('usageLoadFailed', { message: error ?? '' })}</span>
          <Button variant="outlined" size="s" onClick={() => void loadUsage()}>
            {t('usageRetry')}
          </Button>
        </div>
      ) : !range.valid ? (
        <p className={styles.rangeError} role="alert">
          {t('usageInvalidRange')}
        </p>
      ) : (
        <>
          <div className={styles.metrics}>
            {metrics.map((metric) => (
              <div
                key={metric.key}
                className={clsx(styles.metric, metric.strong && styles.metricStrong)}
              >
                <span className={styles.metricLabel}>{t(metric.key)}</span>
                <span className={styles.metricValue}>
                  {loading ? '—' : formatNumber(metric.value)}
                </span>
              </div>
            ))}
          </div>

          {current.missingUsageRequests > 0 ? (
            <p className={styles.note}>
              {t('usageMissingUsage', {
                count: formatNumber(current.missingUsageRequests),
              })}
            </p>
          ) : null}

          <div className={styles.dailyHeader}>
            <h3 className={styles.dailyTitle}>{t('usageDailyBreakdown')}</h3>
            <span className={styles.dailyCount}>
              {t('usageRequests', { count: formatNumber(current.requests) })}
            </span>
          </div>

          {loading ? (
            <p className={styles.empty}>{t('usageLoading')}</p>
          ) : rows.length === 0 ? (
            <p className={styles.empty}>{t('usageEmpty')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('usageDate')}</th>
                    <th scope="col">{t('usageRequestCount')}</th>
                    <th scope="col">{t('usageInputTokens')}</th>
                    <th scope="col">{t('usageCacheWriteTokens')}</th>
                    <th scope="col">{t('usageCacheReadTokens')}</th>
                    <th scope="col">{t('usageOutputTokens')}</th>
                    <th scope="col">{t('usageTotalTokens')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([date, day]) => (
                    <tr key={date}>
                      <td className={styles.dateCell}>{date}</td>
                      <td>{formatNumber(day.requests)}</td>
                      <td>{formatNumber(day.inputTokens)}</td>
                      <td>{formatNumber(day.cacheCreationInputTokens)}</td>
                      <td>{formatNumber(day.cacheReadInputTokens)}</td>
                      <td>{formatNumber(day.outputTokens)}</td>
                      <td className={styles.totalCell}>{formatNumber(totalTokens(day))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
