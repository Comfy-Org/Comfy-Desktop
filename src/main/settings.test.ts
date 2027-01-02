import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'comfyui-desktop-2-settings-'))
const homePath = path.join(tmpRoot, 'home')
const userDataPath = path.join(homePath, 'AppData', 'Roaming', 'comfyui-desktop-2')
const adminHomePath = path.join(tmpRoot, 'Administrator')
const adminUserDataPath = path.join(adminHomePath, 'AppData', 'Roaming', 'comfyui-desktop-2')
const xdgConfigHome = path.join(homePath, '.config')
const xdgCacheHome = path.join(homePath, '.cache')
const adminXdgCacheHome = path.join(adminHomePath, '.cache')
const originalXdgConfigHome = process.env.XDG_CONFIG_HOME
const originalXdgCacheHome = process.env.XDG_CACHE_HOME

process.env.XDG_CONFIG_HOME = xdgConfigHome
process.env.XDG_CACHE_HOME = xdgCacheHome
fs.mkdirSync(homePath, { recursive: true })
fs.mkdirSync(path.join(homePath, 'ComfyUI-Installs'), { recursive: true })
fs.mkdirSync(userDataPath, { recursive: true })
fs.mkdirSync(adminHomePath, { recursive: true })
fs.mkdirSync(adminUserDataPath, { recursive: true })
fs.mkdirSync(xdgConfigHome, { recursive: true })
fs.mkdirSync(xdgCacheHome, { recursive: true })

const catalogWorkflows = vi.hoisted(() => ({ enabled: true }))
vi.mock('@comfyorg/desktop-host-contract/src/shared/catalogWorkflows', () => ({
  catalogWorkflowsEnabled: () => catalogWorkflows.enabled
}))

let settings: {
  set: (key: string, value: unknown) => void
  get: (key: string) => unknown
  has: (key: string) => boolean
  defaults: { onAppClose: 'tray' | 'quit' }
  resolveBetaFeaturesEnabled: () => boolean
  readSettled: (signal?: AbortSignal) => Promise<Record<string, unknown> | null>
  peekBetaFeaturesEnabled: () => boolean
  peekAgentEnabled: () => boolean
  startPage: () => string
  telemetryConsent: () => boolean | undefined
  getTrackedSettingsTelemetryProperties: (
    keys?: readonly string[]
  ) => Record<string, boolean | number | string | null>
}

const settingsPath =
  process.platform === 'linux'
    ? path.join(xdgConfigHome, 'comfyui-desktop-2', 'settings.json')
    : path.join(userDataPath, 'settings.json')
const expectedCacheDir =
  process.platform === 'linux'
    ? path.join(xdgCacheHome, 'comfyui-desktop-2', 'download-cache')
    : path.join(userDataPath, 'download-cache')
const copiedAdminCacheDir =
  process.platform === 'linux'
    ? path.join(adminXdgCacheHome, 'comfyui-desktop-2', 'download-cache')
    : path.join(adminUserDataPath, 'download-cache')
const shouldRewriteCopiedDefaults = process.platform === 'win32'

function readPersistedSettings(): Record<string, unknown> {
  const raw = fs.readFileSync(settingsPath, 'utf-8')
  return JSON.parse(raw) as Record<string, unknown>
}

beforeEach(async () => {
  fs.rmSync(path.dirname(settingsPath), { recursive: true, force: true })
  vi.resetModules()
  vi.doMock('electron', () => ({
    app: {
      getPath: (name: string) => {
        if (name === 'home') return homePath
        return userDataPath
      }
    }
  }))
  settings = await import('./settings')
})

afterAll(() => {
  if (originalXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = originalXdgConfigHome
  if (originalXdgCacheHome === undefined) delete process.env.XDG_CACHE_HOME
  else process.env.XDG_CACHE_HOME = originalXdgCacheHome
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

function failReads(...failing: string[]): void {
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')
  const realRead = fs.readFileSync.bind(fs) as typeof fs.readFileSync
  vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, opts?: unknown) => {
    if (typeof p === 'string' && failing.includes(p)) {
      const err = new Error('fake EPERM') as NodeJS.ErrnoException
      err.code = 'EPERM'
      throw err
    }
    return realRead(p, opts as BufferEncoding)
  }) as typeof fs.readFileSync)
}

describe('settings saved with a UTF-8 byte order mark', () => {
  const withBom = (stored: Record<string, unknown>): void => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, '\uFEFF' + JSON.stringify(stored), 'utf-8')
  }

  it('reads the stored values instead of falling back to defaults', () => {
    const dir = path.join(homePath, 'Pictures', 'renders')
    withBom({ onAppClose: 'quit', lastSaveDialogDir: dir })

    expect(settings.get('onAppClose')).toBe('quit')
    expect(settings.get('lastSaveDialogDir')).toBe(dir)
    expect(settings.has('lastSaveDialogDir')).toBe(true)
  })

  it('peeks the stored values before anything loads them', () => {
    withBom({ agentEnabled: false })

    expect(settings.peekAgentEnabled()).toBe(false)
  })

  it('keeps the stored values when another setting is saved', () => {
    const dir = path.join(homePath, 'Pictures', 'renders')
    withBom({ lastSaveDialogDir: dir })

    settings.set('onAppClose', 'quit')

    expect(readPersistedSettings()['lastSaveDialogDir']).toBe(dir)
  })
})

