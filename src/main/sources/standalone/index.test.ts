import fs from 'fs'
import os from 'os'
import { init } from '../../lib/i18n'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '' },
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../../lib/fetch', () => ({
  fetchJSON: vi.fn()
}))

vi.mock('../../lib/comfyui-releases', () => ({
  getLatestStableTag: vi.fn()
}))

vi.mock('./gpuFallback', () => ({ detectGpuFallback: vi.fn(async () => null) }))

import en from '@comfyorg/shell-ui/locales/en.json'
import { standalone, buildPinnedVariant } from './index'
import { fetchJSON } from '../../lib/fetch'
import { getLatestStableTag } from '../../lib/comfyui-releases'
import { detectGpuFallback } from './gpuFallback'
import { PLATFORM_PREFIX } from './envPaths'
import type { FieldOption } from '../../types/sources'
import type { InstallationRecord } from '../../installations'

const mockedFetchJSON = vi.mocked(fetchJSON)
const mockedGetLatestStableTag = vi.mocked(getLatestStableTag)

const ARCH_SUFFIX = process.platform === 'win32' && process.arch === 'arm64' ? '-arm64' : ''
const VENDOR_ID = `${PLATFORM_PREFIX[process.platform] || 'win-'}nvidia${ARCH_SUFFIX}`

type R2Release = {
  tag: string
  comfyui_version: string
  comfyui_commit: string
  build: number
  date: string
  file: string
  size: number
  python_version: string
  torch_version: string
}

function makeR2Releases(tags: string[], options?: { vendorId?: string; comfyuiVersion?: string }) {
  const vendorId = options?.vendorId ?? VENDOR_ID
  const version = options?.comfyuiVersion ?? '0.18.3'
  const releases: R2Release[] = tags.map((tag) => ({
    tag,
    comfyui_version: version,
    comfyui_commit: 'abc123',
    build: 1,
    date: '2026-03-15T00:00:00Z',
    file: `${vendorId}-${tag}.tar.gz`,
    size: 1048576,
    python_version: '3.13.12',
    torch_version: '2.7.0'
  }))
  const latest: Record<string, R2Release> = { [vendorId]: releases[0]! }
  const vendorReleases: Record<string, { releases: R2Release[] }> = { [vendorId]: { releases } }
  return { latest, vendorReleases, vendorId }
}

