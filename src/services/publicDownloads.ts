import { registerPlugin } from '@capacitor/core'
import { Filesystem } from '@capacitor/filesystem'

export type PublicFileInfo = {
  name: string
  size: number
  modifiedAt: number
}

type PublicDownloadsInfo = {
  apiLevel: number
  path: string
  relativePath: string
}

type PublicDownloadsPlugin = {
  getInfo(): Promise<PublicDownloadsInfo>
  listFiles(options: { folder: string }): Promise<{ files: PublicFileInfo[] }>
  readFile(options: { folder: string; name: string }): Promise<{ data: string }>
  writeFile(options: {
    folder: string
    name: string
    data: string
    mimeType: string
  }): Promise<void>
  deleteFile(options: { folder: string; name: string }): Promise<void>
}

const plugin = registerPlugin<PublicDownloadsPlugin>('PublicDownloads')

let readyPromise: Promise<PublicDownloadsInfo> | null = null

/** Android 8/9 需要旧版存储权限；Android 10+ 通过 MediaStore 写入自己的文件，无需申请。 */
const ensureReady = () => {
  if (!readyPromise) {
    readyPromise = (async () => {
      const info = await plugin.getInfo()
      if (info.apiLevel < 29) {
        const status = await Filesystem.checkPermissions()
        if (status.publicStorage !== 'granted') {
          const requested = await Filesystem.requestPermissions()
          if (requested.publicStorage !== 'granted') {
            throw new Error('Storage permission is required to save files in Download')
          }
        }
      }
      return info
    })().catch((error: unknown) => {
      readyPromise = null
      throw error
    })
  }
  return readyPromise
}

export const getPublicDownloadsInfo = () => ensureReady()

export const listPublicFiles = async (folder: string): Promise<PublicFileInfo[]> => {
  await ensureReady()
  return (await plugin.listFiles({ folder })).files
}

export const readPublicBase64 = async (folder: string, name: string): Promise<string> => {
  await ensureReady()
  return (await plugin.readFile({ folder, name })).data
}

export const writePublicBase64 = async (
  folder: string,
  name: string,
  data: string,
  mimeType: string
): Promise<void> => {
  await ensureReady()
  await plugin.writeFile({ folder, name, data, mimeType })
}

export const deletePublicFile = async (folder: string, name: string): Promise<void> => {
  await ensureReady()
  await plugin.deleteFile({ folder, name })
}

export const isNotFoundError = (error: unknown): boolean => {
  const value = error as { code?: unknown; message?: unknown } | null
  return (
    value?.code === 'NOT_FOUND' ||
    (typeof value?.message === 'string' && /not found|does not exist/i.test(value.message))
  )
}

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

export const base64ToBytes = (data: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export const bytesToText = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes)

export const textToBytes = (text: string): Uint8Array => new TextEncoder().encode(text)

export const readPublicText = async (folder: string, name: string): Promise<string> =>
  bytesToText(base64ToBytes(await readPublicBase64(folder, name)))

export const writePublicText = async (
  folder: string,
  name: string,
  text: string,
  mimeType = 'application/json'
): Promise<void> => {
  await writePublicBase64(folder, name, bytesToBase64(textToBytes(text)), mimeType)
}
