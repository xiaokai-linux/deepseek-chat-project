const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'image/tiff': 'tiff',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}

const MIME_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(EXT_BY_MIME).map(([mime, ext]) => [ext, mime])
)

export const encodeNamePart = (value: string): string =>
  encodeURIComponent(value).replace(/[!'()*~]/g, (character) => {
    const code = character.charCodeAt(0).toString(16).toUpperCase()
    return `%${code.padStart(2, '0')}`
  })

export const decodeNamePart = (value: string): string | null => {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

export const sessionFileName = (id: string): string => `${encodeNamePart(id)}.json`

export const attachmentFileName = (id: string, mimeType: string): string => {
  const normalized = mimeType.split(';')[0].trim().toLowerCase()
  return `${encodeNamePart(id)}.${EXT_BY_MIME[normalized] ?? 'bin'}`
}

export const attachmentIdFromFileName = (name: string): string | null => {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return null
  }
  return decodeNamePart(name.slice(0, dot))
}

export const attachmentMimeFromFileName = (name: string): string => {
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
  return MIME_BY_EXT[ext] ?? ''
}
