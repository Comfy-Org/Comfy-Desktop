import type { SystemModalSpec } from '@comfyorg/desktop-host-contract/src/types/ipc'

export type { SystemModalSpec } from '@comfyorg/desktop-host-contract/src/types/ipc'
export type SystemModalAction = 'confirm' | 'cancel' | 'secondary'

export interface SystemModalBridge {
  action(payload: { modalId: string; action: SystemModalAction }): void
  ready(): void
  notifyRendered(): void
  notifyRenderFailed(): void
  onModal(cb: (spec: SystemModalSpec) => void): () => void
}

export function systemModalBridge(): SystemModalBridge | undefined {
  return (window as unknown as { __comfySystemModal?: SystemModalBridge }).__comfySystemModal
}
