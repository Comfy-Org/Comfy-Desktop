import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  findEntryByComfySender: vi.fn(),
  findInstallationIdByComfySender: vi.fn(),
  subscribeToInstallationModelJobs: vi.fn(),
  fromWebContents: vi.fn(),
  handle: vi.fn(),
  on: vi.fn(),
  openModelAccessPageWindow: vi.fn(),
  showItemInFolder: vi.fn(),
  getDeviceId: vi.fn(),
  getIdClass: vi.fn(),
  startModelDownload: vi.fn(),
  shouldAutoOpenAgent: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: mocks.fromWebContents },
  ipcMain: { handle: mocks.handle, on: mocks.on },
  shell: { showItemInFolder: mocks.showItemInFolder }
}))

vi.mock('../../host/registry', () => ({
  findEntryByComfySender: mocks.findEntryByComfySender,
  findInstallationIdByComfySender: mocks.findInstallationIdByComfySender
}))

vi.mock('../../apps/appsPages', () => ({ isAppsPageSender: () => false }))
vi.mock('../embeddedSession', () => ({ isTrustedSender: () => false }))
vi.mock('../logsPopoutWindow', () => ({ findLogsPopoutInstallationIdBySender: () => null }))

vi.mock('../comfyDownloadManager', () => ({
  cancelModelDownload: vi.fn(),
  clearFinishedDownloads: vi.fn(),
  dismissRecentDownload: vi.fn(),
  getAllDownloads: vi.fn(),
  getDownloadThumbnail: vi.fn(),
  pauseModelDownload: vi.fn(),
  resumeModelDownload: vi.fn(),
  retryDownload: vi.fn(),
  startModelDownload: mocks.startModelDownload,
  subscribeToInstallationModelJobs: mocks.subscribeToInstallationModelJobs
}))

vi.mock('../modelAccessPage', () => ({
  openModelAccessPageWindow: mocks.openModelAccessPageWindow
}))

vi.mock('../agentAutoOpen', () => ({ shouldAutoOpenAgent: mocks.shouldAutoOpenAgent }))

vi.mock('../deviceId', () => ({
  getDeviceId: mocks.getDeviceId,
  getIdClass: mocks.getIdClass
}))

import { registerDownloadHandlers } from './registerDownloadHandlers'

type IpcHandler = (
  event: { sender: unknown; senderFrame: unknown },
  payload?: { url?: unknown }
) => boolean | Promise<boolean>

function handler(channel: string): IpcHandler {
  const call = mocks.handle.mock.calls.find(([name]) => name === channel)
  expect(call).toBeDefined()
  return call![1] as IpcHandler
}

const COMFY_URL = 'http://127.0.0.1:8188/'
const install = { installationId: 'install-a', comfyUrl: COMFY_URL }

function fromPage(url = COMFY_URL) {
  const mainFrame = { processId: 3, routingId: 1, url }
  return { sender: { mainFrame }, senderFrame: mainFrame }
}

describe('registerDownloadHandlers model access bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registerDownloadHandlers()
  })

  it('forwards the sender, URL, and handler result', async () => {
    mocks.findEntryByComfySender.mockReturnValue(install)
    const event = fromPage()
    const url = 'https://huggingface.co/black-forest-labs/FLUX.1-dev'
    mocks.openModelAccessPageWindow.mockResolvedValueOnce(true)

    await expect(handler('desktop2-open-model-access-page')(event, { url })).resolves.toBe(true)

    expect(mocks.openModelAccessPageWindow).toHaveBeenCalledWith(event.sender, url)
  })
})

describe('registerDownloadHandlers model download snapshot', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registerDownloadHandlers()
  })

  function listModelDownloads({
    url = COMFY_URL,
    frame = 'main'
  }: { url?: string; frame?: 'main' | 'subframe' } = {}): { sender: unknown; result: unknown } {
    const mainFrame = { processId: 3, routingId: 1, url }
    const sender = { id: 9, mainFrame }
    const senderFrame = frame === 'main' ? mainFrame : { processId: 3, routingId: 2, url }
    const call = mocks.handle.mock.calls.find(([name]) => name === 'desktop2-list-model-downloads')
    expect(call).toBeDefined()
    const result = (call![1] as (event: { sender: unknown; senderFrame: unknown }) => unknown)({
      sender,
      senderFrame
    })
    return { sender, result }
  }

  it("subscribes the sender to its installation's jobs and returns their snapshot", () => {
    const snapshot = [{ id: 'job-1', url: 'https://host.example/a', status: 'paused' }]
    mocks.findEntryByComfySender.mockReturnValue(install)
    mocks.findInstallationIdByComfySender.mockReturnValue('install-a')
    mocks.subscribeToInstallationModelJobs.mockReturnValue(snapshot)

    const { sender, result } = listModelDownloads({ url: `${COMFY_URL}?workflow=a` })

    expect(result).toBe(snapshot)
    expect(mocks.subscribeToInstallationModelJobs).toHaveBeenCalledWith('install-a', sender)
  })

  it.for([null, ''])(
    'returns no jobs to a sender whose installation resolves to %j',
    (installationId) => {
      mocks.findEntryByComfySender.mockReturnValue(install)
      mocks.findInstallationIdByComfySender.mockReturnValue(installationId)

      expect(listModelDownloads().result).toEqual([])
      expect(mocks.subscribeToInstallationModelJobs).not.toHaveBeenCalled()
    }
  )

  it.for([
    {
      case: 'a page that navigated to another origin',
      url: 'https://evil.example/',
      frame: 'main'
    },
    {
      case: 'a page on another port of the same host',
      url: 'http://127.0.0.1:9999/',
      frame: 'main'
    },
    { case: 'a subframe of the installation page', url: COMFY_URL, frame: 'subframe' }
  ] as const)('returns no jobs to $case', ({ url, frame }) => {
    mocks.findEntryByComfySender.mockReturnValue(install)
    mocks.findInstallationIdByComfySender.mockReturnValue('install-a')
    mocks.subscribeToInstallationModelJobs.mockReturnValue([{ id: 'job-1' }])

    expect(listModelDownloads({ url, frame }).result).toEqual([])
    expect(mocks.subscribeToInstallationModelJobs).not.toHaveBeenCalled()
  })
})

