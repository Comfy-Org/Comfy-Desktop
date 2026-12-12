const HUGGING_FACE_ORIGIN = 'https://huggingface.co'
const GATED_STATUS_CODES: ReadonlySet<number> = new Set([401, 403, 451])
const GATED_ERROR_CODE = 'GatedRepo'
const FILE_ROUTES: ReadonlySet<string> = new Set(['resolve', 'blob'])
const GATED_DOWNLOAD_ERROR = 'Download failed: this model is gated on Hugging Face'

export function isTrustedHuggingFaceUrl(url: string): boolean {
  try {
    return new URL(url).origin === HUGGING_FACE_ORIGIN
  } catch {
    return false
  }
}

export function huggingFaceRepoUrl(fileUrl: string): string | null {
  if (!isTrustedHuggingFaceUrl(fileUrl)) return null
  const [owner, repository, route] = new URL(fileUrl).pathname.split('/').filter(Boolean)
  if (!owner || !repository || !route || !FILE_ROUTES.has(route)) return null
  return `${HUGGING_FACE_ORIGIN}/${owner}/${repository}`
}

export interface HuggingFaceFileListing {
  url: string
  path: string
}

export function huggingFaceFileListing(fileUrl: string): HuggingFaceFileListing | null {
  if (!isTrustedHuggingFaceUrl(fileUrl)) return null
  const [owner, repository, route, revision, ...file] = new URL(fileUrl).pathname
    .split('/')
    .filter(Boolean)
  if (!owner || !repository || route !== 'resolve' || !revision || file.length === 0) return null
  try {
    const folder = file
      .slice(0, -1)
      .map((part) => `/${part}`)
      .join('')
    return {
      url: `${HUGGING_FACE_ORIGIN}/api/models/${owner}/${repository}/tree/${revision}${folder}`,
      path: file.map(decodeURIComponent).join('/')
    }
  } catch {
    return null
  }
}

function isGatedRefusal(status: number, errorCode: string | undefined): boolean {
  return GATED_STATUS_CODES.has(status) && errorCode === GATED_ERROR_CODE
}

export function gatedRepoUrl(
  fileUrl: string,
  status: number,
  errorCode: string | undefined
): string | null {
  if (!isGatedRefusal(status, errorCode)) return null
  return huggingFaceRepoUrl(fileUrl)
}

export function refusedDownloadMessage(
  url: string,
  status: number,
  errorCode: string | undefined
): string {
  if (isGatedRefusal(status, errorCode) && isTrustedHuggingFaceUrl(url)) {
    return `${GATED_DOWNLOAD_ERROR} (HTTP ${status}). Sign in to Hugging Face and accept its license, then try again.`
  }
  return `Download failed: HTTP ${status}`
}

export function isGatedDownloadError(message: string): boolean {
  return message.startsWith(GATED_DOWNLOAD_ERROR)
}
