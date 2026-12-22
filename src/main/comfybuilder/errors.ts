export type ComfyBuilderErrorKind =
  'unauthorized' | 'forbidden' | 'not-found' | 'network' | 'server'

export interface InvalidField {
  field: string
  reason: string
}

interface RefusalDetail {
  detail?: string
  invalid?: InvalidField[]
}

export class ComfyBuilderApiError extends Error {
  override name = 'ComfyBuilderApiError'
  readonly kind: ComfyBuilderErrorKind
  readonly status?: number
  readonly code?: string
  readonly detail?: string
  readonly invalid?: InvalidField[]
  constructor(
    kind: ComfyBuilderErrorKind,
    message: string,
    status?: number,
    code?: string,
    options: ErrorOptions & RefusalDetail = {}
  ) {
    super(message, options)
    this.kind = kind
    if (status !== undefined) this.status = status
    if (code) this.code = code
    if (options.detail) this.detail = options.detail
    if (options.invalid) this.invalid = options.invalid
  }
}