type SyncIpcEvent = { sender: unknown; senderFrame: unknown; returnValue?: unknown }

const CLOUD_URL = 'https://cloud.comfy.org/'

function onHandler(channel: string): (event: SyncIpcEvent) => void {
  const call = mocks.on.mock.calls.find(([name]) => name === channel)
  expect(call).toBeDefined()
  return call![1] as (event: SyncIpcEvent) => void
}

type FrameShape = 'main' | 'subframe' | 'missing'

function requestInstallId({ url = CLOUD_URL, frame = 'main' as FrameShape } = {}): unknown {
  const mainFrame = { processId: 3, routingId: 1, url }
  const senderFrames = {
    main: { processId: 3, routingId: 1, url },
    subframe: { processId: 3, routingId: 2, url },
    missing: null
  }
  const event: SyncIpcEvent = {
    sender: { id: 7, mainFrame },
    senderFrame: senderFrames[frame]
  }
  onHandler('desktop2-get-install-id')(event)
  return event.returnValue
}

describe('registerDownloadHandlers install id bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registerDownloadHandlers()
  })

  it('answers a cloud page with the machine-derived id', () => {
    mocks.findEntryByComfySender.mockReturnValue({
      ...install,
      comfyUrl: CLOUD_URL,
      sourceCategory: 'cloud'
    })
    mocks.getIdClass.mockReturnValue('machine_derived')
    mocks.getDeviceId.mockReturnValue('install-abc')

    expect(requestInstallId()).toBe('install-abc')
  })

  it.for(['remote', 'local', null])('withholds the id from a %s page', (sourceCategory) => {
    mocks.findEntryByComfySender.mockReturnValue({
      ...install,
      comfyUrl: CLOUD_URL,
      sourceCategory
    })
    mocks.getIdClass.mockReturnValue('machine_derived')
    mocks.getDeviceId.mockReturnValue('install-abc')

    expect(requestInstallId()).toBeUndefined()
  })

  it('withholds the id once a cloud view has navigated off the trusted cloud origin', () => {
    mocks.findEntryByComfySender.mockReturnValue({
      ...install,
      comfyUrl: CLOUD_URL,
      sourceCategory: 'cloud'
    })
    mocks.getIdClass.mockReturnValue('machine_derived')
    mocks.getDeviceId.mockReturnValue('install-abc')

    expect(requestInstallId({ url: 'https://example.com/' })).toBeUndefined()
  })

  it('withholds the id from a subframe of a cloud page', () => {
    mocks.findEntryByComfySender.mockReturnValue({
      ...install,
      comfyUrl: CLOUD_URL,
      sourceCategory: 'cloud'
    })
    mocks.getIdClass.mockReturnValue('machine_derived')
    mocks.getDeviceId.mockReturnValue('install-abc')

    expect(requestInstallId({ frame: 'subframe' })).toBeUndefined()
  })

  it('withholds the id when the sending frame is gone', () => {
    mocks.findEntryByComfySender.mockReturnValue({
      ...install,
      comfyUrl: CLOUD_URL,
      sourceCategory: 'cloud'
    })
    mocks.getIdClass.mockReturnValue('machine_derived')
    mocks.getDeviceId.mockReturnValue('install-abc')

    expect(requestInstallId({ frame: 'missing' })).toBeUndefined()
  })

  it('withholds the id from an unregistered sender', () => {
    mocks.findEntryByComfySender.mockReturnValue(null)
    mocks.getIdClass.mockReturnValue('machine_derived')

    expect(requestInstallId()).toBeUndefined()
  })

  it.for(['random_fallback', 'placeholder_fallback'])(
    'withholds a %s id rather than sending one that changes every launch',
    (idClass) => {
      mocks.findEntryByComfySender.mockReturnValue({
        ...install,
        comfyUrl: CLOUD_URL,
        sourceCategory: 'cloud'
      })
      mocks.getIdClass.mockReturnValue(idClass)
      mocks.getDeviceId.mockReturnValue('random-per-launch')

      expect(requestInstallId()).toBeUndefined()
    }
  )
})

