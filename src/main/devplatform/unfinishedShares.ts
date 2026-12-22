import type { WebContents } from 'electron'

export interface UnfinishedShare {
  id: string
  name: string
  stopsWithPanel: WebContents | null
}

let readShares: () => UnfinishedShare[] = () => []
const agreedToStop = new Set<string>()

export function trackUnfinishedShares(read: () => UnfinishedShare[]): void {
  readShares = read
  agreedToStop.clear()
}

export function agreeToStopShares(shares: readonly UnfinishedShare[]): void {
  for (const { id } of shares) agreedToStop.add(id)
}

export function sharesStoppedByQuitting(): UnfinishedShare[] {
  return readShares().filter(({ id }) => !agreedToStop.has(id))
}

export function sharesStoppedByClosing(
  panel: WebContents | undefined,
  quitsDesktop: boolean
): UnfinishedShare[] {
  const shares = sharesStoppedByQuitting()
  if (quitsDesktop) return shares
  return shares.filter(({ stopsWithPanel }) => stopsWithPanel !== null && stopsWithPanel === panel)
}