describe('standalone.buildInstallation', () => {
  const makeRelease = (value: string, tag?: string): FieldOption => ({
    value,
    label: value,
    data: { tag: tag || value, vendorReleases: {} } as unknown as Record<string, unknown>
  })

  const makeVariant = (variantId: string): FieldOption => ({
    value: variantId,
    label: variantId,
    data: {
      variantId,
      manifest: { id: variantId, comfyui_ref: '0.18.3', python_version: '3.13.12' },
      downloadUrl: 'https://example.com/download.tar.gz',
      downloadFiles: [
        { url: 'https://example.com/download.tar.gz', filename: 'download.tar.gz', size: 1000 }
      ],
      r2Release: {
        tag: 'v0.18.2-env1',
        comfyui_version: '0.18.2',
        comfyui_commit: 'abc123',
        build: 1,
        date: '2026-03-15T00:00:00Z',
        file: 'download.tar.gz',
        size: 1000,
        python_version: '3.13.12',
        torch_version: '2.7.0'
      }
    } as unknown as Record<string, unknown>
  })

  it('Stable: sets autoUpdateComfyUI + updateChannel="stable" so post-install checks out the latest stable tag', () => {
    const result = standalone.buildInstallation({
      release: makeRelease('stable', 'v0.18.2-env1'),
      variant: makeVariant(VENDOR_ID)
    })
    expect(result.autoUpdateComfyUI).toBe(true)
    expect(result.updateChannel).toBe('stable')
  })

  it('Latest on GitHub: sets autoUpdateComfyUI + updateChannel="latest" so post-install fast-forwards to master HEAD', () => {
    const result = standalone.buildInstallation({
      release: makeRelease('latest', 'v0.18.2-env1'),
      variant: makeVariant(VENDOR_ID)
    })
    expect(result.autoUpdateComfyUI).toBe(true)
    expect(result.updateChannel).toBe('latest')
  })

  it('uses r2Release tag as releaseTag for both channels', () => {
    const stable = standalone.buildInstallation({
      release: makeRelease('stable', 'v0.18.2-env1'),
      variant: makeVariant(VENDOR_ID)
    })
    const latest = standalone.buildInstallation({
      release: makeRelease('latest', 'v0.18.2-env1'),
      variant: makeVariant(VENDOR_ID)
    })
    expect(stable.releaseTag).toBe('v0.18.2-env1')
    expect(latest.releaseTag).toBe('v0.18.2-env1')
  })

  it('freezes originalBuild and originalTorchVersion from r2Release on the installation', () => {
    const result = standalone.buildInstallation({
      release: makeRelease('stable', 'v0.18.2-env1'),
      variant: makeVariant(VENDOR_ID)
    })
    expect(result.originalBuild).toBe(1)
    expect(result.originalTorchVersion).toBe('2.7.0')
  })

  it('asks a new install only for its release, ComfyUI version and variant', () => {
    expect(standalone.fields.map((field) => field.id)).toEqual([
      'release',
      'comfyVersion',
      'variant'
    ])
  })

  it('labels the version row Version, the same as the first-use summary', () => {
    expect(standalone.fields.find((field) => field.id === 'comfyVersion')?.label).toBe(
      'standalone.comfyVersion'
    )
    expect(en.standalone.comfyVersion).toBe('Version')
    expect(en.standalone.comfyVersion).toBe(en.setup.version)
  })

  it('writes no starter workflow onto a new install, even from a stale template selection', () => {
    const result = standalone.buildInstallation({
      release: makeRelease('stable', 'v0.18.2-env1'),
      variant: makeVariant(VENDOR_ID),
      bundledTemplate: { value: 'image_z_image_turbo', label: 'Z-Image', data: { sizeBytes: 5 } }
    })
    for (const field of [
      'bundledTemplateId',
      'bundledTemplateSizeBytes',
      'pendingTemplateOpen',
      'downloadTemplateModels'
    ]) {
      expect(result, field).not.toHaveProperty(field)
    }
  })
})

describe('buildPinnedVariant', () => {
  const releases: R2Release[] = [
    {
      tag: 'v0.20.0-env1',
      comfyui_version: '0.20.0',
      comfyui_commit: 'cNew',
      build: 2,
      date: '2026-05-01T00:00:00Z',
      file: 'new.tar.gz',
      size: 2000,
      python_version: '3.13.0',
      torch_version: '2.8.0'
    },
    {
      tag: 'v0.18.2-env1',
      comfyui_version: '0.18.2',
      comfyui_commit: 'cOld',
      build: 1,
      date: '2026-03-15T00:00:00Z',
      file: 'old.tar.gz',
      size: 1000,
      python_version: '3.12.0',
      torch_version: '2.7.0'
    }
  ]

  const makeReleaseOption = (vendorId: string, history: R2Release[]): FieldOption => ({
    value: 'stable',
    label: 'stable',
    data: { tag: history[0]?.tag, vendorReleases: { [vendorId]: history } } as unknown as Record<
      string,
      unknown
    >
  })

  it('pins to the exact historical bundle tag when it still exists in R2', () => {
    const option = buildPinnedVariant(
      makeReleaseOption(VENDOR_ID, releases),
      VENDOR_ID,
      'v0.18.2-env1'
    )
    expect(option).not.toBeNull()
    const data = option!.data as { variantId: string; r2Release: R2Release; downloadUrl: string }
    expect(data.variantId).toBe(VENDOR_ID)
    expect(data.r2Release.tag).toBe('v0.18.2-env1')
    expect(data.r2Release.python_version).toBe('3.12.0')
    expect(data.downloadUrl).toContain('v0.18.2-env1')
    expect(data.downloadUrl).toContain('old.tar.gz')
  })

  it('feeds buildInstallation so the install freezes to the exact bundle env', () => {
    const releaseOption = makeReleaseOption(VENDOR_ID, releases)
    const pinned = buildPinnedVariant(releaseOption, VENDOR_ID, 'v0.18.2-env1')!
    const inst = standalone.buildInstallation({ release: releaseOption, variant: pinned })
    expect(inst.releaseTag).toBe('v0.18.2-env1')
    expect(inst.version).toBe('0.18.2')
    expect(inst.pythonVersion).toBe('3.12.0')
    expect(inst.originalTorchVersion).toBe('2.7.0')
  })

  it('returns null when the tag has been pruned, so the caller can fall back to newest', () => {
    const option = buildPinnedVariant(
      makeReleaseOption(VENDOR_ID, releases),
      VENDOR_ID,
      'v0.99.99-env1'
    )
    expect(option).toBeNull()
  })

  it('returns null when the vendor has no history for the variant', () => {
    const option = buildPinnedVariant(
      makeReleaseOption(VENDOR_ID, releases),
      'win-unknown-vendor',
      'v0.18.2-env1'
    )
    expect(option).toBeNull()
  })
})

