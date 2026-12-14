import { beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (event: unknown, ...args: unknown[]) => unknown

type ArrivingListener = (locale: string, cards: unknown[]) => void

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  hubUrlForListedWorkflow: vi.fn<(id: string) => string | null>(),
  tryOpenExternalUrl: vi.fn(async () => true),
  listHomeWorkflows: vi.fn<(locale: string) => Promise<unknown[]>>(),
  listCatalogWorkflows: vi.fn<(locale: string) => Promise<unknown[]>>(),
  warmCatalogWorkflows: vi.fn<(locale: string) => void>(),
  arrivingListeners: new Set<(locale: string, cards: unknown[]) => void>(),
  openWorkflowModelAccessWindow: vi.fn<(sender: unknown, url: unknown) => Promise<boolean>>(),
  forgetGatedLookups: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => mocks.handlers.set(channel, handler)
  }
}))
vi.mock('../../apps/localBuild', () => ({ usableLocalBuilds: async () => [] }))
vi.mock('../../apps/machine', () => ({ machine: async () => ({ platform: 'darwin' }) }))
vi.mock('../../catalog/launchWorkflow', () => ({ launchCatalogWorkflow: vi.fn() }))
vi.mock('../../catalog/workflowNeeds', () => ({
  catalogWorkflowNeeds: vi.fn(),
  forgetGatedLookups: mocks.forgetGatedLookups
}))
vi.mock('../../catalog/workflows', () => ({
  hubUrlForListedWorkflow: mocks.hubUrlForListedWorkflow,
  listCatalogWorkflows: mocks.listCatalogWorkflows,
  listHomeWorkflows: mocks.listHomeWorkflows,
  warmCatalogWorkflows: mocks.warmCatalogWorkflows,
  onCatalogWorkflowsArriving: (listener: ArrivingListener) => {
    mocks.arrivingListeners.add(listener)
    return () => mocks.arrivingListeners.delete(listener)
  }
}))
vi.mock('../i18n', () => ({ getLocale: () => 'en' }))
vi.mock('../openExternal', () => ({ tryOpenExternalUrl: mocks.tryOpenExternalUrl }))
vi.mock('../modelAccessPage', () => ({
  openWorkflowModelAccessWindow: mocks.openWorkflowModelAccessWindow
}))

const { registerCatalogHandlers } = await import('./registerCatalogHandlers')

function openWorkflow(id: unknown) {
  const handler = mocks.handlers.get('catalog:open-workflow')
  if (!handler) throw new Error('catalog:open-workflow is not registered')
  return Promise.resolve(handler({}, id))
}

describe('catalog:open-workflow', () => {
  beforeEach(() => {
    mocks.handlers.clear()
    mocks.hubUrlForListedWorkflow.mockReset()
    mocks.tryOpenExternalUrl.mockClear()
    registerCatalogHandlers()
  })

  it('opens the Hub page with the workflow dialog campaign', async () => {
    mocks.hubUrlForListedWorkflow.mockReturnValue('https://comfy.org/hub/workflows/upscale')

    await expect(openWorkflow('upscale')).resolves.toBe(true)

    expect(mocks.hubUrlForListedWorkflow).toHaveBeenCalledWith('upscale')
    expect(mocks.tryOpenExternalUrl).toHaveBeenCalledExactlyOnceWith(
      'https://comfy.org/hub/workflows/upscale?utm_source=comfy_desktop&utm_medium=product&utm_campaign=workflow_dialog_hub'
    )
  })

  it('opens nothing for a workflow that is not listed', async () => {
    mocks.hubUrlForListedWorkflow.mockReturnValue(null)

    await expect(openWorkflow('missing')).resolves.toBe(false)

    expect(mocks.tryOpenExternalUrl).not.toHaveBeenCalled()
  })

  it('opens nothing for an id that is not a string', async () => {
    await expect(openWorkflow(7)).resolves.toBe(false)

    expect(mocks.hubUrlForListedWorkflow).not.toHaveBeenCalled()
    expect(mocks.tryOpenExternalUrl).not.toHaveBeenCalled()
  })
})

