import { session } from 'electron'

export const HUGGING_FACE_PARTITION = 'persist:huggingface'

export function huggingFaceSession(): Electron.Session {
  return session.fromPartition(HUGGING_FACE_PARTITION)
}
