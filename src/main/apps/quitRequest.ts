import type { QuitQuestion } from './appsQuitPrompt'

export interface QuitRequestSources {
  question: () => QuitQuestion | null
  running: () => readonly unknown[]
  ask: (question: QuitQuestion) => Promise<boolean>
  quit: () => void
}

export interface Restart {
  kind: 'relaunch' | 'uninstallCleanup'
  run: () => void
}

export interface QuitExit {
  readyToExit?: () => void
  restart?: Restart
}

export type RequestQuit = (exit?: QuitExit) => Promise<void>

function mergeRestarts(waiting: Restart | null, next: Restart | undefined): Restart | null {
  if (!next) return waiting
  if (waiting?.kind === 'uninstallCleanup' && next.kind === 'relaunch') return waiting
  return next
}

export function createQuitRequest(sources: QuitRequestSources): RequestQuit {
  let pending: Promise<void> | null = null
  let readySteps: (() => void)[] = []
  let restart: Restart | null = null

  async function confirmAndQuit(): Promise<void> {
    const agreedToStop = new Set<unknown>()
    let question = sources.question()
    while (question !== null) {
      const named = sources.running()
      if (!(await sources.ask(question))) return
      for (const run of named) agreedToStop.add(run)
      if (sources.running().every((run) => agreedToStop.has(run))) break
      question = sources.question()
    }
    try {
      for (const readyToExit of readySteps) readyToExit()
      restart?.run()
    } catch (err) {
      console.error('Quit stopped: could not get ready to exit', err)
      return
    }
    sources.quit()
  }

  return (exit) => {
    if (exit?.readyToExit) readySteps.push(exit.readyToExit)
    restart = mergeRestarts(restart, exit?.restart)
    if (pending) return pending
    pending = confirmAndQuit().finally(() => {
      pending = null
      readySteps = []
      restart = null
    })
    return pending
  }
}
