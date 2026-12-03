import type { ElectronApi } from './ipc'

declare global {
  interface Window {
    api: ElectronApi
  }
}

export {}
