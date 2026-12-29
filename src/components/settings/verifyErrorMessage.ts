import type { TranslationMessage } from '../../i18n/index.js'
import { ApiError } from '../../services/api/client.js'
import { classifyApiError } from '../../services/api/errors.js'

/** 凭据校验失败时显示在表单内的可读原因 */
export const describeVerifyError = (cause: unknown): TranslationMessage => {
  const condition = classifyApiError(cause)
  if (condition === 'unauthorized') {
    if (cause instanceof ApiError && /invalid backend access password/i.test(cause.message)) {
      return { key: 'serverPasswordInvalid' }
    }
    if (cause instanceof ApiError && cause.message) {
      return { key: 'apiProfileVerifyInvalidDetail', params: { message: cause.message } }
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
