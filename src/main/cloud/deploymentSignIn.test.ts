import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  steps: [] as string[],
  options: [] as unknown[],
  loadURL: vi.fn(),
  reconcile: vi.fn(),
  destroyed: false
}))

vi.mock('../lib/webContentsViewLifetime', () => ({
  createWebContentsView: (options: unknown) => {
    h.options.push(options)
    return {
      webContents: {
        loadURL: h.loadURL,
        isDestroyed: () => h.destroyed,
        close: () => {
          h.destroyed = true
          h.steps.push('close')
        }
      }
    }
  }
}))

vi.mock('../auth/cloudViewSession', () => ({ reconcileCloudViewSession: h.reconcile }))

const { signInPartitionBeforeOpen } = await import('./deploymentSignIn')

const PAGE = 'https://cloud.comfy.org/?workspace=ws-1&deployment=d1'

beforeEach(() => {
  h.steps.length = 0
  h.options.length = 0
  h.destroyed = false
  h.loadURL.mockReset().mockImplementation(async (url: string) => {
    h.steps.push(`load ${url}`)
  })
  h.reconcile.mockReset().mockImplementation(async () => {
    h.steps.push('sign in')
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('signInPartitionBeforeOpen', () => {
  it("signs the deployment's browser session in on a page that never starts the editor, then closes it", async () => {
    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.options).toEqual([
      {
        webPreferences: {
          partition: 'cloud-deployment-d1',
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false
        }
      }
    ])
    expect(h.steps).toEqual(['load https://cloud.comfy.org/api/auth/session', 'sign in', 'close'])
  })

  it('does nothing for a page outside Comfy Cloud', async () => {
    await signInPartitionBeforeOpen('cloud-deployment-d1', 'https://example.com/?deployment=d1')

    expect(h.options).toEqual([])
    expect(h.loadURL).not.toHaveBeenCalled()
  })

  it('still closes the page when it fails to load', async () => {
    h.loadURL.mockRejectedValueOnce(new Error('ERR_INTERNET_DISCONNECTED'))

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.reconcile).not.toHaveBeenCalled()
    expect(h.steps).toEqual(['close'])
  })

  it('stops waiting for a sign-in that never finishes', async () => {
    vi.useFakeTimers()
    h.reconcile.mockImplementation(() => new Promise(() => {}))

    const run = signInPartitionBeforeOpen('cloud-deployment-d1', PAGE, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    await run

    expect(h.steps.at(-1)).toBe('close')
  })
})