describe('desktop2-download-model URL validation', () => {
  const win = { id: 7 }
  const event = fromPage()
  const { sender } = event

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findEntryByComfySender.mockReturnValue(install)
    mocks.fromWebContents.mockReturnValue(win)
    mocks.startModelDownload.mockResolvedValue(true)
    registerDownloadHandlers()
  })

  const download = (payload: Record<string, unknown>): Promise<boolean> =>
    Promise.resolve(
      (
        handler('desktop2-download-model') as unknown as (
          event: { sender: unknown; senderFrame: unknown },
          payload: Record<string, unknown>
        ) => boolean | Promise<boolean>
      )(event, payload)
    )

  it('refuses a model download or an access window from another site', async () => {
    const elsewhere = fromPage('https://elsewhere.example/')
    const url = 'https://huggingface.co/org/repo'
    expect(await handler('desktop2-open-model-access-page')(elsewhere, { url })).toBe(false)
    const payload = {
      url: url + '/resolve/main/m.safetensors',
      filename: 'm.safetensors',
      directory: 'checkpoints'
    }
    expect(await handler('desktop2-download-model')(elsewhere, payload)).toBe(false)
    expect(mocks.openModelAccessPageWindow).not.toHaveBeenCalled()
    expect(mocks.startModelDownload).not.toHaveBeenCalled()
  })

  it('starts an HTTPS model download', async () => {
    const url = 'https://huggingface.co/org/repo/resolve/main/model.safetensors'
    await expect(
      download({ url, filename: 'model.safetensors', directory: 'checkpoints' })
    ).resolves.toBe(true)
    expect(mocks.startModelDownload).toHaveBeenCalledWith(
      win,
      url,
      'model.safetensors',
      'checkpoints',
      sender
    )
  })

  it('allows plain HTTP to a loopback host', async () => {
    await expect(
      download({
        url: 'http://127.0.0.1:9000/models/m.safetensors',
        filename: 'm.safetensors',
        directory: 'checkpoints'
      })
    ).resolves.toBe(true)
  })

  it.each([
    ['plain HTTP to a public host', 'http://huggingface.co/model.safetensors'],
    ['instance metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['file scheme', 'file:///etc/passwd'],
    ['embedded credentials', 'https://user:pass@huggingface.co/model.safetensors'],
    ['LAN host over HTTP', 'http://192.168.1.20/model.safetensors'],
    ['not a URL', 'model.safetensors']
  ])('refuses %s before starting a download', async (_label, url) => {
    await expect(
      download({ url, filename: 'model.safetensors', directory: 'checkpoints' })
    ).resolves.toBe(false)
    expect(mocks.startModelDownload).not.toHaveBeenCalled()
  })

  it.each([
    ['url', { url: 42, filename: 'm.safetensors', directory: 'checkpoints' }],
    ['filename', { url: 'https://hf.co/m', filename: null, directory: 'checkpoints' }],
    ['directory', { url: 'https://hf.co/m', filename: 'm.safetensors', directory: {} }]
  ])('refuses a non-string %s', async (_field, payload) => {
    await expect(download(payload)).resolves.toBe(false)
    expect(mocks.startModelDownload).not.toHaveBeenCalled()
  })
})

describe('registerDownloadHandlers agent auto-open bridge', () => {
  const LOCAL_URL = 'http://127.0.0.1:8188/'

  function askOnBehalfOf(installationId: string, sourceCategory = 'local'): unknown {
    const entry = { installationId, comfyUrl: LOCAL_URL, sourceCategory }
    mocks.findEntryByComfySender.mockReturnValue(entry)
    mocks.findInstallationIdByComfySender.mockReturnValue(installationId)
    const mainFrame = { processId: 3, routingId: 1, url: LOCAL_URL }
    const event: SyncIpcEvent = { sender: { id: 7, mainFrame }, senderFrame: mainFrame }
    onHandler('desktop2-should-auto-open-agent')(event)
    return event.returnValue
  }

  beforeEach(() => {
    vi.clearAllMocks()
    registerDownloadHandlers()
  })

  it('asks about the view and the build it shows', () => {
    mocks.shouldAutoOpenAgent.mockReturnValue(true)

    expect(askOnBehalfOf('build-a')).toBe(true)
    askOnBehalfOf('build-b')

    expect(mocks.shouldAutoOpenAgent.mock.calls).toEqual([
      [{ viewId: 7, installationId: 'build-a' }],
      [{ viewId: 7, installationId: 'build-b' }]
    ])
  })

  it.for(['cloud', 'remote'])('answers false to a %s install page without asking', (category) => {
    mocks.shouldAutoOpenAgent.mockReturnValue(true)

    expect(askOnBehalfOf('build-a', category)).toBe(false)
    expect(mocks.shouldAutoOpenAgent).not.toHaveBeenCalled()
  })
})
