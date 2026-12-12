import { app } from 'electron'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { isStaffAccount } from '../apps/draftApps'
import { identityOf, signInProviderOf } from '../cloud/claims'
import { PLATFORM_WEB_BASE_URL } from '../devplatform/config'
import { getCloudSession } from '../devplatform/session'
import { cloudAuthEvents } from '../lib/cloudAuthEvents'
import { cacheDir } from '../lib/paths'
import * as settings from '../settings'
import { MAX_PREVIEW_BYTES, unpackShellPreview } from './bundle'
import type { ShellPreview } from './bundle'
import { changeShellRenderer } from './renderer'

declare const __DESKTOP_SHELL_UI_PREVIEW_PUBLIC_KEY__: string

const publicKey =
  typeof __DESKTOP_SHELL_UI_PREVIEW_PUBLIC_KEY__ === 'string'
    ? __DESKTOP_SHELL_UI_PREVIEW_PUBLIC_KEY__
    : ''
const preference = 'desktopShellUiPreviewOwner'

let active: ShellPreview | undefined
let pending: { controller: AbortController; subject: string; generation: number } | undefined
let owner: { subject: string; generation: number } | undefined
let sourceGeneration = 0

function discard(preview: ShellPreview | undefined): void {
  if (preview) {
    void rm(preview.directory, { recursive: true, force: true }).catch(() => {})
  }
}

function savePreference(subject: string | undefined): void {
  try {
    settings.set(preference, subject)
  } catch {
    console.warn('[shell-ui-preview] Could not save the shell UI preference')
  }
}

function cancelPending(): void {
  sourceGeneration += 1
  pending?.controller.abort()
  pending = undefined
}

async function restoreBundled(): Promise<void> {
  const previous = active
  active = undefined
  owner = undefined
  savePreference(undefined)
  if (previous) {
    await changeShellRenderer(undefined)
    discard(previous)
  }
}

async function readBundle(response: Response): Promise<Buffer> {
  if (!response.body) throw new Error('Missing Shell UI preview')
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.length
      if (size > MAX_PREVIEW_BYTES) throw new Error('Shell UI preview is too large')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function platformEndpoint(): URL {
  const origin = new URL(PLATFORM_WEB_BASE_URL)
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.port ||
    !['platform.comfy.org', 'stagingplatform.comfy.org', 'testplatform.comfy.org'].includes(
      origin.hostname
    )
  ) {
    throw new Error('Invalid Platform preview origin')
  }
  return new URL('/api/desktop/shell-ui', origin)
}

async function downloadPreviewAsset(response: Response, signal: AbortSignal): Promise<Response> {
  const url = new URL(response.headers.get('location') ?? '')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
      url.hostname
    )
  ) {
    throw new Error('Invalid Shell UI preview download origin')
  }
  return fetch(url, { signal, redirect: 'error' })
}

export async function shellPreviewStatus(): Promise<{
  source: 'bundled' | 'main'
  commit?: string
} | null> {
  if (!app.isPackaged || !publicKey) return null
  const token = await getCloudSession().getGrantAccessToken()
  if (
    !token ||
    !isStaffAccount({
      email: identityOf(token)?.email,
      signInProvider: signInProviderOf(token) ?? undefined
    })
  )
    return null
  return active ? { source: 'main', commit: active.commit } : { source: 'bundled' }
}

export async function selectShellPreview(
  source: unknown
): Promise<'ready' | 'no-build' | 'unavailable'> {
  if (source !== 'bundled' && source !== 'main') return 'unavailable'
  cancelPending()
  const requestGeneration = sourceGeneration
  const session = getCloudSession()
  const accountGeneration = session.currentGrantGeneration()
  const subject = session.currentSubject()
  const stillCurrent = () =>
    requestGeneration === sourceGeneration &&
    session.currentGrantGeneration() === accountGeneration &&
    session.currentSubject() === subject

  let staged: ShellPreview | undefined
  try {
    if (!subject || !(await shellPreviewStatus()) || !stillCurrent()) return 'unavailable'
    if (source === 'bundled') {
      await restoreBundled()
      return 'ready'
    }
    const token = await session.getGrantAccessToken()
    if (!token || !stillCurrent()) return 'unavailable'
    const controller = new AbortController()
    pending = { controller, subject, generation: accountGeneration }
    const version = app.getVersion()
    const url = platformEndpoint()
    url.searchParams.set('desktopVersion', version)
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)])
    const response = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: { Authorization: `Bearer ${token}` }
    })
    if (response.status === 404) return 'no-build'
    const bundleResponse =
      response.status === 302 ? await downloadPreviewAsset(response, signal) : response
    if (!bundleResponse.ok) return 'unavailable'
    staged = await unpackShellPreview(
      await readBundle(bundleResponse),
      publicKey,
      version,
      path.join(cacheDir(), 'shell-ui-preview')
    )
    if (!stillCurrent()) return 'unavailable'

    const previous = active
    active = staged
    staged = undefined
    owner = { subject, generation: accountGeneration }
    savePreference(subject)
    await changeShellRenderer(active.directory, () => {
      cancelPending()
      return restoreBundled()
    })
    discard(previous)
    return active && stillCurrent() ? 'ready' : 'unavailable'
  } catch (error) {
    if (stillCurrent())
      console.warn('[shell-ui-preview]', error instanceof Error ? error.message : 'Unavailable')
    return 'unavailable'
  } finally {
    discard(staged)
    if (stillCurrent()) pending = undefined
  }
}

export function initializeShellPreview(): void {
  const reconcilePreview = (): void => {
    const session = getCloudSession()
    const subject = session.currentSubject()
    const generation = session.currentGrantGeneration()
    const stale = (selection: { subject: string; generation: number }) =>
      selection.subject !== subject || selection.generation !== generation
    const cancel = pending && stale(pending)
    if (cancel) cancelPending()
    if (owner ? stale(owner) : cancel) {
      void restoreBundled().catch(() => {})
    } else if (!owner && !pending) {
      const saved = settings.get(preference)
      if (saved && saved !== subject) savePreference(undefined)
    }
  }
  cloudAuthEvents.on('grant-changed', reconcilePreview)
  cloudAuthEvents.on('changed', reconcilePreview)
  app.once('will-quit', () => discard(active))
  const rememberedOwner = settings.get(preference)
  if (publicKey && rememberedOwner && rememberedOwner === getCloudSession().currentSubject()) {
    void selectShellPreview('main').catch(() => {})
  }
}
