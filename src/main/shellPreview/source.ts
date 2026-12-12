import { app, dialog } from 'electron'
import { isStaffAccount } from '../apps/draftApps'
import { identityOf, signInProviderOf } from '../cloud/claims'
import { getCloudSession } from '../devplatform/session'
import { cloudAuthEvents } from '../lib/cloudAuthEvents'
import { t } from '../lib/i18n'
import { resolveLocalShellBuild } from './localBuild'
import { changeShellRenderer } from './renderer'
import type {
  ShellUiSource,
  ShellUiSourceResult
} from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'

let activeOwner: string | null = null
let requestRevision = 0

async function staffSubject(): Promise<string | null> {
  if (!app.isPackaged) return null
  const session = getCloudSession()
  const subject = session.currentSubject()
  if (!subject) return null
  const token = await session.getGrantAccessToken()
  if (!token || session.currentSubject() !== subject) return null
  const account = {
    email: identityOf(token)?.email,
    signInProvider: signInProviderOf(token) ?? undefined
  }
  return isStaffAccount(account) ? subject : null
}

async function useBundled(): Promise<void> {
  requestRevision += 1
  if (!activeOwner) return
  activeOwner = null
  await changeShellRenderer(undefined)
}

export async function shellPreviewStatus(): Promise<ShellUiSource | null> {
  const subject = await staffSubject()
  if (!subject) return null
  return subject === activeOwner ? 'local' : 'bundled'
}

export async function selectShellPreview(source: unknown): Promise<ShellUiSourceResult> {
  if (source !== 'bundled' && source !== 'local') return 'unavailable'
  const revision = ++requestRevision
  const subject = await staffSubject()
  if (!subject || revision !== requestRevision) return 'unavailable'

  if (source === 'bundled') {
    await useBundled()
    return 'ready'
  }

  try {
    const selection = await dialog.showOpenDialog({
      title: t('shellPreview.chooseCheckout'),
      properties: ['openDirectory']
    })
    const checkout = selection.filePaths[0]
    if (selection.canceled || !checkout) return 'cancelled'

    const renderer = await resolveLocalShellBuild(checkout, app.getVersion())
    if (!renderer) return 'no-build'
    if (revision !== requestRevision || getCloudSession().currentSubject() !== subject) {
      return 'unavailable'
    }

    activeOwner = subject
    await changeShellRenderer(renderer, useBundled)
    return activeOwner === subject ? 'ready' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

export function initializeShellPreview(): void {
  cloudAuthEvents.on('changed', () => {
    const subject = getCloudSession().currentSubject()
    if (!subject || (activeOwner && activeOwner !== subject)) {
      void useBundled().catch(() => {})
    }
  })
}