describe('loading the workflow lists', () => {
  function handlerFor(channel: string): Handler {
    const handler = mocks.handlers.get(channel)
    if (!handler) throw new Error(`${channel} is not registered`)
    return handler
  }

  function sender(destroyed = false) {
    return { send: vi.fn(), isDestroyed: () => destroyed }
  }

  beforeEach(() => {
    mocks.handlers.clear()
    mocks.arrivingListeners.clear()
    vi.clearAllMocks()
    registerCatalogHandlers()
  })

  it('starts loading the full workflow list once the Home list has loaded', async () => {
    mocks.listHomeWorkflows.mockResolvedValue([])

    await handlerFor('catalog:list-home-workflows')({})

    expect(mocks.warmCatalogWorkflows).toHaveBeenCalledExactlyOnceWith('en')
  })

  it('still starts loading the full workflow list when the Home list fails', async () => {
    mocks.listHomeWorkflows.mockRejectedValue(new Error('offline'))

    await expect(handlerFor('catalog:list-home-workflows')({})).rejects.toThrow('offline')

    expect(mocks.warmCatalogWorkflows).toHaveBeenCalledExactlyOnceWith('en')
  })

  it('sends the cards loaded so far to the page that asked, in its language, until the list is done', async () => {
    let finish: (cards: unknown[]) => void = () => {}
    mocks.listCatalogWorkflows.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const page = sender()

    const listing = handlerFor('catalog:list-workflows')({ sender: page })
    for (const listener of mocks.arrivingListeners) {
      listener('en', [{ id: 'first' }])
      listener('zh', [{ id: 'other-language' }])
    }
    finish([{ id: 'first' }, { id: 'second' }])
    await listing

    expect(page.send).toHaveBeenCalledExactlyOnceWith('catalog:workflows-arriving', [
      { id: 'first' }
    ])
    expect(mocks.arrivingListeners.size).toBe(0)
  })

  it('sends nothing to a page that has closed', async () => {
    mocks.listCatalogWorkflows.mockReturnValue(new Promise(() => {}))
    const page = sender(true)

    void handlerFor('catalog:list-workflows')({ sender: page })
    for (const listener of mocks.arrivingListeners) listener('en', [{ id: 'first' }])

    expect(page.send).not.toHaveBeenCalled()
  })
})

describe('catalog:machine', () => {
  it('tells the workflow page about this computer', async () => {
    registerCatalogHandlers()
    const handler = mocks.handlers.get('catalog:machine')

    await expect(Promise.resolve(handler?.({}))).resolves.toEqual({ platform: 'darwin' })
  })
})

describe('catalog:open-model-access', () => {
  const sender = { id: 'panel' }
  const url = 'https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy'

  function openModelAccess(asked: unknown) {
    const handler = mocks.handlers.get('catalog:open-model-access')
    if (!handler) throw new Error('catalog:open-model-access is not registered')
    return Promise.resolve(handler({ sender }, asked))
  }

  beforeEach(() => {
    mocks.handlers.clear()
    mocks.openWorkflowModelAccessWindow.mockReset()
    mocks.forgetGatedLookups.mockReset()
    registerCatalogHandlers()
  })

  it('opens the access window for the asking page, then forgets the gated answers once it closes', async () => {
    let closeWindow!: (opened: boolean) => void
    mocks.openWorkflowModelAccessWindow.mockReturnValue(
      new Promise<boolean>((resolve) => (closeWindow = resolve))
    )

    const answer = openModelAccess(url)
    expect(mocks.openWorkflowModelAccessWindow).toHaveBeenCalledExactlyOnceWith(sender, url)
    expect(mocks.forgetGatedLookups, 'the window is still open').not.toHaveBeenCalled()

    closeWindow(true)

    await expect(answer).resolves.toBe(true)
    expect(mocks.forgetGatedLookups).toHaveBeenCalledOnce()
  })

  it('keeps the gated answers when no window opened', async () => {
    mocks.openWorkflowModelAccessWindow.mockResolvedValue(false)

    await expect(openModelAccess('https://example.com/model')).resolves.toBe(false)

    expect(mocks.forgetGatedLookups).not.toHaveBeenCalled()
  })
})