describe('settings unset/default semantics', () => {
  it('treats undefined as unset and falls back to default', () => {
    settings.set('onAppClose', 'quit')
    expect(settings.get('onAppClose')).toBe('quit')

    settings.set('onAppClose', undefined)

    expect(settings.get('onAppClose')).toBe(settings.defaults.onAppClose)
    const persisted = readPersistedSettings()
    expect(persisted).not.toHaveProperty('onAppClose')
  })

  it('persists and clears the nullable lastSaveDialogDir', () => {
    const dir = path.join(homePath, 'Pictures', 'renders')
    settings.set('lastSaveDialogDir', dir)
    expect(settings.get('lastSaveDialogDir')).toBe(dir)
    expect(readPersistedSettings()['lastSaveDialogDir']).toBe(dir)

    settings.set('lastSaveDialogDir', undefined)
    expect(settings.get('lastSaveDialogDir')).toBeUndefined()
    expect(readPersistedSettings()).not.toHaveProperty('lastSaveDialogDir')
  })

  it('normalizes legacy null values to unset on write', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ autoUpdate: null }, null, 2), 'utf-8')

    expect(settings.get('autoUpdate')).toBeUndefined()

    settings.set('theme', 'dark')

    const persisted = readPersistedSettings()
    expect(persisted).not.toHaveProperty('autoUpdate')
    expect(persisted['theme']).toBe('dark')
  })

  it('drops the legacy primaryInstallId and pinnedInstallIds keys on load', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          primaryInstallId: 'inst-1',
          pinnedInstallIds: ['inst-2', 'inst-3'],
          theme: 'dark'
        },
        null,
        2
      ),
      'utf-8'
    )

    expect(settings.get('primaryInstallId' as string)).toBeUndefined()
    expect(settings.get('pinnedInstallIds' as string)).toBeUndefined()
    expect(settings.get('theme')).toBe('dark')

    const persisted = readPersistedSettings()
    expect(persisted).not.toHaveProperty('primaryInstallId')
    expect(persisted).not.toHaveProperty('pinnedInstallIds')
    expect(persisted['theme']).toBe('dark')
  })

  it('discards the legacy maxCachedFiles key and defaults maxCachedDownloads to 1', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ maxCachedFiles: 5, theme: 'dark' }, null, 2),
      'utf-8'
    )

    expect(settings.get('maxCachedDownloads')).toBe(1)
    expect(settings.get('maxCachedFiles' as string)).toBeUndefined()
    expect(settings.get('theme')).toBe('dark')

    const persisted = readPersistedSettings()
    expect(persisted).not.toHaveProperty('maxCachedFiles')
    expect(persisted['maxCachedDownloads']).toBe(1)
  })

  it('discards the retired skipTemplatePickerStep key from the starter workflow step', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ skipTemplatePickerStep: true, theme: 'dark' }, null, 2),
      'utf-8'
    )

    expect(settings.get('skipTemplatePickerStep')).toBeUndefined()
    expect(settings.get('theme')).toBe('dark')
    expect(readPersistedSettings()).not.toHaveProperty('skipTemplatePickerStep')
  })

  it('preserves a manual maxCachedDownloads edit', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ maxCachedDownloads: 9 }, null, 2), 'utf-8')

    expect(settings.get('maxCachedDownloads')).toBe(9)
    expect(readPersistedSettings()['maxCachedDownloads']).toBe(9)
  })

  it('treats null for unknown keys as passthrough values', () => {
    settings.set('customKey' as string, null)
    expect(settings.get('customKey' as string)).toBeNull()
    expect(readPersistedSettings()['customKey']).toBeNull()
  })

  it('defaults installDir to ~/ComfyUI-Installs and persists overrides', () => {
    const builtinDefault = path.join(homePath, 'ComfyUI-Installs')
    expect(settings.get('installDir')).toBe(builtinDefault)

    const custom = path.join(homePath, 'Custom', 'Installs')
    settings.set('installDir', custom)
    expect(settings.get('installDir')).toBe(custom)
    expect(readPersistedSettings()['installDir']).toBe(custom)

    settings.set('installDir', undefined)
    expect(settings.get('installDir')).toBe(builtinDefault)
    expect(readPersistedSettings()).not.toHaveProperty('installDir')
  })

  it.runIf(process.platform === 'win32')(
    'falls back installDir/cacheDir to defaults when their volume is gone',
    () => {
      const builtinDefault = path.join(homePath, 'ComfyUI-Installs')
      const deadInstall = 'Z:\\Comfy-Desktop\\ComfyUI-Installs'
      const deadCache = 'Z:\\Comfy-Desktop\\ComfyUI-Cache\\download-cache'
      settings.set('installDir', deadInstall)
      settings.set('cacheDir', deadCache)

      const realExistsSync = fs.existsSync.bind(fs)
      const spy = vi
        .spyOn(fs, 'existsSync')
        .mockImplementation((p: fs.PathLike) =>
          p.toString().toUpperCase().startsWith('Z:\\') ? false : realExistsSync(p)
        )
      try {
        expect(settings.get('installDir')).toBe(builtinDefault)
        expect(settings.get('cacheDir')).toBe(expectedCacheDir)
        const persisted = readPersistedSettings()
        expect(persisted['installDir']).toBe(builtinDefault)
        expect(persisted['cacheDir']).toBe(expectedCacheDir)
      } finally {
        spy.mockRestore()
      }
    }
  )

  it('keeps a custom installDir on a live volume even if it does not exist yet', () => {
    const custom = path.join(homePath, 'Not', 'Yet', 'Created', 'Installs')
    expect(fs.existsSync(custom)).toBe(false)
    settings.set('installDir', custom)
    expect(settings.get('installDir')).toBe(custom)
    expect(readPersistedSettings()['installDir']).toBe(custom)
  })

  it('autoLaunchOnStartup defaults to "none" when absent and persists explicit choices', () => {
    expect(settings.get('autoLaunchOnStartup')).toBe('none')

    settings.set('autoLaunchOnStartup', 'last')
    expect(settings.get('autoLaunchOnStartup')).toBe('last')
    expect(readPersistedSettings()['autoLaunchOnStartup']).toBe('last')

    settings.set('autoLaunchOnStartup', 'inst-12345')
    expect(settings.get('autoLaunchOnStartup')).toBe('inst-12345')
    expect(readPersistedSettings()['autoLaunchOnStartup']).toBe('inst-12345')

    settings.set('autoLaunchOnStartup', 'none')
    expect(settings.get('autoLaunchOnStartup')).toBe('none')
    expect(readPersistedSettings()).not.toHaveProperty('autoLaunchOnStartup')
  })

  it('persists the hardware acceleration opt-out', () => {
    expect(settings.get('hardwareAcceleration')).toBeUndefined()

    settings.set('hardwareAcceleration', false)
    expect(settings.get('hardwareAcceleration')).toBe(false)
    expect(readPersistedSettings()['hardwareAcceleration']).toBe(false)

    settings.set('hardwareAcceleration', true)
    expect(settings.get('hardwareAcceleration')).toBe(true)
    expect(readPersistedSettings()['hardwareAcceleration']).toBe(true)
  })

  it('treats empty and whitespace-only strings as unset for pypiMirror', () => {
    settings.set('pypiMirror', 'https://mirrors.aliyun.com/pypi/simple/')
    expect(settings.get('pypiMirror')).toBe('https://mirrors.aliyun.com/pypi/simple/')

    settings.set('pypiMirror', '')
    expect(settings.get('pypiMirror')).toBeUndefined()
    expect(readPersistedSettings()).not.toHaveProperty('pypiMirror')

    settings.set('pypiMirror', 'https://example.com/simple/')
    settings.set('pypiMirror', '   ')
    expect(settings.get('pypiMirror')).toBeUndefined()
    expect(readPersistedSettings()).not.toHaveProperty('pypiMirror')
  })
})

