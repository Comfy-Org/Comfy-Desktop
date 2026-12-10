const FRAME_FILE_PATH =
  /^([ \t]*at (?:async )?(?:[^(\n]* \()?)((?:[A-Za-z]:[\\/]|\/)[^\n]*?)(?=:\d+:\d+(?:\)|$))/gm
const OUTSIDE_FILE_URL_PATH = /[^\w\-.~!$&'*+,;=:@/]/gu
const utf8 = new TextEncoder()

function percentEncode(character: string): string {
  return Array.from(
    utf8.encode(character),
    (byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
  ).join('')
}

function fileUrl(filePath: string): string {
  const slashed = filePath.replaceAll('\\', '/')
  const rooted = slashed.startsWith('/') ? slashed : `/${slashed}`
  return `file://${rooted.replace(OUTSIDE_FILE_URL_PATH, percentEncode)}`
}

export function withFileUrlFrames(stack: string): string {
  return stack.replace(
    FRAME_FILE_PATH,
    (_frame, prefix: string, filePath: string) => `${prefix}${fileUrl(filePath)}`
  )
}
