import type { WebContents } from 'electron'

const vetoListeners = new Map<WebContents, () => void>()

export function takeUnloadVeto(contents: WebContents): boolean {
  const listener = vetoListeners.get(contents)
  if (!listener) return false
  listener()
  return true
}

export type LeaveOutcome = 'left' | 'vetoed' | 'interrupted'

export async function tryToLeave(
  contents: WebContents,
  leave: () => Promise<boolean>
): Promise<LeaveOutcome> {
  let vetoed!: () => void
  const veto = new Promise<LeaveOutcome>((resolve) => (vetoed = () => resolve('vetoed')))
  vetoListeners.set(contents, vetoed)
  try {
    return await Promise.race([veto, leave().then((left) => (left ? 'left' : 'interrupted'))])
  } finally {
    vetoListeners.delete(contents)
  }
}
