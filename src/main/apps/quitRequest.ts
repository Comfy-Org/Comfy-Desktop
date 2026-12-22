import type { QuitQuestion } from './appsQuitPrompt'

export interface QuitRequestSources {
  question: () => QuitQuestion | null
  running: () => readonly unknown[]
  ask: (question: QuitQuestion) => Promise<boolean>
  quit: () => void
}

export interface RequestQuit {
  (readyToExit?: () => void): Promise<void>
  runWaitingReadySteps: () => boolean
}

export function createQuitRequest(sources: QuitRequestSources): RequestQuit {
  let pending: Promise<void> | null = null
  let readySteps: (() => void)[] = []
  let readiedElsewhere = false

  function getReadyToExit(): boolean {
    const steps = readySteps
    readySteps = []
    try {
      for (const readyToExit of steps) readyToExit()
      return true
    } catch (err) {
      console.error('Quit stopped: could not get ready to exit', err)
      return false
    }
  }

  async function confirmAndQuit(): Promise<void> {
    const agreedToStop = new Set<unknown>()
    let question = sources.question()
    while (question !== null) {
      const named = sources.running()
      const agrees = await sources.ask(question)
      if (!agrees || readiedElsewhere) return
      for (const run of named) agreedToStop.add(run)
      if (sources.running().every((run) => agreedToStop.has(run))) break
      question = sources.question()
    }
    if (getReadyToExit()) sources.quit()
  }

  function requestQuit(readyToExit?: () => void): Promise<void> {
    if (readyToExit) readySteps.push(readyToExit)
    if (pending) return pending
    readiedElsewhere = false
    pending = confirmAndQuit().finally(() => {
      pending = null
      readySteps = []
    })
    return pending
  }

  function runWaitingReadySteps(): boolean {
    const ready = getReadyToExit()
    if (ready && pending) readiedElsewhere = true
    return ready
  }

  return Object.assign(requestQuit, { runWaitingReadySteps })
}