describe('settings path sanitization', () => {
  it('rewrites copied foreign-user defaults on Windows only', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    const customModelsDir = path.join(tmpRoot, 'custom-models')
    fs.mkdirSync(customModelsDir, { recursive: true })
    for (const sub of ['models', 'input', 'output']) {
      fs.mkdirSync(path.join(adminHomePath, 'ComfyUI-Shared', sub), { recursive: true })
    }
    const expectedModelsDirs = shouldRewriteCopiedDefaults
      ? [customModelsDir]
      : [path.join(adminHomePath, 'ComfyUI-Shared', 'models'), customModelsDir]
    const expectedInputDir = shouldRewriteCopiedDefaults
      ? path.join(homePath, 'ComfyUI-Shared', 'input')
      : path.join(adminHomePath, 'ComfyUI-Shared', 'input')
    const expectedOutputDir = shouldRewriteCopiedDefaults
      ? path.join(homePath, 'ComfyUI-Shared', 'output')
      : path.join(adminHomePath, 'ComfyUI-Shared', 'output')
    const expectedPersistedCacheDir = shouldRewriteCopiedDefaults
      ? expectedCacheDir
      : copiedAdminCacheDir
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          cacheDir: copiedAdminCacheDir,
          modelsDirs: [path.join(adminHomePath, 'ComfyUI-Shared', 'models'), customModelsDir],
          inputDir: path.join(adminHomePath, 'ComfyUI-Shared', 'input'),
          outputDir: path.join(adminHomePath, 'ComfyUI-Shared', 'output')
        },
        null,
        2
      ),
      'utf-8'
    )

    expect(settings.get('cacheDir')).toBe(expectedPersistedCacheDir)
    expect(settings.get('modelsDirs')).toEqual(expectedModelsDirs)
    expect(settings.get('inputDir')).toBe(expectedInputDir)
    expect(settings.get('outputDir')).toBe(expectedOutputDir)

    const persisted = readPersistedSettings()
    expect(persisted['cacheDir']).toBe(expectedPersistedCacheDir)
    expect(persisted['modelsDirs']).toEqual(expectedModelsDirs)
    expect(persisted['inputDir']).toBe(expectedInputDir)
    expect(persisted['outputDir']).toBe(expectedOutputDir)
  })
})

describe('settings.has (persisted-only check)', () => {
  it('returns false when settings.json does not exist yet', () => {
    expect(settings.has('theme')).toBe(false)
    expect(settings.has('inputDir')).toBe(false)
  })

  it('returns false for keys with defaults even after first load creates settings.json', () => {
    settings.set('theme', 'dark')
    expect(fs.existsSync(settingsPath)).toBe(true)
    expect(settings.has('theme')).toBe(true)
    expect(settings.has('inputDir')).toBe(false)
    expect(settings.has('cacheDir')).toBe(false)
  })

  it('returns true once the user explicitly sets the key', () => {
    settings.set('theme', 'dark')
    expect(settings.has('theme')).toBe(true)
  })

  it('returns false after the key is unset', () => {
    settings.set('theme', 'dark')
    expect(settings.has('theme')).toBe(true)
    settings.set('theme', undefined)
    expect(settings.has('theme')).toBe(false)
  })

  it('returns false for null persisted values', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ theme: null }), 'utf-8')
    expect(settings.has('theme')).toBe(false)
  })

  it('treats a stale sentinel value as unset (autoLaunchOnStartup: none)', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ autoLaunchOnStartup: 'none' }), 'utf-8')
    expect(settings.has('autoLaunchOnStartup')).toBe(false)
  })

  it('treats a whitespace-only pypiMirror as unset', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ pypiMirror: '   ' }), 'utf-8')
    expect(settings.has('pypiMirror')).toBe(false)
  })
})

