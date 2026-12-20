import type { QuitQuestion } from './appsQuitPrompt'

export interface QuitRequestSources {
  question: () => QuitQuestion | null
  ask: (question: QuitQuestion) => Promise<boolean>
  quit: () => void
}

export type RequestQuit = (readyToExit?: () => void) => Promise<void>

export function createQuitRequest(sources: QuitRequestSources): RequestQuit {
  let pending: Promise<void> | null = null

  async function confirmAndQuit(readyToExit?: () => void): Promise<void> {
    const question = sources.question()
    if (question !== null && !(await sources.ask(question))) return
    try {
      readyToExit?.()
    } catch (err) {
      console.error('Quit stopped: could not get ready to exit', err)
      return
    }
    sources.quit()
  }

  return (readyToExit) => {
    if (pending) return pending
    pending = confirmAndQuit(readyToExit).finally(() => {
      pending = null
    })
    return pending
  }
}
