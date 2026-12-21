import { BrowserWindow, dialog } from 'electron'
import { restoreParentWindow } from '../auth/firebaseBridge/restoreParentWindow'
import type { ModalDetailGroup } from '@comfyorg/desktop-host-contract/src/types/ipc'
import * as installations from '../installations'
import * as i18n from '../lib/i18n'
import { runningInstallIds } from '../lib/ipc/installationVisibility'
import { isOsShuttingDown } from '../lib/quit-state'
import { openSystemModalAsync } from '../popups/systemModal'
import { localComfyRunningOrStarting } from './createHostWindow'
import {
  findEntryByHostWindow,
  findPreferredHostByVisibility,
  openOrFocusHomeHostWindow
} from './registry'
import type { ComfyWindowEntry } from './registry'

const QUIT_BUTTON = 1

const agreedToStop = new Set<string>()
let openQuestion: { answer: Promise<boolean>; host: ComfyWindowEntry | null } | null = null

export function quitNeedsInstallAnswer(): boolean {
  return !isOsShuttingDown() && runningInstallIds().some((id) => !agreedToStop.has(id))
}

function hostToAskIn(): ComfyWindowEntry | null {
  const focused = BrowserWindow.getFocusedWindow()
  const focusedHost = focused && !focused.isDestroyed() ? findEntryByHostWindow(focused) : null
  return focusedHost ?? findPreferredHostByVisibility(() => true)
}

async function messageAbout(installIds: string[]): Promise<string> {
  const [only, ...others] = installIds
  const name =
    only !== undefined && others.length === 0
      ? (await installations.get(only).catch(() => null))?.name
      : undefined
  return name
    ? i18n.t('quitWhileInstalling.messageOne', { name })
    : i18n.t('quitWhileInstalling.messageMany')
}

async function askWithoutAWindow(message: string, note: string | undefined): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: i18n.t('quitWhileInstalling.title'),
    detail: [message, note].filter(Boolean).join('\n\n'),
    buttons: [i18n.t('quitWhileInstalling.keep'), i18n.t('quitWhileInstalling.quit')],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  if (response === QUIT_BUTTON) return true
  openOrFocusHomeHostWindow()
  return false
}

async function ask(
  host: ComfyWindowEntry | null,
  details: ModalDetailGroup[] | undefined
): Promise<boolean> {
  const installIds = runningInstallIds()
  const message = await messageAbout(installIds)
  const note = localComfyRunningOrStarting()
    ? i18n.t('quitWhileInstalling.alsoStopsComfy')
    : undefined
  let quits = false
  if (!host || host.window.isDestroyed()) {
    quits = await askWithoutAWindow(message, note)
  } else {
    restoreParentWindow(host.window)
    await openSystemModalAsync({
      parent: host.window,
      spec: {
        title: i18n.t('quitWhileInstalling.title'),
        message,
        details,
        note,
        confirmLabel: i18n.t('quitWhileInstalling.keep'),
        confirmStyle: 'primary',
        secondaryLabel: i18n.t('quitWhileInstalling.quit'),
        cancelLabel: i18n.t('quitWhileInstalling.keep'),
        theme: host.lastTheme
      },
      callback: (action) => {
        quits = action === 'secondary'
      }
    })
  }
  if (quits) for (const id of installIds) agreedToStop.add(id)
  return quits
}

export function confirmQuitStopsInstalls(
  askIn?: ComfyWindowEntry,
  details?: ModalDetailGroup[]
): Promise<boolean> {
  if (openQuestion) {
    restoreParentWindow(openQuestion.host?.window)
    return openQuestion.answer
  }
  if (!quitNeedsInstallAnswer()) return Promise.resolve(true)
  const host = askIn ?? hostToAskIn()
  const answer = ask(host, details).finally(() => {
    openQuestion = null
  })
  openQuestion = { answer, host }
  return answer
}