describe('modelsDirs user ordering', () => {
  it('preserves user-chosen primary models path across restarts', () => {
    const userPrimary = path.join(tmpRoot, 'D-drive-models')
    const systemDefault = path.join(homePath, 'ComfyUI-Shared', 'models')
    fs.mkdirSync(userPrimary, { recursive: true })
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ modelsDirs: [userPrimary, systemDefault] }, null, 2),
      'utf-8'
    )

    expect(settings.get('modelsDirs')).toEqual([userPrimary, systemDefault])
    expect((settings.get('modelsDirs') as string[])[0]).toBe(userPrimary)
  })

  it('does not recreate ~/ComfyUI-Shared when user has custom existing paths (#699)', () => {
    const sharedRoot = path.join(homePath, 'ComfyUI-Shared')
    fs.rmSync(sharedRoot, { recursive: true, force: true })

    const userModels = path.join(tmpRoot, 'only-my-models')
    const userInput = path.join(tmpRoot, 'only-my-input')
    const userOutput = path.join(tmpRoot, 'only-my-output')
    for (const d of [userModels, userInput, userOutput]) fs.mkdirSync(d, { recursive: true })
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify(
        { modelsDirs: [userModels], inputDir: userInput, outputDir: userOutput },
        null,
        2
      ),
      'utf-8'
    )

    expect(settings.get('modelsDirs')).toEqual([userModels])
    expect(settings.get('inputDir')).toBe(userInput)
    expect(settings.get('outputDir')).toBe(userOutput)

    expect(fs.existsSync(sharedRoot)).toBe(false)
  })

  it('restores shared default as primary when all model dirs are missing (#699)', () => {
    const sharedRoot = path.join(homePath, 'ComfyUI-Shared')
    fs.rmSync(sharedRoot, { recursive: true, force: true })
    const systemDefault = path.join(homePath, 'ComfyUI-Shared', 'models')
    const missing = path.join(tmpRoot, 'gone-models')

    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ modelsDirs: [missing] }, null, 2), 'utf-8')

    const dirs = settings.get('modelsDirs') as string[]
    expect(dirs[0]).toBe(systemDefault)
    expect(dirs.length).toBe(2)
    expect(fs.existsSync(systemDefault)).toBe(true)
  })

  it('falls back to the default input/output dir when the designated one is missing (#699)', () => {
    const sharedRoot = path.join(homePath, 'ComfyUI-Shared')
    const defaultInput = path.join(sharedRoot, 'input')
    const defaultOutput = path.join(sharedRoot, 'output')
    const missingInput = path.join(tmpRoot, 'gone-input')
    const missingOutput = path.join(tmpRoot, 'gone-output')

    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ inputDir: missingInput, outputDir: missingOutput }, null, 2),
      'utf-8'
    )

    expect(settings.get('inputDir')).toBe(defaultInput)
    expect(settings.get('outputDir')).toBe(defaultOutput)
    expect(fs.existsSync(defaultInput)).toBe(true)
    expect(fs.existsSync(defaultOutput)).toBe(true)
  })

  it('preserves an existing custom input/output dir', () => {
    const customInput = path.join(tmpRoot, 'my-input')
    const customOutput = path.join(tmpRoot, 'my-output')
    fs.mkdirSync(customInput, { recursive: true })
    fs.mkdirSync(customOutput, { recursive: true })
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ inputDir: customInput, outputDir: customOutput }, null, 2),
      'utf-8'
    )

    expect(settings.get('inputDir')).toBe(customInput)
    expect(settings.get('outputDir')).toBe(customOutput)
  })

  it('injects system default when modelsDirs is empty', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ modelsDirs: [] }, null, 2), 'utf-8')

    const dirs = settings.get('modelsDirs') as string[]
    expect(dirs.length).toBe(1)
    expect(path.resolve(dirs[0]!)).toBe(path.join(homePath, 'ComfyUI-Shared', 'models'))
  })
})