describe('standalone.getFieldOptions release', () => {
  function setupMockReleases() {
    const { latest, vendorReleases, vendorId } = makeR2Releases(['v0.18.3-env1', 'v0.18.2-env1'])
    vendorReleases[vendorId]!.releases[0]!.date = '2026-04-01T00:00:00Z'
    vendorReleases[vendorId]!.releases[1]!.date = '2026-03-15T00:00:00Z'
    vendorReleases[vendorId]!.releases[1]!.comfyui_version = '0.18.2'
    latest[vendorId] = vendorReleases[vendorId]!.releases[0]!
    mockedFetchJSON.mockImplementation((url: string) => {
      if (url.includes('latest.json')) return Promise.resolve(latest)
      return Promise.resolve(vendorReleases[vendorId]!)
    })
  }

  it('returns exactly the two IPP channel options (Stable + Latest on GitHub)', async () => {
    setupMockReleases()
    const options = await standalone.getFieldOptions!('release', {}, { includeLatestStable: true })
    expect(options.length).toBe(2)
    expect(options[0]!.value).toBe('stable')
    expect(options[0]!.recommended).toBe(true)
    expect(options[1]!.value).toBe('latest')
    expect(options[1]!.recommended).toBeUndefined()
  })

  it('returns no options when includeLatestStable is omitted', async () => {
    setupMockReleases()
    const options = await standalone.getFieldOptions!('release', {}, {})
    expect(options).toEqual([])
  })

  it('both entries point data.tag at the newest available bundle', async () => {
    setupMockReleases()
    const options = await standalone.getFieldOptions!('release', {}, { includeLatestStable: true })
    const stableData = options.find((o) => o.value === 'stable')!.data as Record<string, unknown>
    const latestData = options.find((o) => o.value === 'latest')!.data as Record<string, unknown>
    expect(stableData.tag).toBe('v0.18.3-env1')
    expect(latestData.tag).toBe('v0.18.3-env1')
  })

  it('Stable entry threads the upstream stable tag through data.latestStableTag', async () => {
    setupMockReleases()
    mockedGetLatestStableTag.mockResolvedValue('v1.19.5')
    const options = await standalone.getFieldOptions!('release', {}, { includeLatestStable: true })
    const stableData = options.find((o) => o.value === 'stable')!.data as Record<string, unknown>
    expect(stableData.latestStableTag).toBe('v1.19.5')
  })
})

