export { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'
export type { TestIdKey } from '@comfyorg/desktop-host-contract/src/shared/testIds'

export function byTestId(id: string): string {
  return `[data-testid="${id}"]`
}
