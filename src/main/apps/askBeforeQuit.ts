import { BrowserWindow, dialog } from 'electron'
import { restoreParentWindow } from '../auth/firebaseBridge/restoreParentWindow'
import { findEntryByHostWindow, findPreferredHostByVisibility } from '../host/registry'
import type { ComfyWindowEntry } from '../host/registry'
import { openSystemModalAsync } from '../popups/systemModal'
import { nativeQuitPrompt, QUIT_BUTTON } from './appsQuitPrompt'
import type { QuitQuestion } from './appsQuitPrompt'

let pendingAnswer: Promise<boolean> | null = null

function hostToAskIn(): ComfyWindowEntry | null {
  const focused = BrowserWindow.getFocusedWindow()
  const focusedHost = focused && !focused.isDestroyed() ? findEntryByHostWindow(focused) : null
  return focusedHost ?? findPreferredHostByVisibility(() => true)
}

async function ask(question: QuitQuestion): Promise<boolean> {
  const host = hostToAskIn()
  if (!host) {
    const { response } = await dialog.showMessageBox(nativeQuitPrompt(question))
    return response === QUIT_BUTTON
  }
  restoreParentWindow(host.window)
  return openSystemModalAsync({
    parent: host.window,
    spec: { ...question, confirmStyle: 'primary', theme: host.lastTheme }
  })
}

export function askBeforeQuit(question: QuitQuestion): Promise<boolean> {
  if (pendingAnswer) return Promise.resolve(false)
  pendingAnswer = ask(question).finally(() => {
    pendingAnswer = null
  })
  return pendingAnswer
}
