import { session } from 'electron'

export const HUGGING_FACE_PARTITION = 'persist:huggingface'
export const HUGGING_FACE_DOWNLOAD_SESSION = 'huggingface'

export type DownloadSessionName = typeof HUGGING_FACE_DOWNLOAD_SESSION

export function huggingFaceSession(): Electron.Session {
  return session.fromPartition(HUGGING_FACE_PARTITION)
}

export function downloadSessionName(
  chosen: Electron.Session | undefined
): DownloadSessionName | undefined {
  return chosen !== undefined && chosen === huggingFaceSession()
    ? HUGGING_FACE_DOWNLOAD_SESSION
    : undefined
}

export function downloadSessionByName(name: unknown): Electron.Session | undefined {
  return name === HUGGING_FACE_DOWNLOAD_SESSION ? huggingFaceSession() : undefined
}