describe('getTrackedSettingsTelemetryProperties (telemetry policy)', () => {
  const realPlatform = process.platform

  function withPlatform<T>(platform: NodeJS.Platform, fn: () => T): T {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
    try {
      return fn()
    } finally {
      Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
    }
  }

  it('autoInstallUpdates: effective value plus an explicit-set companion', () => {
    expect(settings.getTrackedSettingsTelemetryProperties(['autoInstallUpdates'])).toEqual({
      auto_install_updates: true,
      auto_install_updates_explicit: false
    })
    settings.set('autoInstallUpdates', false)
    expect(settings.getTrackedSettingsTelemetryProperties(['autoInstallUpdates'])).toEqual({
      auto_install_updates: false,
      auto_install_updates_explicit: true
    })
    settings.set('autoInstallUpdates', true)
    expect(settings.getTrackedSettingsTelemetryProperties(['autoInstallUpdates'])).toEqual({
      auto_install_updates: true,
      auto_install_updates_explicit: true
    })
  })

  it('language: emits only the selected value (null when following the OS default)', () => {
    expect(settings.getTrackedSettingsTelemetryProperties(['language'])).toEqual({
      setting_language_selected: null
    })
    settings.set('language', 'zh')
    expect(settings.getTrackedSettingsTelemetryProperties(['language'])).toEqual({
      setting_language_selected: 'zh'
    })
  })

  it('omits the legacy autoUpdate setting entirely', () => {
    settings.set('autoUpdate', false)
    expect(settings.getTrackedSettingsTelemetryProperties()).not.toHaveProperty(
      'setting_auto_update'
    )
  })

  it('scalar value settings emit their typed value, never a hand-edited string', () => {
    settings.set('maxCachedDownloads', 5)
    expect(
      settings.getTrackedSettingsTelemetryProperties(['onAppClose', 'maxCachedDownloads'])
    ).toEqual({
      setting_on_app_close: 'quit',
      setting_max_cached_downloads: 5
    })
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ onAppClose: '/Users/me/secret', maxCachedDownloads: 'lots' }),
      'utf-8'
    )
    expect(
      settings.getTrackedSettingsTelemetryProperties(['onAppClose', 'maxCachedDownloads'])
    ).toEqual({
      setting_on_app_close: null,
      setting_max_cached_downloads: null
    })
  })

  it('startPage reports the page by name, unset as home, and null for a hand-edited value', () => {
    expect(settings.getTrackedSettingsTelemetryProperties(['startPage'])).toEqual({
      setting_start_page: 'home'
    })
    settings.set('startPage', 'chooser')
    expect(settings.getTrackedSettingsTelemetryProperties(['startPage'])).toEqual({
      setting_start_page: 'builds'
    })
    settings.set('startPage', 'assets')
    expect(settings.getTrackedSettingsTelemetryProperties(['startPage'])).toEqual({
      setting_start_page: 'assets'
    })
    settings.set('startPage', 'workflows')
    expect(settings.getTrackedSettingsTelemetryProperties(['startPage'])).toEqual({
      setting_start_page: 'workflows'
    })
    fs.writeFileSync(settingsPath, JSON.stringify({ startPage: '/Users/me/secret' }), 'utf-8')
    expect(settings.getTrackedSettingsTelemetryProperties(['startPage'])).toEqual({
      setting_start_page: null
    })
  })

  it('omits the dark-only theme setting entirely', () => {
    settings.set('theme', 'light')
    const props = settings.getTrackedSettingsTelemetryProperties()
    expect(props).not.toHaveProperty('setting_theme')
    expect(props).not.toHaveProperty('setting_theme_selected')
  })

  it('default-off useChineseMirrors: unset reports false, explicit true reports true', () => {
    expect(settings.getTrackedSettingsTelemetryProperties(['useChineseMirrors'])).toEqual({
      setting_use_chinese_mirrors: false
    })
    settings.set('useChineseMirrors', true)
    expect(settings.getTrackedSettingsTelemetryProperties(['useChineseMirrors'])).toEqual({
      setting_use_chinese_mirrors: true
    })
  })

  it('hardwareAcceleration: unset reports enabled and explicit false reports disabled', () => {
    expect(settings.getTrackedSettingsTelemetryProperties(['hardwareAcceleration'])).toEqual({
      setting_hardware_acceleration: true
    })
    settings.set('hardwareAcceleration', false)
    expect(settings.getTrackedSettingsTelemetryProperties(['hardwareAcceleration'])).toEqual({
      setting_hardware_acceleration: false
    })
  })

  it('agentEnabled: unset reports on and explicit false reports off', () => {
    expect(settings.getTrackedSettingsTelemetryProperties(['agentEnabled'])).toEqual({
      setting_agent_enabled: true
    })
    settings.set('agentEnabled', false)
    expect(settings.getTrackedSettingsTelemetryProperties(['agentEnabled'])).toEqual({
      setting_agent_enabled: false
    })
  })

  it('Windows-only installUpdatesOnStartup: default-on true on win32, false when opted out', () => {
    withPlatform('win32', () => {
      expect(settings.getTrackedSettingsTelemetryProperties(['installUpdatesOnStartup'])).toEqual({
        install_updates_on_startup: true
      })
    })
    settings.set('installUpdatesOnStartup', false)
    withPlatform('win32', () => {
      expect(settings.getTrackedSettingsTelemetryProperties(['installUpdatesOnStartup'])).toEqual({
        install_updates_on_startup: false
      })
    })
  })

  it('Windows-only gates report null off-Windows (not applicable, not opted out)', () => {
    withPlatform('darwin', () => {
      expect(
        settings.getTrackedSettingsTelemetryProperties([
          'installUpdatesOnStartup',
          'showInstallerUI'
        ])
      ).toEqual({
        install_updates_on_startup: null,
        setting_show_installer_ui: null
      })
    })
  })

  it('path settings emit presence booleans, never the raw path', () => {
    const before = settings.getTrackedSettingsTelemetryProperties([
      'installDir',
      'modelsDirs',
      'cacheDir'
    ])
    expect(before).toEqual({
      setting_install_dir: false,
      setting_models_dirs: false,
      setting_cache_dir: false
    })
    settings.set('installDir', path.join(homePath, 'Custom', 'Installs'))
    const after = settings.getTrackedSettingsTelemetryProperties(['installDir'])
    expect(after.setting_install_dir).toBe(true)
    expect(Object.values(after).every((v) => typeof v !== 'string')).toBe(true)
  })

  it('autoLaunchOnStartup emits presence (bool-ified), never the install id', () => {
    expect(settings.getTrackedSettingsTelemetryProperties(['autoLaunchOnStartup'])).toEqual({
      setting_auto_launch_on_startup: false
    })
    settings.set('autoLaunchOnStartup', 'some-install-id')
    expect(settings.getTrackedSettingsTelemetryProperties(['autoLaunchOnStartup'])).toEqual({
      setting_auto_launch_on_startup: true
    })
  })

  it('omits internal bookkeeping and consent keys', () => {
    settings.set('firstUseCompleted', true)
    settings.set('telemetryEnabled', true)
    settings.set('chineseMirrorsPrompted', true)
    settings.set('keepComfyRunningWhenWindowCloses', false)
    const props = settings.getTrackedSettingsTelemetryProperties()
    expect(props).not.toHaveProperty('setting_first_use_completed')
    expect(props).not.toHaveProperty('setting_telemetry_enabled')
    expect(props).not.toHaveProperty('setting_chinese_mirrors_prompted')
    expect(props).not.toHaveProperty('setting_keep_comfy_running_when_window_closes')
  })

  it('full snapshot includes both #1220 exact names and never emits arrays/objects', () => {
    const props = withPlatform('win32', () => settings.getTrackedSettingsTelemetryProperties())
    expect(props).toHaveProperty('auto_install_updates')
    expect(props).toHaveProperty('install_updates_on_startup')
    for (const value of Object.values(props)) {
      expect(['boolean', 'number', 'string']).toContain(value === null ? 'boolean' : typeof value)
    }
  })
})

describe('startPage', () => {
  beforeEach(() => {
    catalogWorkflows.enabled = true
  })

  it('opens on Home when the setting is unset', () => {
    expect(settings.startPage()).toBe('home')
  })

  it('opens on the page that was picked', () => {
    settings.set('startPage', 'chooser')
    expect(settings.startPage()).toBe('chooser')
    settings.set('startPage', 'apps')
    expect(settings.startPage()).toBe('apps')
  })

  it('opens on Home when settings.json holds a page that does not exist', () => {
    settings.set('startPage', 'apps')
    fs.writeFileSync(settingsPath, JSON.stringify({ startPage: 'library' }), 'utf-8')
    expect(settings.startPage()).toBe('home')
  })

  it('opens on Workflows when it was picked', () => {
    settings.set('startPage', 'workflows')
    expect(settings.startPage()).toBe('workflows')
  })

  it('opens on Home while catalog workflows are turned off, and keeps Workflows saved', () => {
    catalogWorkflows.enabled = false
    settings.set('startPage', 'workflows')
    expect(settings.startPage()).toBe('home')
    expect(settings.get('startPage')).toBe('workflows')
  })

  it('stores nothing when Home is picked again', () => {
    settings.set('startPage', 'chooser')
    settings.set('startPage', 'home')
    expect(settings.has('startPage')).toBe(false)
    expect(settings.startPage()).toBe('home')
  })
})

