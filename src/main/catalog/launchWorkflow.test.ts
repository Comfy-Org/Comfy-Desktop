import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  request: vi.fn(),
  open: vi.fn(),
  refresh: vi.fn(),
  runGate: vi.fn(),
  listed: vi.fn(),
  subject: null as string | null,
  workspaceId: null as string | null,
  listWorkspaces: vi.fn(),
  installation: vi.fn(),
  localBuilds: vi.fn(),
  transfer: vi.fn(),
  diskSpace: vi.fn(),
  download: vi.fn(),
  huggingFace: { partition: 'persist:huggingface' }
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/nonexistent' },
  net: { fetch: mocks.fetch, request: mocks.request },
  session: {
    fromPartition: (partition: string) =>
      partition === 'persist:huggingface' ? mocks.huggingFace : { partition }
  }
}))
vi.mock('../apps/openInComfy', () => ({
  openCatalogInComfy: mocks.open,
  refreshModelListsIn: mocks.refresh,
  updateRunGateIn: mocks.runGate
}))
vi.mock('../devplatform/session', () => ({
  getCloudSession: () => ({
    status: () => ({ signedIn: mocks.subject !== null, workspaceId: mocks.workspaceId }),
    currentSubject: () => mocks.subject,
    listWorkspaces: mocks.listWorkspaces
  })
}))
vi.mock('../lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('./workflows', () => ({ listedWorkflow: mocks.listed }))
vi.mock('../installations', () => ({ get: mocks.installation }))
vi.mock('../apps/localBuild', () => ({ usableLocalBuilds: mocks.localBuilds }))
vi.mock('../settings', () => ({ get: () => undefined, defaults: { modelsDirs: [] } }))
vi.mock('../lib/comfyDownloadManager', () => ({ startManagedModelJob: mocks.transfer }))
vi.mock('../lib/disk', () => ({ getDiskSpace: mocks.diskSpace }))
vi.mock('../lib/pythonEnv', () => ({ getActiveVenvDir: () => null }))
vi.mock('../sources/standalone/envPaths', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findSitePackages: () => null
}))
vi.mock('../sources/standalone/curatedTemplates', () => ({
  RAW_TEMPLATES_BASE: ''
}))
vi.mock('../lib/fetch', () => ({ fetchJSON: vi.fn() }))
vi.mock('../lib/download', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  download: mocks.download
}))

import { _forgetEditorGraphsForTest } from './editorGraph'
import {
  cancelCatalogWorkflowFile,
  downloadCatalogWorkflowFile,
  launchCatalogWorkflow
} from './launchWorkflow'
import { _resetRunGatesForTest } from './runGate'
import { _forgetModelSizesForTest } from './workflowNeeds'
import { missingModelFiles, resolveDownloadContextById } from '../lib/modelDownloadPaths'
import {
  forgetTemplateDownload,
  hasActiveTemplateDownloads
} from '../sources/standalone/templateDownloadTask'
import { missingInputFiles } from '../sources/standalone/templateInputAssets'

const PAGE = { isDestroyed: () => false } as unknown as WebContents
const URL = 'https://cloud.comfy.org/api/v1/catalog/media/graph/version'
const PROMPT = { '1': { class_type: 'SaveImage', inputs: {} } }
const MODEL_URL = 'https://huggingface.co/Comfy-Org/repo/resolve/main/model.safetensors'
const MODEL = { filename: 'model.safetensors', directory: 'checkpoints' }
const MODEL_BYTES = Buffer.alloc(2048, 7)
const GATED_DOWNLOAD_ERROR =
  'Download failed: this model is gated on Hugging Face (HTTP 403). Sign in to Hugging Face and accept its license, then try again.'
const GRAPH = {
  nodes: [
    {
      id: 1,
      type: 'CheckpointLoaderSimple',
      widgets_values: [MODEL.filename],
      properties: {
        models: [{ name: MODEL.filename, url: MODEL_URL, directory: MODEL.directory }]
      }
    },
    {
      id: 2,
      type: 'UNETLoader',
      widgets_values: ['z_image_turbo_bf16.safetensors', 'default'],
      properties: {
        models: [
          {
            name: 'z_image_bf16.safetensors',
            url: 'https://huggingface.co/Comfy-Org/z_image/resolve/main/z_image_bf16.safetensors',
            directory: 'diffusion_models'
          }
        ]
      }
    },
    { id: 3, type: 'SaveImage' }
  ],
  links: []
}
const LOCAL = { where: 'local', build: 'inst-local' }
const SOFA = 'leather_sofa.png'
const SOFA_BYTES = Buffer.alloc(MODEL_BYTES.length, 3)
const WITH_INPUTS = {
  ...GRAPH,
  nodes: [
    ...GRAPH.nodes,
    { id: 4, type: 'LoadImage', mode: 0, widgets_values: [SOFA, 'image'] },
    { id: 5, type: 'LoadImage', mode: 4, widgets_values: ['bypassed.png', 'image'] }
  ]
}

