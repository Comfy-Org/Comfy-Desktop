import type { ElectronApi } from '@comfyorg/desktop-host-contract/src/types/ipc'

declare global {
  interface Window {
    api: ElectronApi
  }
}

export {}