describe('locked settings.json served from .bak (issue #1367)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('serves the stale .bak for reads but refuses to persist over the locked primary', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ pypiMirror: 'https://newer.example' }))
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify({ pypiMirror: 'https://stale.example' }))

    const realRead = fs.readFileSync.bind(fs) as typeof fs.readFileSync
    vi.spyOn(fs, 'readFileSync').mockImplementation(((
      p: fs.PathOrFileDescriptor,
      opts?: unknown
    ) => {
      if (p === settingsPath) {
        const err = new Error('fake EPERM') as NodeJS.ErrnoException
        err.code = 'EPERM'
        throw err
      }
      return realRead(p, opts as BufferEncoding)
    }) as typeof fs.readFileSync)

    expect(settings.get('pypiMirror')).toBe('https://stale.example')
    settings.set('confirmBeforeClosingWindow', true)

    vi.restoreAllMocks()
    expect(readPersistedSettings()).toEqual({ pypiMirror: 'https://newer.example' })
  })
})

describe('peekAgentEnabled', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is on until the user turns it off', () => {
    expect(settings.peekAgentEnabled()).toBe(true)
    settings.set('agentEnabled', false)
    expect(settings.peekAgentEnabled()).toBe(false)
  })

  it('answers off only when settings say off, even with settings.json unreadable', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({}))
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify({ agentEnabled: false }))
    failReads(settingsPath)
    expect(settings.peekAgentEnabled(), 'the backup says off').toBe(false)

    vi.restoreAllMocks()
    failReads(settingsPath, settingsPath + '.bak')
    expect(settings.peekAgentEnabled(), 'nothing readable says off').toBe(true)
  })
})

describe('peekBetaFeaturesEnabled', () => {
  it.each([
    ['a telemetry opt-in', { telemetryEnabled: true }, true],
    ['a telemetry opt-out', { telemetryEnabled: false }, false],
    ['no telemetry choice', {}, false]
  ])('answers as resolve would from %s, without writing the seed', (_label, stored, expected) => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify(stored))

    expect(settings.peekBetaFeaturesEnabled()).toBe(expected)
    expect(readPersistedSettings()).toEqual(stored)
    expect(settings.resolveBetaFeaturesEnabled()).toBe(expected)
  })

  it.each([true, false])('returns a stored %s', (choice) => {
    settings.set('betaFeaturesEnabled', choice)
    settings.set('telemetryEnabled', !choice)
    expect(settings.peekBetaFeaturesEnabled()).toBe(choice)
  })

  it.each([true, false])(
    'reads a stored %s from settings.json.bak without restoring a missing settings.json',
    (choice) => {
      fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
      fs.rmSync(settingsPath, { force: true })
      fs.writeFileSync(settingsPath + '.bak', JSON.stringify({ betaFeaturesEnabled: choice }))

      expect(settings.peekBetaFeaturesEnabled()).toBe(choice)
      expect(fs.existsSync(settingsPath)).toBe(false)
    }
  )

  it('leaves a file that load-time normalization would rewrite untouched', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    const raw = JSON.stringify({ telemetryEnabled: true, maxCachedFiles: 3, onAppClose: 'tray' })
    fs.writeFileSync(settingsPath, raw)

    expect(settings.peekBetaFeaturesEnabled()).toBe(true)
    expect(fs.readFileSync(settingsPath, 'utf-8')).toBe(raw)
  })
})

describe('resolveBetaFeaturesEnabled', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['an opt-out', { betaFeaturesEnabled: false, telemetryEnabled: true }],
    ['an opt-in', { betaFeaturesEnabled: true }],
    ['an opt-in and a telemetry opt-in', { betaFeaturesEnabled: true, telemetryEnabled: true }]
  ])('keeps beta off with %s in the backup when the primary is unreadable', (_label, backup) => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    const primary = JSON.stringify({ betaFeaturesEnabled: true, telemetryEnabled: true })
    fs.writeFileSync(settingsPath, primary)
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify(backup))
    failReads(settingsPath)

    expect(settings.telemetryConsent(), 'consent is withheld').toBeUndefined()
    expect(settings.resolveBetaFeaturesEnabled(), 'resolve').toBe(false)
    expect(settings.peekBetaFeaturesEnabled(), 'peek').toBe(false)

    vi.restoreAllMocks()
    expect(fs.readFileSync(settingsPath, 'utf-8')).toBe(primary)
  })

  it('does not enroll from a stale telemetry backup when the primary is unreadable', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ telemetryEnabled: false }))
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify({ telemetryEnabled: true }))

    failReads(settingsPath)

    expect(settings.resolveBetaFeaturesEnabled()).toBe(false)

    vi.restoreAllMocks()
    expect(readPersistedSettings()).toEqual({ telemetryEnabled: false })
  })

  it('does not infer a telemetry or beta opt-in from the backup when the primary is malformed', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, '{ not json')
    fs.writeFileSync(
      settingsPath + '.bak',
      JSON.stringify({ telemetryEnabled: true, betaFeaturesEnabled: true })
    )

    expect(settings.telemetryConsent(), 'consent is withheld').toBeUndefined()
    expect(settings.peekBetaFeaturesEnabled(), 'peek').toBe(false)
    expect(settings.resolveBetaFeaturesEnabled(), 'resolve').toBe(false)
    expect(fs.readFileSync(settingsPath, 'utf-8')).toBe('{ not json')
  })

  it('returns a stored true without consulting telemetry consent', () => {
    settings.set('betaFeaturesEnabled', true)
    settings.set('telemetryEnabled', false)

    expect(settings.resolveBetaFeaturesEnabled()).toBe(true)
    expect(readPersistedSettings()['betaFeaturesEnabled']).toBe(true)
  })

  it('returns a stored false without consulting telemetry consent', () => {
    settings.set('betaFeaturesEnabled', false)
    settings.set('telemetryEnabled', true)

    expect(settings.resolveBetaFeaturesEnabled()).toBe(false)
    expect(readPersistedSettings()['betaFeaturesEnabled']).toBe(false)
  })

  it('seeds true from an existing telemetry opt-in and persists the seed', () => {
    settings.set('telemetryEnabled', true)
    expect(settings.get('betaFeaturesEnabled')).toBeUndefined()

    expect(settings.resolveBetaFeaturesEnabled()).toBe(true)
    expect(readPersistedSettings()['betaFeaturesEnabled']).toBe(true)
  })

  it('seeds false from an explicit telemetry opt-out and persists the seed', () => {
    settings.set('telemetryEnabled', false)

    expect(settings.resolveBetaFeaturesEnabled()).toBe(false)
    expect(readPersistedSettings()['betaFeaturesEnabled']).toBe(false)
  })

  it('seeds false when telemetryEnabled was never recorded', () => {
    expect(settings.get('telemetryEnabled')).toBeUndefined()

    expect(settings.resolveBetaFeaturesEnabled()).toBe(false)
    expect(readPersistedSettings()['betaFeaturesEnabled']).toBe(false)
  })

  it('ignores a telemetry flip after seeding', () => {
    settings.set('telemetryEnabled', true)
    expect(settings.resolveBetaFeaturesEnabled()).toBe(true)

    settings.set('telemetryEnabled', false)

    expect(settings.resolveBetaFeaturesEnabled()).toBe(true)
    expect(readPersistedSettings()['betaFeaturesEnabled']).toBe(true)
  })

  it('does not re-seed a stored false when telemetry is later granted', () => {
    settings.set('telemetryEnabled', false)
    expect(settings.resolveBetaFeaturesEnabled()).toBe(false)

    settings.set('telemetryEnabled', true)

    expect(settings.resolveBetaFeaturesEnabled()).toBe(false)
    expect(readPersistedSettings()['betaFeaturesEnabled']).toBe(false)
  })
})