let buildDir = ''

type Transfer =
  | 'completes'
  | 'completesLater'
  | 'fails'
  | 'failsLater'
  | 'failsAfterBytes'
  | 'cancelledInDownloads'
  | 'refusedAsGated'
  | 'hangs'

interface TransferRequest {
  url: string
  filename: string
  directory: string
  installationId: string
  onProgress: (received: number, total: number) => void
}

const transferStopped = vi.fn()

function transfersModels(how: Transfer): void {
  mocks.transfer.mockImplementation(async (job: TransferRequest) => {
    const context = await resolveDownloadContextById(job.installationId)
    const savePath = path.join(context!.downloadBaseDir, job.directory, job.filename)
    const handle = { id: job.url, url: job.url, savePath, release: transferStopped }
    if (how === 'hangs') {
      job.onProgress(MODEL_BYTES.length / 4, MODEL_BYTES.length)
      return { ...handle, completion: new Promise(() => {}) }
    }
    if (how === 'fails') {
      return { ...handle, completion: Promise.resolve({ status: 'error', error: 'HTTP 503' }) }
    }
    if (how === 'refusedAsGated') {
      return {
        ...handle,
        completion: Promise.resolve({ status: 'error', error: GATED_DOWNLOAD_ERROR })
      }
    }
    if (how === 'completesLater') {
      job.onProgress(MODEL_BYTES.length / 4, MODEL_BYTES.length)
      const completion = new Promise((resolve) =>
        setTimeout(async () => {
          await fs.promises.mkdir(path.dirname(savePath), { recursive: true })
          await fs.promises.writeFile(savePath, MODEL_BYTES)
          job.onProgress(MODEL_BYTES.length, MODEL_BYTES.length)
          resolve({ status: 'completed', savePath })
        }, 700)
      )
      return { ...handle, completion }
    }
    if (how === 'failsAfterBytes') {
      job.onProgress(MODEL_BYTES.length / 4, MODEL_BYTES.length)
      const completion = new Promise((resolve) =>
        setTimeout(() => resolve({ status: 'error', error: 'HTTP 503' }), 700)
      )
      return { ...handle, completion }
    }
    if (how === 'cancelledInDownloads') {
      job.onProgress(MODEL_BYTES.length / 4, MODEL_BYTES.length)
      const completion = new Promise((resolve) =>
        setTimeout(() => resolve({ status: 'cancelled' }), 700)
      )
      return { ...handle, completion }
    }
    if (how === 'failsLater') {
      const completion = new Promise((resolve) =>
        setTimeout(() => resolve({ status: 'error', error: 'HTTP 401' }), 700)
      )
      return { ...handle, completion }
    }
    await fs.promises.mkdir(path.dirname(savePath), { recursive: true })
    await fs.promises.writeFile(savePath, MODEL_BYTES)
    job.onProgress(MODEL_BYTES.length, MODEL_BYTES.length)
    return { ...handle, completion: Promise.resolve({ status: 'completed', savePath }) }
  })
}

function answersModelSizes(gatedUrls: readonly string[] = []): void {
  mocks.request.mockImplementation(({ url }: { url: string }) => {
    const answer = gatedUrls.includes(url)
      ? { statusCode: 403, headers: { 'x-error-code': ['GatedRepo'] } }
      : { statusCode: 200, headers: { 'content-length': [String(MODEL_BYTES.length)] } }
    const request = Object.assign(new EventEmitter(), {
      end: () => queueMicrotask(() => request.emit('response', answer)),
      abort: vi.fn(),
      followRedirect: vi.fn()
    })
    return request
  })
}

async function placeInput(destPath: string): Promise<string> {
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true })
  await fs.promises.writeFile(destPath, SOFA_BYTES)
  return destPath
}

function downloadsInputs(): void {
  mocks.download.mockImplementation((_url: string, destPath: string) => placeInput(destPath))
}

async function inputsMissing(): Promise<string[]> {
  const missing = await missingInputFiles('inst-local', [{ filename: SOFA }])
  return (missing ?? []).map(({ filename }) => filename)
}

async function buildIsMissing(): Promise<string[]> {
  const missing = await missingModelFiles('inst-local', [{ ...MODEL, url: MODEL_URL }])
  return missing.map(({ filename }) => filename)
}

async function putModelInBuild(): Promise<void> {
  const context = await resolveDownloadContextById('inst-local')
  const savePath = path.join(context!.downloadBaseDir, MODEL.directory, MODEL.filename)
  await fs.promises.mkdir(path.dirname(savePath), { recursive: true })
  await fs.promises.writeFile(savePath, MODEL_BYTES)
}