describe('standalone.fixupCopy', () => {
  it.each([
    ['en', 'Copying user from the previous installation', 'remaining'],
    ['zh', '正在从旧版安装中复制 user', '剩余']
  ])(
    'keeps the folder name and progress when copying migrated files in %s',
    async (locale, action, remaining) => {
      init(locale)
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-copy-'))
      try {
        const dest = path.join(root, 'new')
        fs.mkdirSync(path.join(root, 'user'))
        fs.writeFileSync(path.join(root, 'user', 'settings.json'), '{}')
        fs.mkdirSync(path.join(dest, 'ComfyUI'), { recursive: true })
        const progress = vi.fn()
        await standalone.fixupCopy!(
          {
            id: 'legacy',
            name: 'Legacy Desktop',
            createdAt: new Date(0).toISOString(),
            sourceId: 'standalone',
            adopted: true,
            adoptedBaseDir: root,
            installPath: root
          },
          dest,
          progress
        )
        expect(progress).toHaveBeenCalledWith('copy', {
          percent: 0,
          status: expect.stringContaining(action)
        })
        expect(progress).toHaveBeenLastCalledWith('copy', {
          percent: 100,
          status: expect.stringContaining(remaining)
        })
        expect(fs.readFileSync(path.join(dest, 'ComfyUI', 'user', 'settings.json'), 'utf8')).toBe(
          '{}'
        )
      } finally {
        fs.rmSync(root, { recursive: true, force: true })
        init('en')
      }
    }
  )
})