describe('settings.json and its .bak both unreadable', () => {
  const locked = new Set<string>()
  const customModels = path.join(tmpRoot, 'unreadable-custom-models')

  function writeSettings(values: Record<string, unknown>): void {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify(values))
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify(values))
  }

  beforeEach(() => {
    locked.clear()
    vi.restoreAllMocks()
    fs.mkdirSync(customModels, { recursive: true })
    const realRead = fs.readFileSync.bind(fs) as typeof fs.readFileSync
    vi.spyOn(fs, 'readFileSync').mockImplementation(((
      p: fs.PathOrFileDescriptor,
      opts?: unknown
    ) => {
      if (typeof p === 'string' && locked.has(p)) {
        const err = new Error('fake EBUSY') as NodeJS.ErrnoException
        err.code = 'EBUSY'
        throw err
      }
      return realRead(p, opts as BufferEncoding)
    }) as typeof fs.readFileSync)
    vi.spyOn(fs.promises, 'readFile').mockImplementation(((p: fs.PathLike, opts?: unknown) => {
      try {
        return Promise.resolve(fs.readFileSync(p, opts as BufferEncoding))
      } catch (err) {
        return Promise.reject(err)
      }
    }) as typeof fs.promises.readFile)
    vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('readSettled returns null within ~8 s while both files stay unreadable', async () => {
    writeSettings({ modelsDirs: [customModels] })
    locked.add(settingsPath).add(settingsPath + '.bak')

    let settled: Record<string, unknown> | null | undefined
    void settings.readSettled().then((value) => (settled = value))
    await vi.advanceTimersByTimeAsync(7000)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1000)

    expect(settled).toBeNull()
    expect(Atomics.wait).not.toHaveBeenCalled()
  })

  it('readSettled returns the real settings once the lock lifts mid-wait', async () => {
    writeSettings({ modelsDirs: [customModels] })
    locked.add(settingsPath).add(settingsPath + '.bak')

    const result = settings.readSettled()
    await vi.advanceTimersByTimeAsync(1000)
    locked.clear()
    await vi.runAllTimersAsync()

    expect((await result)?.['modelsDirs']).toEqual([customModels])
  })

  it('readSettled serves a readable .bak at once, without waiting', async () => {
    writeSettings({ modelsDirs: [customModels] })
    locked.add(settingsPath)

    let settled: Record<string, unknown> | null | undefined
    void settings.readSettled().then((value) => (settled = value))
    await vi.advanceTimersByTimeAsync(400)

    expect(settled?.['modelsDirs']).toEqual([customModels])
    expect(Atomics.wait).not.toHaveBeenCalled()
  })

  it('readSettled gives up as soon as the launch is cancelled', async () => {
    writeSettings({ modelsDirs: [customModels] })
    locked.add(settingsPath).add(settingsPath + '.bak')
    const abort = new AbortController()

    let settled: Record<string, unknown> | null | undefined
    void settings.readSettled(abort.signal).then((value) => (settled = value))
    await vi.advanceTimersByTimeAsync(1000)
    abort.abort()
    await vi.advanceTimersByTimeAsync(0)

    expect(settled).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('readSettled never saves over a write made while it was reading', async () => {
    writeSettings({ maxCachedFiles: 5, modelsDirs: [customModels] })
    const captured = fs.readFileSync(settingsPath, 'utf-8')
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    vi.mocked(fs.promises.readFile).mockImplementationOnce((async () => {
      await gate
      return captured
    }) as unknown as typeof fs.promises.readFile)

    const result = settings.readSettled()
    settings.set('lastSaveDialogDir', customModels)
    release()

    expect((await result)?.['modelsDirs']).toEqual([customModels])
    expect(readPersistedSettings()['lastSaveDialogDir']).toBe(customModels)
  })

  it('readSettled never restores .bak over a write made while it was reading', async () => {
    writeSettings({ modelsDirs: [customModels] })
    fs.rmSync(settingsPath)
    const bakPath = settingsPath + '.bak'
    const captured = fs.readFileSync(bakPath, 'utf-8')
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const syncBacked = vi.mocked(fs.promises.readFile).getMockImplementation()!
    vi.mocked(fs.promises.readFile).mockImplementation(((p: fs.PathLike, opts?: unknown) =>
      p === bakPath
        ? gate.then(() => captured)
        : syncBacked(p, opts as BufferEncoding)) as typeof fs.promises.readFile)

    const result = settings.readSettled()
    await vi.advanceTimersByTimeAsync(0)
    settings.set('lastSaveDialogDir', customModels)
    release()

    expect((await result)?.['modelsDirs']).toEqual([customModels])
    expect(readPersistedSettings()['lastSaveDialogDir']).toBe(customModels)
  })

  it('readSettled serves defaults at once when settings.json does not exist', async () => {
    fs.rmSync(settingsPath, { force: true })
    fs.rmSync(settingsPath + '.bak', { force: true })

    let settled: Record<string, unknown> | null | undefined
    void settings.readSettled().then((value) => (settled = value))
    await vi.advanceTimersByTimeAsync(0)

    expect(settled).toEqual(expect.objectContaining({ modelsDirs: expect.any(Array) }))
  })

  it('still runs first use when settings.json does not exist', () => {
    fs.rmSync(settingsPath, { force: true })
    fs.rmSync(settingsPath + '.bak', { force: true })

    expect(settings.get('firstUseCompleted')).not.toBe(true)
  })

  it('reports first use as completed instead of reopening onboarding', () => {
    writeSettings({ firstUseCompleted: false })
    locked.add(settingsPath).add(settingsPath + '.bak')

    expect(settings.get('firstUseCompleted')).toBe(true)
  })

  it('still reports an unfinished first use from a readable .bak', () => {
    writeSettings({ firstUseCompleted: false })
    fs.writeFileSync(settingsPath, JSON.stringify({ firstUseCompleted: true }))
    locked.add(settingsPath)

    expect(settings.get('firstUseCompleted')).toBe(false)
  })
})

describe('telemetryConsent', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['an opt-in', { telemetryEnabled: true }, true],
    ['an opt-out', { telemetryEnabled: false }, false],
    ['no choice', {}, undefined]
  ])('returns %s from a readable settings.json', (_label, stored, expected) => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify(stored))

    expect(settings.telemetryConsent()).toBe(expected)
  })

  it('does not take consent from a backup when settings.json is unreadable', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ telemetryEnabled: false }))
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify({ telemetryEnabled: true }))
    failReads(settingsPath)

    expect(settings.get('telemetryEnabled'), 'get serves the stale backup').toBe(true)
    expect(settings.telemetryConsent()).toBeUndefined()
  })

  it('has no consent when neither file is readable', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ telemetryEnabled: true }))
    failReads(settingsPath, settingsPath + '.bak')

    expect(settings.telemetryConsent()).toBeUndefined()
  })

  it('keeps a decline from the backup when settings.json is unreadable', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ telemetryEnabled: true }))
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify({ telemetryEnabled: false }))
    failReads(settingsPath)

    expect(settings.telemetryConsent()).toBe(false)
  })

  it('keeps consent restored from a backup when settings.json is missing', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath + '.bak', JSON.stringify({ telemetryEnabled: true }))

    expect(settings.telemetryConsent()).toBe(true)
  })

  it('ignores a non-boolean stored value', () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify({ telemetryEnabled: 'true' }))

    expect(settings.telemetryConsent()).toBeUndefined()
  })
})