beforeEach(() => {
  vi.resetAllMocks()
  _resetRunGatesForTest()
  _forgetEditorGraphsForTest()
  _forgetModelSizesForTest()
  buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-launch-build-'))
  mocks.installation.mockResolvedValue({
    id: 'inst-local',
    installPath: buildDir,
    useSharedModels: false,
    useSharedInput: false
  })
  mocks.localBuilds.mockResolvedValue([{ id: 'inst-local', version: '0.3.66' }])
  mocks.diskSpace.mockResolvedValue({ free: 1e15, total: 1e15 })
  answersModelSizes()
  transfersModels('completes')
  downloadsInputs()
  mocks.subject = null
  mocks.workspaceId = null
  mocks.listWorkspaces.mockResolvedValue([])
  mocks.listed.mockImplementation((id) =>
    id === 'catalog-id'
      ? {
          card: {
            id: 'catalog-id',
            title: 'Example',
            canOpenLocal: true,
            canOpenCloud: true,
            minComfyUIVersion: '0.3.66'
          },
          editorGraphUrl: URL,
          cloudPrompt: PROMPT
        }
      : undefined
  )
  mocks.fetch.mockImplementation(async () => Response.json(GRAPH))
  mocks.open.mockResolvedValue({ opened: true })
  mocks.refresh.mockResolvedValue(true)
})

afterEach(() => {
  forgetTemplateDownload('catalog-workflow:catalog-id:inst-local')
  fs.rmSync(buildDir, { recursive: true, force: true })
})