describe('standalone.getLaunchCommand for adopted Legacy Desktop installs', () => {
  const installPath = path.join('C:', 'fake', 'installs', 'adopted')
  const adoptedBaseDir = path.join('C:', 'Users', 'me', 'Documents', 'ComfyUI')
  const adoptedPythonPath = path.join(adoptedBaseDir, '.venv', 'Scripts', 'python.exe')

  beforeEach(() => {
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function makeAdoptedRecord(overrides: Partial<InstallationRecord> = {}): InstallationRecord {
    return {
      id: 'inst-1',
      name: 'ComfyUI',
      createdAt: new Date().toISOString(),
      sourceId: 'standalone',
      installPath,
      adopted: true,
      adoptedBaseDir,
      adoptedPythonPath,
      useSharedModels: true,
      useSharedInput: false,
      useSharedOutput: false,
      inputDir: path.join(adoptedBaseDir, 'input'),
      outputDir: path.join(adoptedBaseDir, 'output'),
      launchArgs: '--listen 127.0.0.1 --port 8188',
      ...overrides
    } as InstallationRecord
  }

  it('uses adoptedPythonPath for the cmd instead of standalone-env python', () => {
    const cmd = standalone.getLaunchCommand!(makeAdoptedRecord())
    expect(cmd).not.toBeNull()
    expect(cmd!.cmd).toBe(adoptedPythonPath)
  })

  it('runs ComfyUI/main.py from installPath (not from adoptedBaseDir)', () => {
    const cmd = standalone.getLaunchCommand!(makeAdoptedRecord())!
    expect(cmd.cwd).toBe(installPath)
    expect(cmd.args![0]).toBe('-s')
    expect(cmd.args![1]).toBe(path.join('ComfyUI', 'main.py'))
  })

  it('injects only --base-directory / --user-directory rooted at adoptedBaseDir', () => {
    const cmd = standalone.getLaunchCommand!(makeAdoptedRecord())!
    const args = cmd.args!
    const idx = (flag: string) => args.indexOf(flag)
    expect(args[idx('--base-directory') + 1]).toBe(adoptedBaseDir)
    expect(args[idx('--user-directory') + 1]).toBe(path.join(adoptedBaseDir, 'user'))
    expect(args.includes('--input-directory')).toBe(false)
    expect(args.includes('--output-directory')).toBe(false)
  })

  it('pins --database-url at the legacy user dir so SQLite can open it', () => {
    const cmd = standalone.getLaunchCommand!(makeAdoptedRecord())!
    const args = cmd.args!
    const idx = args.indexOf('--database-url')
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(args[idx + 1]).toBe(`sqlite:///${path.join(adoptedBaseDir, 'user', 'comfyui.db')}`)
  })

  it('does not override a user-supplied --database-url', () => {
    const userUrl = 'sqlite:///D:/custom/path/my.db'
    const cmd = standalone.getLaunchCommand!(
      makeAdoptedRecord({ launchArgs: `--port 8188 --database-url ${userUrl}` })
    )!
    const args = cmd.args!
    const positions = args
      .map((value, index) => (value === '--database-url' ? index : -1))
      .filter((index) => index >= 0)
    expect(positions.length).toBe(1)
    expect(args[positions[0]! + 1]).toBe(userUrl)
  })

  it('does not override a user-supplied --database-url=VALUE form', () => {
    const cmd = standalone.getLaunchCommand!(
      makeAdoptedRecord({ launchArgs: '--port 8188 --database-url=sqlite:///:memory:' })
    )!
    const args = cmd.args!
    expect(args.includes('--database-url')).toBe(false)
    expect(args.some((a) => a === '--database-url=sqlite:///:memory:')).toBe(true)
  })

  it('places adopt CLI args before user launchArgs so user values win on conflict', () => {
    const cmd = standalone.getLaunchCommand!(
      makeAdoptedRecord({
        launchArgs: '--listen 0.0.0.0 --port 9000 --base-directory /custom/override'
      })
    )!
    const args = cmd.args!
    const positions = args
      .map((value, index) => (value === '--base-directory' ? index : -1))
      .filter((index) => index >= 0)
    expect(positions.length).toBe(2)
    expect(positions[0]!).toBeLessThan(positions[1]!)
    expect(args[positions[1]! + 1]).toBe('/custom/override')
  })

  it('extracts the port from user launchArgs', () => {
    const cmd = standalone.getLaunchCommand!(makeAdoptedRecord())!
    expect(cmd.port).toBe(8188)
  })

  it('returns null when adoptedPythonPath is missing', () => {
    const cmd = standalone.getLaunchCommand!(makeAdoptedRecord({ adoptedPythonPath: undefined }))
    expect(cmd).toBeNull()
  })

  it('does not inject adopt args when adopted flag is absent', () => {
    const record = makeAdoptedRecord({ adopted: undefined })
    const cmd = standalone.getLaunchCommand!(record)
    expect(cmd).not.toBeNull()
    expect(cmd!.args!.includes('--base-directory')).toBe(false)
    expect(cmd!.args!.includes('--user-directory')).toBe(false)
  })
})

describe('standalone.getFieldOptions variant version display', () => {
  function setupVersionGap() {
    const { latest, vendorReleases, vendorId } = makeR2Releases(['v0.20.1-env1'], {
      comfyuiVersion: '0.20.1'
    })
    mockedFetchJSON.mockImplementation((url: string) => {
      if (url.includes('latest.json')) return Promise.resolve(latest)
      return Promise.resolve(vendorReleases[vendorId]!)
    })
    return { vendorId }
  }

  async function getReleaseOption(value: string) {
    const releaseOptions = await standalone.getFieldOptions!(
      'release',
      {},
      { includeLatestStable: true }
    )
    return releaseOptions.find((o) => o.value === value)!
  }

  it('variant card shows the upstream stable version (not the bundled one) when "Stable" is selected', async () => {
    const { vendorId } = setupVersionGap()
    mockedGetLatestStableTag.mockResolvedValue('v0.22.3')
    const release = await getReleaseOption('stable')

    const variants = await standalone.getFieldOptions!('variant', { release }, {})
    const card = variants.find((o) => o.value === vendorId)!
    expect(card.description).toContain('ComfyUI 0.22.3')
    expect(card.description).not.toContain('ComfyUI 0.20.1')
  })

  it('variant card falls back to the bundled version when the upstream tag is unresolved', async () => {
    const { vendorId } = setupVersionGap()
    mockedGetLatestStableTag.mockResolvedValue(null)
    const release = await getReleaseOption('stable')

    const variants = await standalone.getFieldOptions!('variant', { release }, {})
    const card = variants.find((o) => o.value === vendorId)!
    expect(card.description).toContain('ComfyUI 0.20.1')
  })

  it('variant card shows the upstream version as a nightly (not the bundled one) when "Latest on GitHub" is selected', async () => {
    const { vendorId } = setupVersionGap()
    mockedGetLatestStableTag.mockResolvedValue('v0.22.3')
    const release = await getReleaseOption('latest')

    const variants = await standalone.getFieldOptions!('variant', { release }, {})
    const card = variants.find((o) => o.value === vendorId)!
    expect(card.description).toContain('ComfyUI 0.22.3 (nightly)')
    expect(card.description).not.toContain('ComfyUI 0.20.1')
  })

  it('variant card falls back to the bundled version on "Latest on GitHub" when the upstream tag is unresolved', async () => {
    const { vendorId } = setupVersionGap()
    mockedGetLatestStableTag.mockResolvedValue(null)
    const release = await getReleaseOption('latest')

    const variants = await standalone.getFieldOptions!('variant', { release }, {})
    const card = variants.find((o) => o.value === vendorId)!
    expect(card.description).toContain('ComfyUI 0.20.1')
    expect(card.description).not.toContain('nightly')
  })
})

describe('standalone.getFieldOptions variant recommendation', () => {
  const PREFIX = PLATFORM_PREFIX[process.platform] || 'win-'

  async function recommendedVariant(gpu: string): Promise<string | undefined> {
    const gpuBuild = makeR2Releases(['v0.20.1-env1'], { vendorId: VENDOR_ID })
    const cpuBuild = makeR2Releases(['v0.20.1-env1'], { vendorId: `${PREFIX}cpu${ARCH_SUFFIX}` })
    const latest = { ...gpuBuild.latest, ...cpuBuild.latest }
    const vendorReleases = { ...gpuBuild.vendorReleases, ...cpuBuild.vendorReleases }
    mockedFetchJSON.mockImplementation((url: string) => {
      if (url.includes('latest.json')) return Promise.resolve(latest)
      const id = Object.keys(vendorReleases).find((v) => url.includes(`/${v}/`))!
      return Promise.resolve(vendorReleases[id]!)
    })
    mockedGetLatestStableTag.mockResolvedValue('v0.22.3')
    const releases = await standalone.getFieldOptions!('release', {}, { includeLatestStable: true })
    const release = releases.find((o) => o.value === 'stable')!
    const variants = await standalone.getFieldOptions!('variant', { release }, { gpu })
    return variants.find((o) => o.recommended)?.value
  }

  it('recommends the GPU build for a GPU with no fallback', async () => {
    expect(await recommendedVariant('nvidia')).toBe(VENDOR_ID)
  })

  it('recommends the CPU build when the GPU build cannot start on this machine', async () => {
    vi.mocked(detectGpuFallback).mockResolvedValueOnce({
      kind: 'old-nvidia-driver',
      driverVersion: '512.15',
      minimumVersion: '527.41'
    })
    expect(await recommendedVariant('nvidia')).toBe(`${PREFIX}cpu${ARCH_SUFFIX}`)
  })
})

describe('standalone.getFieldOptions architecture filter', () => {
  const realPlatform = process.platform
  const realArch = process.arch
  function setHost(platform: NodeJS.Platform, arch: NodeJS.Architecture): void {
    Object.defineProperty(process, 'platform', { value: platform })
    Object.defineProperty(process, 'arch', { value: arch })
  }
  afterEach(() => setHost(realPlatform, realArch))

  function setupCatalog(vendorIds: string[]) {
    const latest: Record<string, R2Release> = {}
    const vendorReleases: Record<string, { releases: R2Release[] }> = {}
    for (const vendorId of vendorIds) {
      const catalog = makeR2Releases(['v0.34.0-env1'], { vendorId })
      latest[vendorId] = catalog.latest[vendorId]!
      vendorReleases[vendorId] = catalog.vendorReleases[vendorId]!
    }
    mockedGetLatestStableTag.mockResolvedValue('v0.34.0')
    mockedFetchJSON.mockImplementation((url: string) => {
      if (url.includes('latest.json')) return Promise.resolve(latest)
      const vendorId = /\/([^/]+)\/releases\.json$/.exec(url)?.[1] ?? ''
      return Promise.resolve(vendorReleases[vendorId] ?? { releases: [] })
    })
  }

  async function stableRelease(): Promise<FieldOption | undefined> {
    const releases = await standalone.getFieldOptions!('release', {}, { includeLatestStable: true })
    return releases.find((o) => o.value === 'stable')
  }

  async function variantIds(): Promise<string[]> {
    const release = await stableRelease()
    if (!release) return []
    const variants = await standalone.getFieldOptions!('variant', { release }, {})
    return variants.map((o) => o.value)
  }

  const CATALOG = [
    'win-nvidia',
    'win-nvidia-arm64',
    'win-cpu',
    'win-amd',
    'mac-mps',
    'linux-nvidia',
    'beta-win-nvidia-arm64'
  ]

  it('a native ARM64 Windows app is offered only the -arm64 bundles, beta included', async () => {
    setHost('win32', 'arm64')
    setupCatalog(CATALOG)
    expect(await variantIds()).toEqual(['win-nvidia-arm64', 'beta-win-nvidia-arm64'])
  })

  it('an x64 Windows app never sees the -arm64 bundles, beta or not', async () => {
    setHost('win32', 'x64')
    setupCatalog(CATALOG)
    expect(await variantIds()).toEqual(['win-nvidia', 'win-cpu', 'win-amd'])
  })

  it('a beta- id is only accepted in front of the host platform prefix', async () => {
    setHost('darwin', 'arm64')
    setupCatalog(['mac-mps', 'beta-win-nvidia-arm64', 'beta-mac-mps'])
    expect(await variantIds()).toEqual(['mac-mps', 'beta-mac-mps'])
  })

  it('labels a beta card as such and still recommends it on an NVIDIA host', async () => {
    setHost('win32', 'arm64')
    setupCatalog(CATALOG)
    const release = (await stableRelease())!
    const cards = await standalone.getFieldOptions!('variant', { release }, { gpu: 'nvidia' })
    const beta = cards.find((c) => c.value === 'beta-win-nvidia-arm64')
    expect(beta!.label).toBe('NVIDIA (ARM64) Beta')
    expect(beta!.recommended).toBe(true)
  })

  it('an ARM64 Windows app gets no release options when R2 only has x64 bundles', async () => {
    setHost('win32', 'arm64')
    setupCatalog(['win-nvidia', 'win-cpu'])
    const releases = await standalone.getFieldOptions!('release', {}, { includeLatestStable: true })
    expect(releases).toEqual([])
  })

  it('an ARM64 Linux app gets no release options when R2 only has x64 bundles', async () => {
    setHost('linux', 'arm64')
    setupCatalog(['linux-nvidia', 'linux-amd'])
    const releases = await standalone.getFieldOptions!('release', {}, { includeLatestStable: true })
    expect(releases).toEqual([])
  })

  it('an ARM64 Linux app accepts only explicitly suffixed ARM64 bundles', async () => {
    setHost('linux', 'arm64')
    setupCatalog(['linux-nvidia', 'linux-nvidia-arm64'])
    expect(await variantIds()).toEqual(['linux-nvidia-arm64'])
  })

  it('macOS keeps its unsuffixed ARM64 bundle', async () => {
    setHost('darwin', 'arm64')
    setupCatalog(CATALOG)
    expect(await variantIds()).toEqual(['mac-mps'])
  })

  it('labels the ARM64 NVIDIA card and recommends it on an NVIDIA host', async () => {
    setHost('win32', 'arm64')
    setupCatalog(CATALOG)
    const release = (await stableRelease())!
    const [card] = await standalone.getFieldOptions!('variant', { release }, { gpu: 'nvidia' })
    expect(card!.value).toBe('win-nvidia-arm64')
    expect(card!.label).toBe('NVIDIA (ARM64)')
    expect(card!.recommended).toBe(true)
    expect(card!.description).toContain('ComfyUI 0.34.0')
  })
})
