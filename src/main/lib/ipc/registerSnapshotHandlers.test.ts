import { beforeEach, expect, it, vi } from 'vitest'
import { init } from '../i18n'
import { registerSnapshotHandlers } from './registerSnapshotHandlers'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  pick: vi.fn(),
  read: vi.fn(),
  diff: vi.fn()
}))

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('../telemetry', () => ({}))
vi.mock('../../sources/standalone/torchStackCatalog', () => ({}))
vi.mock('../../sources/standalone/envPaths', () => ({
  PLATFORM_PREFIX: { [process.platform]: 'mac-' },
  stripPlatform: (value: string) => value
}))
vi.mock('./shared', async () => ({
  i18n: await import('../i18n'),
  validateExportEnvelope: (await import('../snapshots/exportImport')).validateExportEnvelope,
  ipcMain: { handle: mocks.handlers.set.bind(mocks.handlers) },
  BrowserWindow: { fromWebContents: () => ({}) },
  dialog: { showOpenDialog: mocks.pick },
  fs: { existsSync: () => true, promises: { readFile: mocks.read } },
  installations: { get: () => ({ installPath: '/test' }), list: () => [] },
  resolveSnapshotVersion: () => 'v1',
  diffAgainstCurrent: mocks.diff,
  detectGPU: () => null,
  sourceMap: {
    standalone: {
      getFieldOptions: (key: string) =>
        key === 'release' ? [{ value: 'v1' }] : [{ value: 'cpu', data: { variantId: 'cpu' } }],
      buildInstallation: () => ({})
    }
  },
  buildPinnedVariant: () => null,
  frozenSnapshotInstallOverrides: () => ({}),
  uniqueName: (name: string) => name,
  sanitizeDirName: (name: string) => name,
  defaultInstallDir: () => '/test',
  allocateUniqueDir: () => '/test/Studio',
  findDuplicatePath: () => ({ name: 'Studio 01' })
}))

const snapshot = JSON.stringify({
  type: 'comfyui-desktop-2-snapshot',
  version: 2,
  snapshots: [
    {
      version: 1,
      createdAt: '2026-03-01T12:00:00.000Z',
      trigger: 'boot',
      label: null,
      comfyui: { ref: 'v1', commit: null, releaseTag: 'v1', variant: 'mac-cpu' },
      customNodes: [],
      pipPackages: {}
    }
  ]
})

function invoke(channel: string, ...args: unknown[]) {
  const handler = mocks.handlers.get(channel)
  if (!handler) throw new Error(channel)
  return handler({}, ...args)
}

beforeEach(() => {
  init('en')
  registerSnapshotHandlers()
  mocks.read.mockResolvedValue(snapshot)
  mocks.pick.mockResolvedValue({ canceled: false, filePaths: ['file.json'] })
})

it.each(['import-snapshots-preview', 'preview-snapshot-file'])(
  'keeps cancellation silent on %s in Chinese',
  async (channel) => {
    init('zh')
    mocks.pick.mockResolvedValue({ canceled: true, filePaths: [] })
    await expect(invoke(channel)).resolves.toEqual({ ok: false })
  }
)

it.each([
  'import-snapshots-preview',
  'preview-snapshot-file',
  'preview-snapshot-path',
  'create-from-snapshot'
])('distinguishes invalid JSON from the wrong export format on %s', async (channel) => {
  mocks.read.mockResolvedValue('{')
  await expect(invoke(channel, 'file.json')).resolves.toEqual({
    ok: false,
    message: 'Invalid JSON file. Choose a snapshot exported from Comfy Desktop.'
  })
  init('zh')
  await expect(invoke(channel, 'file.json')).resolves.toEqual({
    ok: false,
    message: 'JSON 文件无效。请选择从 Comfy Desktop 导出的快照。'
  })
  mocks.read.mockResolvedValue('{}')
  await expect(invoke(channel, 'file.json')).resolves.toEqual({
    ok: false,
    message: '这不是 Comfy Desktop 导出的快照。请选择其他文件。'
  })
})

it('reports a file that disappears after selection without losing the filesystem error', async () => {
  init('zh')
  mocks.read.mockRejectedValueOnce(new Error('ENOENT /tmp/测试.json'))
  await expect(invoke('preview-snapshot-file')).resolves.toEqual({
    ok: false,
    message: 'Desktop 无法读取快照。请检查文件位置和访问权限后重试。\n\nENOENT /tmp/测试.json'
  })
})

it('keeps the release name intact in the selected language', async () => {
  const run = () => invoke('create-from-snapshot', 'file.json', 'Studio', 'v2-{beta}')
  await expect(run()).resolves.toMatchObject({
    ok: false,
    message: 'Release "v2-{beta}" is no longer available. Choose another release.'
  })
  init('zh')
  await expect(run()).resolves.toMatchObject({
    ok: false,
    message: '版本“v2-{beta}”已不可用。请选择其他版本。'
  })
})

it('directs the user to the hardware and name controls in the snapshot form', async () => {
  const run = (variant: string) =>
    invoke('create-from-snapshot', 'file.json', 'Studio', 'v1', variant)
  await expect(run('cuda')).resolves.toEqual({
    ok: false,
    message:
      'Hardware option "cuda" is unavailable for this release. Choose another hardware option.'
  })
  await expect(run('cpu')).resolves.toEqual({
    ok: false,
    message: 'The folder is already used by “Studio 01”. Enter a different build name.'
  })
  init('zh')
  await expect(run('cuda')).resolves.toEqual({
    ok: false,
    message: '此版本不提供硬件选项“cuda”。请选择其他硬件选项。'
  })
  await expect(run('cpu')).resolves.toEqual({
    ok: false,
    message: '“Studio 01”已在使用此文件夹。请更改构建名称后重试。'
  })
})

it('explains an expired preview and retains diagnostics when comparison fails', async () => {
  init('zh')
  await expect(invoke('import-snapshots-confirm', 'studio')).resolves.toEqual({
    ok: false,
    message: '快照预览已失效。请重新选择文件。'
  })
  await expect(invoke('import-snapshots-preview')).resolves.toMatchObject({ ok: true })
  mocks.diff.mockRejectedValueOnce(new Error('EACCES /tmp/Studio'))
  await expect(invoke('import-snapshots-diff', 'studio')).resolves.toEqual({
    ok: false,
    message: '无法比较快照与当前构建。请检查文件访问权限后重试。\n\nEACCES /tmp/Studio'
  })
})