describe('launching workflows from the published catalog', () => {
  it('imports the catalog’s editable graph in the selected local build', async () => {
    expect(await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')).toEqual({
      opened: true
    })
    expect(mocks.fetch).toHaveBeenCalledWith(
      URL,
      expect.objectContaining({ credentials: 'omit', redirect: 'error' })
    )
    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      { ...LOCAL, name: 'Example', graph: GRAPH },
      expect.objectContaining({ workspaceId: 'personal', minComfyUIVersion: '0.3.66' })
    )
  })

  it('does not fetch or launch for an unknown id or invalid target', async () => {
    for (const [id, target] of [
      ['https://example.org', LOCAL],
      ['catalog-id', { where: 'local', build: '../build' }],
      ['catalog-id', { where: 'cloud', build: 'inst-local' }]
    ]) {
      expect(await launchCatalogWorkflow(PAGE, id, target, 'personal')).toEqual({
        opened: false,
        error: 'workflowLaunch.openFailed'
      })
    }
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('falls back to the validated API prompt for Cloud when the graph is transiently unavailable', async () => {
    mocks.fetch.mockResolvedValue(new Response(null, { status: 503 }))
    expect(await launchCatalogWorkflow(PAGE, 'catalog-id', { where: 'cloud' }, 'personal')).toEqual(
      {
        opened: true
      }
    )
    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      { where: 'cloud', name: 'Example', prompt: PROMPT },
      expect.anything()
    )
  })

  it('honors a newly selected Cloud workspace after confirming membership', async () => {
    mocks.subject = 'account'
    mocks.workspaceId = 'other'
    mocks.listWorkspaces.mockResolvedValue([{ id: 'team' }])

    expect(await launchCatalogWorkflow(PAGE, 'catalog-id', { where: 'cloud' }, 'team')).toEqual({
      opened: true
    })
    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      expect.anything(),
      expect.objectContaining({
        workspaceId: 'team'
      })
    )
  })

  it('refuses to open Cloud in a workspace the signed-in account cannot access', async () => {
    mocks.subject = 'account'
    mocks.workspaceId = 'other'

    expect(await launchCatalogWorkflow(PAGE, 'catalog-id', { where: 'cloud' }, 'unknown')).toEqual({
      opened: false,
      error: 'workflowLaunch.openFailed'
    })
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('refuses invalid or oversized local graphs before starting the build', async () => {
    for (const response of [
      Response.json({ nodes: [{ notAType: 'SaveImage' }] }),
      Response.json({ ...GRAPH, padding: 'x'.repeat(1_000_001) })
    ]) {
      mocks.fetch.mockResolvedValue(response)
      expect(await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')).toEqual({
        opened: false,
        error: 'workflowLaunch.openFailed'
      })
    }
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('does not launch after the account changes during graph download', async () => {
    mocks.fetch.mockImplementation(async () => {
      mocks.subject = 'changed-subject'
      return Response.json(GRAPH)
    })
    expect(await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')).toEqual({
      opened: false,
      error: 'workflowLaunch.openFailed'
    })
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('opens the graph while the missing models download, then refreshes the model lists', async () => {
    expect(await buildIsMissing()).toEqual([MODEL.filename])

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      { ...LOCAL, name: 'Example', graph: GRAPH },
      expect.anything()
    )
    expect(
      mocks.transfer.mock.calls.map(([job]) => (job as TransferRequest).filename),
      'a download the loader does not select is never fetched'
    ).toEqual([MODEL.filename])
    await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith('inst-local'))
    expect(await buildIsMissing()).toEqual([])
    expect(hasActiveTemplateDownloads()).toBe(false)
  })

  it('tells the ComfyUI window which models are downloading, then that they are in place after the lists refresh', async () => {
    transfersModels('completesLater')
    let finishRefresh: (refreshed: boolean) => void = () => {}
    mocks.refresh.mockReturnValue(new Promise((resolve) => (finishRefresh = resolve)))

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce())
    expect(
      mocks.runGate,
      'the window still waits while the model lists refresh'
    ).toHaveBeenLastCalledWith(
      'inst-local',
      expect.objectContaining({ downloading: [MODEL.filename] })
    )
    finishRefresh(true)
    await vi.waitFor(() =>
      expect(mocks.runGate).toHaveBeenLastCalledWith(
        'inst-local',
        expect.objectContaining({ downloading: [], failed: [] })
      )
    )
  })

  it('tells the ComfyUI window when a model stops downloading partway', async () => {
    transfersModels('failsAfterBytes')

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    await vi.waitFor(
      () =>
        expect(mocks.runGate).toHaveBeenLastCalledWith(
          'inst-local',
          expect.objectContaining({ downloading: [], failed: [MODEL.filename] })
        ),
      { timeout: 5000 }
    )
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('tells the ComfyUI window a model was cancelled when it is cancelled in Downloads', async () => {
    transfersModels('cancelledInDownloads')

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    await vi.waitFor(
      () =>
        expect(mocks.runGate).toHaveBeenLastCalledWith(
          'inst-local',
          expect.objectContaining({ downloading: [], failed: [], cancelled: [MODEL.filename] })
        ),
      { timeout: 5000 }
    )
  })

  it('does not wait for a running download before opening the graph', async () => {
    transfersModels('hangs')

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    expect(mocks.open).toHaveBeenCalledOnce()
    expect(hasActiveTemplateDownloads(), 'the download keeps going after the open').toBe(true)
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('does not open the graph when the model download fails before it starts transferring', async () => {
    transfersModels('fails')

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.downloadFailed' })

    expect(await buildIsMissing()).toEqual([MODEL.filename])
    expect(mocks.open).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(mocks.runGate, 'no run waits on a download that never started').not.toHaveBeenCalled()
    expect(hasActiveTemplateDownloads()).toBe(false)
  })

  it('does not open the graph when the model download fails later without receiving any bytes', async () => {
    transfersModels('failsLater')

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.downloadFailed' })

    expect(await buildIsMissing()).toEqual([MODEL.filename])
    expect(mocks.open).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(hasActiveTemplateDownloads()).toBe(false)
  })

  it('opens the workflow once when the same launch is asked for again while it is under way', async () => {
    let finishOpening: (result: { opened: true }) => void = () => {}
    mocks.open.mockReturnValue(new Promise((resolve) => (finishOpening = resolve)))

    const first = launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')
    const again = launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalled())
    finishOpening({ opened: true })

    expect(await Promise.all([first, again])).toEqual([{ opened: true }, { opened: true }])
    expect(mocks.open).toHaveBeenCalledOnce()

    mocks.open.mockResolvedValue({ opened: true })
    await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')
    expect(
      mocks.open,
      'a launch asked for after the first one ended opens again'
    ).toHaveBeenCalledTimes(2)
  })

  it('keeps launches into different places apart', async () => {
    mocks.subject = 'user'
    const finishOpening: ((result: { opened: true }) => void)[] = []
    mocks.open.mockImplementation(() => new Promise((resolve) => finishOpening.push(resolve)))

    const local = launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')
    const cloud = launchCatalogWorkflow(PAGE, 'catalog-id', { where: 'cloud' }, 'personal')
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(2))

    for (const finish of finishOpening) finish({ opened: true })
    expect(await Promise.all([local, cloud])).toEqual([{ opened: true }, { opened: true }])
  })

  it('downloads the missing models when Download and open is asked for while an open without downloading is under way', async () => {
    let finishOpening: (result: { opened: true }) => void = () => {}
    mocks.open.mockReturnValueOnce(new Promise((resolve) => (finishOpening = resolve)))
    mocks.open.mockResolvedValue({ opened: true })

    const withoutFiles = launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', {
      downloadMissing: false
    })
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledOnce())
    const withFiles = launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', {
      downloadMissing: true
    })
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(2))
    finishOpening({ opened: true })

    expect(await Promise.all([withoutFiles, withFiles])).toEqual([
      { opened: true },
      { opened: true }
    ])
    expect(mocks.transfer.mock.calls.map(([job]) => (job as TransferRequest).filename)).toEqual([
      MODEL.filename
    ])
  })

  it('starts no download and opens nothing while a missing model is gated, and points to Get access', async () => {
    mocks.fetch.mockImplementation(async () => Response.json(WITH_INPUTS))
    answersModelSizes([MODEL_URL])

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.gatedModel' })

    expect(mocks.transfer, 'no model download that would fail is started').not.toHaveBeenCalled()
    expect(
      mocks.download,
      'no input file is fetched for a workflow that cannot run'
    ).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
    expect(mocks.runGate).not.toHaveBeenCalled()
    expect(hasActiveTemplateDownloads()).toBe(false)
  })

  it('asks Hugging Face afresh at Download and open, so access granted since the page opened counts', async () => {
    answersModelSizes([MODEL_URL])
    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.gatedModel' })

    answersModelSizes()

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })
    expect(mocks.transfer).toHaveBeenCalledOnce()
  })

  it('opens a gated workflow without downloading when that is what was asked for', async () => {
    answersModelSizes([MODEL_URL])

    expect(await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal')).toEqual({
      opened: true
    })
    expect(mocks.transfer).not.toHaveBeenCalled()
  })

  it('downloads the missing models with the shared Hugging Face sign-in', async () => {
    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    expect(mocks.transfer).toHaveBeenCalledWith(
      expect.objectContaining({ url: MODEL_URL, session: mocks.huggingFace })
    )
  })

  it('says the model is gated when Hugging Face still refuses the download', async () => {
    transfersModels('refusedAsGated')

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.gatedDownloadFailed' })

    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('says the disk is full when the models do not fit, before transferring anything', async () => {
    mocks.diskSpace.mockResolvedValue({ free: MODEL_BYTES.length, total: 1e15 })

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.noDiskSpace' })

    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('skips the download when the build already has every model', async () => {
    await putModelInBuild()

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })
    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(mocks.open).toHaveBeenCalledOnce()
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('downloads the input files a build lacks even when it has every model, then opens the graph with fresh lists', async () => {
    await putModelInBuild()
    mocks.fetch.mockImplementation(async () => Response.json(WITH_INPUTS))
    expect(await inputsMissing()).toEqual([SOFA])

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    expect(await inputsMissing()).toEqual([])
    expect(
      mocks.download.mock.calls.map(([, destPath]) => path.basename(destPath as string)),
      'a bypassed Load node never runs, so its file is not fetched'
    ).toEqual([SOFA])
    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith('inst-local')
    expect(
      mocks.refresh.mock.invocationCallOrder[0],
      'the Load nodes list the new files before the graph opens'
    ).toBeLessThan(mocks.open.mock.invocationCallOrder[0]!)
    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      { ...LOCAL, name: 'Example', graph: WITH_INPUTS },
      expect.anything()
    )
  })

  it('waits for the input files, then opens the graph while the models download', async () => {
    transfersModels('hangs')
    mocks.fetch.mockImplementation(async () => Response.json(WITH_INPUTS))
    let missingAtOpen: string[] | null = null
    mocks.open.mockImplementation(async () => {
      missingAtOpen = await inputsMissing()
      return { opened: true }
    })

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    expect(missingAtOpen, 'the images are in place when the graph opens').toEqual([])
    expect(mocks.download.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.transfer.mock.invocationCallOrder[0]!
    )
    expect(hasActiveTemplateDownloads(), 'the models keep downloading after the open').toBe(true)
  })

  it('stops and names the file when an input file does not download, before any model', async () => {
    mocks.fetch.mockImplementation(async () => Response.json(WITH_INPUTS))
    mocks.download.mockRejectedValue(new Error('Download failed: HTTP 503'))

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.inputDownloadFailed' })

    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('opens the graph as before when the example repository has no such input file', async () => {
    await putModelInBuild()
    mocks.fetch.mockImplementation(async () => Response.json(WITH_INPUTS))
    mocks.download.mockRejectedValue(new Error('Download failed: HTTP 404'))

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: true })

    expect(await inputsMissing()).toEqual([SOFA])
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      { ...LOCAL, name: 'Example', graph: WITH_INPUTS },
      expect.anything()
    )
  })

  it('starts no model and opens nothing when the account changes while the input files download', async () => {
    mocks.fetch.mockImplementation(async () => Response.json(WITH_INPUTS))
    mocks.download.mockImplementation((_url: string, destPath: string) => {
      mocks.subject = 'changed-subject'
      return placeInput(destPath)
    })

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.openFailed' })

    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('downloads nothing into a build from another workspace or one below the workflow’s minimum', async () => {
    mocks.installation.mockResolvedValueOnce({
      id: 'inst-local',
      installPath: buildDir,
      workspaceId: 'team-b'
    })
    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'apps.local.openUnknownBuild' })

    mocks.localBuilds.mockResolvedValueOnce([{ id: 'inst-local', version: '0.3.65' }])
    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', { downloadMissing: true })
    ).toEqual({ opened: false, error: 'workflowLaunch.updateBuild' })

    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
  })
})

