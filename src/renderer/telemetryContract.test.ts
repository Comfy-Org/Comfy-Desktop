import {
  EVENTS,
  isPlatformEvent,
  shellUiEventName
} from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'

const SHELL_UI = '@comfyorg/shell-ui'

const repoRoot = path.resolve(__dirname, '../..')
const desktopPackage = JSON.parse(readRepoFile('package.json'))
const dependsOnShellUi =
  SHELL_UI in { ...desktopPackage.dependencies, ...desktopPackage.devDependencies }
const shellUiDir = path.join(repoRoot, 'node_modules', SHELL_UI)
const shellUiRendererDir = path.join(shellUiDir, 'renderer', 'src')
const desktopRendererDir = path.resolve(__dirname, 'src')
const rendererRoots = [
  desktopRendererDir,
  ...(dependsOnShellUi ? [shellUiRendererDir] : [])
].filter((dir) => fs.existsSync(dir))

function isRendererSource(file: string): boolean {
  return /\.(ts|vue)$/.test(file) && !/\.(test|d)\.ts$/.test(file)
}

function withoutStorageKeys(source: string): string {
  const storageKeys = matches(source, /\buseLocalStorage(?:<[^(\n]*>)?\(\s*(\w+)\s*,/g)
  return source
    .replace(/\buseLocalStorage(?:<[^(\n]*>)?\(\s*(['"`]).*?\1/g, '')
    .replace(/\bconst\s+(\w+)\s*=\s*(['"`]).*?\2/g, (declaration, name) =>
      storageKeys.includes(name) || name.endsWith('_KEY') || name === 'APP_PAGE_EVENT_PREFIX'
        ? ''
        : declaration
    )
}

function rendererSource(): string {
  return rendererRoots
    .flatMap((root) =>
      fs
        .readdirSync(root, { recursive: true, encoding: 'utf-8' })
        .filter(isRendererSource)
        .map((file) => withoutStorageKeys(fs.readFileSync(path.join(root, file), 'utf-8')))
    )
    .join('\n')
}

function readRepoFile(file: string): string {
  return fs.readFileSync(path.join(repoRoot, file), 'utf-8')
}

function matches(source: string, pattern: RegExp): string[] {
  return [...new Set([...source.matchAll(pattern)].map((match) => match[1]))].sort()
}

function rendererEventNames(source: string): Set<string> {
  const eventLiterals = source.matchAll(/(['"`])(comfy\.(?:platform|desktop)\.[^'"`\r\n]*)\1/g)
  return new Set(Array.from(eventLiterals, (match) => shellUiEventName(match[2])))
}

const source = rendererSource()
const preloadApi = readRepoFile('src/preload/api.ts')

describe('renderer telemetry contract', () => {
  it('reads the shell-ui renderer whenever Desktop depends on shell-ui', () => {
    expect(rendererRoots.includes(shellUiRendererDir)).toBe(dependsOnShellUi)
  })

  it('keeps malformed names visible to the registry check', () => {
    const input = "emitTelemetryAction('comfy.desktop.sidebar.typo-name', {})"
    expect([...rendererEventNames(input)]).toEqual(['comfy.platform.sidebar.typo-name'])
  })

  it('keeps every PostHog event name the renderer sends', async () => {
    const names = rendererEventNames(source)
    const references = new Set(matches(source, /\bEVENTS\.([A-Z0-9_]+\.[A-Z0-9_]+)\b/g))
    for (const [domain, actions] of Object.entries(EVENTS)) {
      for (const [key, name] of Object.entries(actions)) {
        if (references.has(`${domain}.${key}`)) names.add(name)
      }
    }
    const eventNames = [...names].sort()
    expect(eventNames.filter((name) => !isPlatformEvent(name))).toEqual([])

    await expect(`${JSON.stringify(eventNames, null, 2)}\n`).toMatchFileSnapshot(
      './telemetryEvents.snapshot.json'
    )
  })

  it('finds every telemetry bridge method the renderer calls in the preload API', () => {
    const bridgeMethods = matches(source, /window\.api\.(\w*Telemetry\w*)/g)

    expect(bridgeMethods).toEqual(
      expect.arrayContaining(['captureTelemetry', 'registerTelemetryProperties'])
    )
    expect(bridgeMethods.filter((method) => !preloadApi.includes(`${method}: (`))).toEqual([])
  })

  it('handles every telemetry channel the preload API sends in the main process', () => {
    const handlers = readRepoFile('src/main/lib/ipc/registerTelemetryHandlers.ts')
    const sentChannels = matches(preloadApi, /ipcRenderer\.(?:send|invoke)\('(telemetry:\w+)'/g)

    expect(sentChannels).toContain('telemetry:capture')
    expect(
      sentChannels.filter(
        (channel) =>
          !handlers.includes(`ipcMain.on('${channel}'`) &&
          !handlers.includes(`ipcMain.handle('${channel}'`) &&
          !handlers.includes(`onBridge('${channel}'`) &&
          !handlers.includes(`handleBridge('${channel}'`)
      )
    ).toEqual([])
  })

  it('sends every telemetry channel the preload API listens to from the main process', () => {
    const senders = [
      readRepoFile('src/main/lib/telemetry.ts'),
      readRepoFile('src/main/lib/ipc/registerSettingsHandlers.ts')
    ].join('\n')
    const heardChannels = matches(preloadApi, /ipcRenderer\.on\('(telemetry-[\w-]+|dd-error)'/g)

    expect(heardChannels).toEqual([
      'dd-error',
      'telemetry-action-from-main',
      'telemetry-setting-changed'
    ])
    expect(heardChannels.filter((channel) => !senders.includes(`'${channel}'`))).toEqual([])
  })

  it.runIf(dependsOnShellUi)(
    'builds shell-ui against the host contract it was published for',
    () => {
      const shellUi = JSON.parse(fs.readFileSync(path.join(shellUiDir, 'package.json'), 'utf-8'))
      const hostContract = JSON.parse(readRepoFile('packages/host-contract/package.json'))

      expect(shellUi.peerDependencies['@comfyorg/desktop-host-contract']).toBe(hostContract.version)
    }
  )
})
