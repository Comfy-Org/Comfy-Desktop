import type { WebContents } from 'electron'

import { reconcileCloudViewSession } from '../auth/cloudViewSession'
import { isTrustedCloudUrl } from '../lib/trustedCloudUrl'
import { createWebContentsView } from '../lib/webContentsViewLifetime'

const SIGN_IN_PAGE_PATH = '/api/auth/session'
const SIGN_IN_BEFORE_OPEN_TIMEOUT_MS = 20_000

function signInPageUrl(pageUrl: string): string | null {
  if (!isTrustedCloudUrl(pageUrl)) return null
  return `${new URL(pageUrl).origin}${SIGN_IN_PAGE_PATH}`
}

function withinTimeout(work: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    work.then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      () => {
        clearTimeout(timer)
        resolve()
      }
    )
  })
}

async function signInOn(contents: WebContents, url: string): Promise<void> {
  await contents.loadURL(url)
  await reconcileCloudViewSession(contents)
}

export async function signInPartitionBeforeOpen(
  partition: string,
  pageUrl: string,
  timeoutMs: number = SIGN_IN_BEFORE_OPEN_TIMEOUT_MS
): Promise<void> {
  const url = signInPageUrl(pageUrl)
  if (!url) return
  const view = createWebContentsView({
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  const contents = view.webContents
  try {
    await withinTimeout(signInOn(contents, url), timeoutMs)
  } finally {
    if (!contents.isDestroyed()) contents.close()
  }
}
