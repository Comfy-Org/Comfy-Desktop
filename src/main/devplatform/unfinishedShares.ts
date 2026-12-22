import type { WebContents } from 'electron'

export interface UnfinishedShare {
  name: string
  stopsWithPanel: WebContents | null
}

let readShares: () => UnfinishedShare[] = () => []

export function trackUnfinishedShares(read: () => UnfinishedShare[]): void {
  readShares = read
}

export function sharesStoppedByQuitting(): string[] {
  return readShares().map(({ name }) => name)
}

export function sharesStoppedByClosing(
  panel: WebContents | undefined,
  quitsDesktop: boolean
): string[] {
  if (quitsDesktop) return sharesStoppedByQuitting()
  return readShares()
    .filter(({ stopsWithPanel }) => stopsWithPanel !== null && stopsWithPanel === panel)
    .map(({ name }) => name)
}
