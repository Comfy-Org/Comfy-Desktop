export type ComfyBuilderErrorKind =
  'unauthorized' | 'forbidden' | 'not-found' | 'network' | 'server'

export class ComfyBuilderApiError extends Error {
  override name = 'ComfyBuilderApiError'
  readonly kind: ComfyBuilderErrorKind
  readonly status?: number
  readonly code?: string
  constructor(
    kind: ComfyBuilderErrorKind,
    message: string,
    status?: number,
    code?: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.kind = kind
    if (status !== undefined) this.status = status
    if (code) this.code = code
  }
}