describe('downloading one file a catalog workflow needs', () => {
  const ONE_MODEL = { directory: MODEL.directory, filename: MODEL.filename }
  const SECOND_MODEL = { directory: 'loras', filename: 'second.safetensors' }

  function useTwoModelGraph(): void {
    const second = {
      id: 6,
      type: 'LoraLoader',
      widgets_values: [SECOND_MODEL.filename, 1, 1],
      properties: {
        models: [
          {
            name: SECOND_MODEL.filename,
            url: 'https://huggingface.co/Comfy-Org/repo/resolve/main/second.safetensors',
            directory: SECOND_MODEL.directory
          }
        ]
      }
    }
    mocks.fetch.mockImplementation(async () =>
      Response.json({ ...GRAPH, nodes: [...GRAPH.nodes, second] })
    )
  }

  it('downloads only the asked model into the build, answers once it is in place, and refreshes the lists', async () => {
    transfersModels('completesLater')
    expect(await buildIsMissing()).toEqual([MODEL.filename])

    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: true })

    expect(await buildIsMissing()).toEqual([])
    expect(mocks.transfer.mock.calls.map(([job]) => (job as TransferRequest).filename)).toEqual([
      MODEL.filename
    ])
    expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith('inst-local')
    expect(mocks.open, 'downloading a file opens nothing').not.toHaveBeenCalled()
    expect(hasActiveTemplateDownloads()).toBe(false)
  })

  it('stops a model download on cancel and answers that it was cancelled, not failed', async () => {
    transfersModels('hangs')
    const download = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    await vi.waitFor(() => expect(mocks.transfer).toHaveBeenCalled())

    await vi.waitFor(() =>
      expect(mocks.runGate).toHaveBeenLastCalledWith(
        'inst-local',
        expect.objectContaining({ downloading: [MODEL.filename] })
      )
    )
    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)

    expect(await download).toEqual({ downloaded: false, cancelled: true })
    expect(hasActiveTemplateDownloads()).toBe(false)
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(
      mocks.runGate,
      'a run waiting on the model hears it was cancelled, not that it failed'
    ).toHaveBeenLastCalledWith(
      'inst-local',
      expect.objectContaining({ downloading: [], failed: [], cancelled: [MODEL.filename] })
    )
  })

  it('answers every request for the same model when it is cancelled', async () => {
    transfersModels('hangs')
    const first = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    await vi.waitFor(() => expect(mocks.transfer).toHaveBeenCalled())
    const second = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)

    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)

    expect(await Promise.all([first, second])).toEqual([
      { downloaded: false, cancelled: true },
      { downloaded: false, cancelled: true }
    ])
    expect(hasActiveTemplateDownloads()).toBe(false)
  })

  it('answers cancelled, not failed, when the model is cancelled in Downloads', async () => {
    transfersModels('cancelledInDownloads')

    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: false, cancelled: true })
  })

  it('says the disk is full instead of starting a model that does not fit next to the ones still downloading', async () => {
    useTwoModelGraph()
    transfersModels('hangs')
    mocks.diskSpace.mockResolvedValue({ free: MODEL_BYTES.length * 1.5, total: 1e15 })
    const first = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    await vi.waitFor(() => expect(mocks.transfer).toHaveBeenCalledOnce())

    const second = await downloadCatalogWorkflowFile(
      'catalog-id',
      'inst-local',
      'personal',
      SECOND_MODEL
    )
    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)

    expect(second).toEqual({ downloaded: false, error: 'workflowLaunch.noDiskSpace' })
    expect(mocks.transfer).toHaveBeenCalledOnce()
    expect(await first).toEqual({ downloaded: false, cancelled: true })
  })

  it('lets a second workflow join a model that is already downloading without counting its space twice', async () => {
    const listed = mocks.listed.getMockImplementation()
    mocks.listed.mockImplementation((id) =>
      id === 'other-id'
        ? { ...listed?.('catalog-id'), card: { ...listed?.('catalog-id')?.card, id } }
        : listed?.(id)
    )
    transfersModels('hangs')
    mocks.diskSpace.mockResolvedValue({ free: MODEL_BYTES.length * 1.5, total: 1e15 })
    const first = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    await vi.waitFor(() => expect(mocks.transfer).toHaveBeenCalledOnce())

    const second = downloadCatalogWorkflowFile('other-id', 'inst-local', 'personal', ONE_MODEL)
    await vi.waitFor(() =>
      expect(mocks.runGate).toHaveBeenLastCalledWith(
        'inst-local',
        expect.objectContaining({ downloading: [MODEL.filename] })
      )
    )
    cancelCatalogWorkflowFile('other-id', 'inst-local', ONE_MODEL)
    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)

    expect(await second).toEqual({ downloaded: false, cancelled: true })
    expect(await first).toEqual({ downloaded: false, cancelled: true })
  })

  it('lets two workflows that ask for the same model at the same moment share one reservation', async () => {
    const listed = mocks.listed.getMockImplementation()
    mocks.listed.mockImplementation((id) =>
      id === 'other-id'
        ? { ...listed?.('catalog-id'), card: { ...listed?.('catalog-id')?.card, id } }
        : listed?.(id)
    )
    transfersModels('hangs')
    const probes: Array<() => void> = []
    mocks.diskSpace.mockImplementation(
      () =>
        new Promise((resolve) =>
          probes.push(() => resolve({ free: MODEL_BYTES.length * 1.5, total: 1e15 }))
        )
    )
    const first = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    const second = downloadCatalogWorkflowFile('other-id', 'inst-local', 'personal', ONE_MODEL)
    await vi.waitFor(() => expect(probes).toHaveLength(2))

    mocks.diskSpace.mockResolvedValue({ free: MODEL_BYTES.length * 1.5, total: 1e15 })
    for (const probe of probes) probe()
    await vi.waitFor(() =>
      expect(mocks.runGate).toHaveBeenLastCalledWith(
        'inst-local',
        expect.objectContaining({ downloading: [MODEL.filename] })
      )
    )
    cancelCatalogWorkflowFile('other-id', 'inst-local', ONE_MODEL)
    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)

    expect(await second).toEqual({ downloaded: false, cancelled: true })
    expect(await first).toEqual({ downloaded: false, cancelled: true })
  })

  it('starts the next model once the space the earlier one needed is free again', async () => {
    useTwoModelGraph()
    transfersModels('hangs')
    mocks.diskSpace.mockResolvedValue({ free: MODEL_BYTES.length * 1.5, total: 1e15 })
    const first = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    await vi.waitFor(() => expect(mocks.transfer).toHaveBeenCalledOnce())
    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)
    await first

    const second = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', SECOND_MODEL)
    await vi.waitFor(() => expect(mocks.transfer).toHaveBeenCalledTimes(2))
    cancelCatalogWorkflowFile('catalog-id', 'inst-local', SECOND_MODEL)

    expect(await second).toEqual({ downloaded: false, cancelled: true })
  })

  it('reports how far the model has come, with the build and file it belongs to', async () => {
    transfersModels('hangs')
    const progress = vi.fn()
    void downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL, progress)

    await vi.waitFor(() => expect(progress).toHaveBeenCalled())

    expect(progress).toHaveBeenCalledExactlyOnceWith({
      id: 'catalog-id',
      build: 'inst-local',
      ...ONE_MODEL,
      percent: 25
    })
    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)
  })

  it('starts nothing when the cancel comes before the download has started', async () => {
    transfersModels('hangs')
    const download = downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)

    cancelCatalogWorkflowFile('catalog-id', 'inst-local', ONE_MODEL)

    expect(await download).toEqual({ downloaded: false, cancelled: true })
    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(hasActiveTemplateDownloads()).toBe(false)
  })

  it('downloads nothing when the build already has the model', async () => {
    await putModelInBuild()

    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: true })

    expect(mocks.transfer).not.toHaveBeenCalled()
  })

  it('starts nothing for a gated model and says how to get access', async () => {
    answersModelSizes([MODEL_URL])

    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: false, error: 'workflowLaunch.gatedFile' })

    expect(mocks.transfer).not.toHaveBeenCalled()
  })

  it('downloads the asked model with the shared Hugging Face sign-in', async () => {
    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: true })

    expect(mocks.transfer).toHaveBeenCalledWith(
      expect.objectContaining({ url: MODEL_URL, session: mocks.huggingFace })
    )
  })

  it('says the model is gated when Hugging Face refuses the file download', async () => {
    transfersModels('refusedAsGated')

    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: false, error: 'workflowLaunch.gatedDownloadFailed' })
  })

  it('says the download failed when the model does not arrive', async () => {
    transfersModels('failsAfterBytes')

    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: false, error: 'workflowLaunch.fileDownloadFailed' })

    expect(await buildIsMissing()).toEqual([MODEL.filename])
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it('downloads nothing the workflow does not use, or for a bad build, workflow or file', async () => {
    mocks.fetch.mockImplementation(async () => Response.json(WITH_INPUTS))
    for (const [id, build, file] of [
      ['catalog-id', 'inst-local', { directory: 'input', filename: SOFA }],
      [
        'catalog-id',
        'inst-local',
        { directory: 'diffusion_models', filename: 'z_image_bf16.safetensors' }
      ],
      ['catalog-id', '../build', ONE_MODEL],
      ['other-id', 'inst-local', ONE_MODEL],
      ['catalog-id', 'inst-local', { filename: MODEL.filename }],
      ['catalog-id', 'inst-local', { directory: MODEL.directory, filename: '' }]
    ] as const) {
      expect(
        await downloadCatalogWorkflowFile(id, build, 'personal', file),
        JSON.stringify([id, build, file])
      ).toEqual({ downloaded: false, error: 'workflowLaunch.fileDownloadFailed' })
    }
    expect(mocks.transfer).not.toHaveBeenCalled()
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it('downloads nothing into a build from another workspace', async () => {
    mocks.installation.mockResolvedValueOnce({
      id: 'inst-local',
      installPath: buildDir,
      workspaceId: 'team-b'
    })

    expect(
      await downloadCatalogWorkflowFile('catalog-id', 'inst-local', 'personal', ONE_MODEL)
    ).toEqual({ downloaded: false, error: 'apps.local.openUnknownBuild' })

    expect(mocks.transfer).not.toHaveBeenCalled()
  })

  it('forwards sanitized search attribution and resolved templateName into openCatalogInComfy', async () => {
    mocks.listed.mockImplementation((id) =>
      id === 'catalog-id'
        ? {
            card: {
              id: 'catalog-id',
              templateName: 'video_wan2_2_14B_t2v',
              title: 'Wan 2.2 14B Text to Video',
              canOpenLocal: true,
              canOpenCloud: true,
              minComfyUIVersion: '0.3.66'
            },
            templateName: 'video_wan2_2_14B_t2v',
            editorGraphUrl: URL,
            cloudPrompt: PROMPT
          }
        : undefined
    )

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', {
        searchId: 'srch_abc123',
        searchSessionId: 'sess_xyz789',
        openSource: 'launcher_search'
      })
    ).toEqual({ opened: true })

    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      {
        ...LOCAL,
        name: 'Wan 2.2 14B Text to Video',
        graph: GRAPH,
        attribution: {
          searchId: 'srch_abc123',
          searchSessionId: 'sess_xyz789',
          openSource: 'launcher_search',
          templateName: 'video_wan2_2_14B_t2v'
        }
      },
      expect.objectContaining({ workspaceId: 'personal', minComfyUIVersion: '0.3.66' })
    )
  })

  it('drops searchSessionId when searchId is absent or invalid', async () => {
    mocks.listed.mockImplementation((id) =>
      id === 'catalog-id'
        ? {
            card: {
              id: 'catalog-id',
              title: 'Example',
              canOpenLocal: true,
              canOpenCloud: true,
              minComfyUIVersion: '0.3.66'
            },
            editorGraphUrl: URL,
            cloudPrompt: PROMPT
          }
        : undefined
    )

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-id', LOCAL, 'personal', {
        searchId: 'bad id with spaces',
        searchSessionId: 'sess_orphan'
      })
    ).toEqual({ opened: true })

    expect(mocks.open).toHaveBeenCalledWith(
      PAGE,
      {
        ...LOCAL,
        name: 'Example',
        graph: GRAPH
      },
      expect.objectContaining({ workspaceId: 'personal' })
    )
  })

  it('refuses cloudPrompt fallback when editorGraphUrl returns HTTP 404 (withdrawn)', async () => {
    const withdrawnUrl = 'https://comfy.org/api/v1/catalog/media/wf-withdrawn-404/v1'
    mocks.fetch.mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
    mocks.listed.mockImplementation((id) =>
      id === 'catalog-withdrawn'
        ? {
            card: {
              id: 'catalog-withdrawn',
              title: 'Withdrawn Cloud Workflow',
              canOpenLocal: false,
              canOpenCloud: true,
              minComfyUIVersion: null
            },
            editorGraphUrl: withdrawnUrl,
            cloudPrompt: PROMPT
          }
        : undefined
    )

    expect(
      await launchCatalogWorkflow(PAGE, 'catalog-withdrawn', { where: 'cloud' }, 'personal')
    ).toEqual({ opened: false, error: 'workflowLaunch.openFailed' })
    expect(mocks.open).not.toHaveBeenCalled()
  })
})
