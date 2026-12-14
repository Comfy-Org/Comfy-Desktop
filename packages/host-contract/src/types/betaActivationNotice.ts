export interface BetaActivationNotice {
  readonly args: readonly string[]
  readonly direction: 'enabled' | 'disabled'
  readonly description: string | null
}