describe('malformed settings.json with a valid .bak (issue #2601)', () => {
  const validBackup = {
    language: 'fr',
    firstUseCompleted: true,
    telemetryEnabled: false,
    autoLaunchOnStartup: 'last'
  }

  function writeFiles(primary: string, backup: string): void {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    fs.writeFileSync(settingsPath, primary)
    fs.writeFileSync(settingsPath + '.bak', backup)
  }

  it('recovers preferences from the backup and keeps the backup valid when one setting changes', () => {
    const backupBytes = JSON.stringify(validBackup)
    writeFiles('{broken-json', backupBytes)

    expect(settings.get('language')).toBe('fr')
    settings.set('theme', 'dark')

    expect(readPersistedSettings()).toMatchObject({ ...validBackup, theme: 'dark' })
    expect(fs.readFileSync(settingsPath + '.bak', 'utf-8')).toBe(backupBytes)
    expect(settings.telemetryConsent()).toBe(false)
  })

  it('does not persist an opt-in from the backup when a setter writes over the malformed primary', () => {
    writeFiles(
      '{broken-json',
      JSON.stringify({ telemetryEnabled: true, betaFeaturesEnabled: true })
    )

    settings.set('theme', 'dark')

    const persisted = readPersistedSettings()
    expect(persisted['telemetryEnabled']).not.toBe(true)
    expect(persisted['betaFeaturesEnabled']).not.toBe(true)
    expect(settings.telemetryConsent()).toBeUndefined()
    expect(settings.resolveBetaFeaturesEnabled()).toBe(false)
  })

  it('does not erase either file when primary and backup are both malformed', () => {
    writeFiles('{broken-json', '{also-broken')

    settings.set('theme', 'dark')

    expect(fs.readFileSync(settingsPath, 'utf-8')).toBe('{broken-json')
    expect(fs.readFileSync(settingsPath + '.bak', 'utf-8')).toBe('{also-broken')
  })

  it('still rotates a valid primary into the backup on a normal write', () => {
    writeFiles(JSON.stringify({ language: 'de' }), JSON.stringify(validBackup))

    settings.set('theme', 'dark')

    expect(JSON.parse(fs.readFileSync(settingsPath + '.bak', 'utf-8'))).toEqual({ language: 'de' })
    expect(readPersistedSettings()).toMatchObject({ language: 'de', theme: 'dark' })
  })
})
