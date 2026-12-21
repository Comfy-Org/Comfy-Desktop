import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { InstallationRecord } from './installations'
import { INSTALL_MARKER_FILE } from './lib/installMarker'

let tmpRoot = ''
let userDataPath = ''

async function loadInstallations() {
  return await import('./installations')
}

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'comfyui-desktop-2-installations-'))
  userDataPath = path.join(tmpRoot, 'user-data')
  fs.mkdirSync(userDataPath, { recursive: true })

  vi.resetModules()
  vi.restoreAllMocks()
  vi.doMock('electron', () => ({
    app: {
      getPath: () => userDataPath
    }
  }))
  vi.stubGlobal('process', {
    ...process,
    platform: 'win32'
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

const localCategoryFor = (sourceId: string): string | undefined => {
  if (sourceId === 'standalone' || sourceId === 'portable') return 'local'
  if (sourceId === 'cloud') return 'cloud'
  if (sourceId === 'desktop') return 'desktop'
  return undefined
}
const resolveCategory = (inst: InstallationRecord) => localCategoryFor(inst.sourceId)

describe('installations.wasAddedThisRun', () => {
  it('tells a build added since Desktop started from one saved by an earlier run', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'ComfyUI',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installing'
    })
    expect(installations.wasAddedThisRun(entry.id)).toBe(true)

    vi.resetModules()
    const nextRun = await loadInstallations()
    expect((await nextRun.get(entry.id))?.status).toBe('installing')
    expect(nextRun.wasAddedThisRun(entry.id)).toBe(false)
  })
})

describe('installations.markLaunched', () => {
  it('writes both lastLaunchedAt and lastLaunchedAtByCategory[category]', async () => {
    const installations = await loadInstallations()
    const before = Date.now()
    const entry = await installations.add({
      name: 'Local A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })

    const updated = await installations.markLaunched(entry.id, resolveCategory)
    expect(updated).not.toBeNull()
    expect(typeof updated!.lastLaunchedAt).toBe('number')
    expect(updated!.lastLaunchedAt!).toBeGreaterThanOrEqual(before)
    expect(updated!.lastLaunchedAtByCategory).toEqual({ local: updated!.lastLaunchedAt })

    const reloaded = await installations.get(entry.id)
    expect(reloaded!.lastLaunchedAt).toBe(updated!.lastLaunchedAt)
    expect(reloaded!.lastLaunchedAtByCategory).toEqual({ local: updated!.lastLaunchedAt })
  })

  it('preserves prior per-category timestamps for other categories', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'Multi A',
      installPath: path.join(tmpRoot, 'multi-a'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAtByCategory: { cloud: 100, desktop: 200 }
    })

    const updated = await installations.markLaunched(entry.id, resolveCategory)
    expect(updated!.lastLaunchedAtByCategory).toMatchObject({
      cloud: 100,
      desktop: 200,
      local: updated!.lastLaunchedAt
    })
  })

  it('omits the per-category map when the resolver returns undefined', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'No Category',
      installPath: path.join(tmpRoot, 'no-cat'),
      sourceId: 'mystery',
      status: 'installed'
    })

    const updated = await installations.markLaunched(entry.id, resolveCategory)
    expect(typeof updated!.lastLaunchedAt).toBe('number')
    expect(updated!.lastLaunchedAtByCategory).toBeUndefined()
  })

  it('omits the per-category map when no resolver is provided', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'No Resolver',
      installPath: path.join(tmpRoot, 'no-res'),
      sourceId: 'standalone',
      status: 'installed'
    })

    const updated = await installations.markLaunched(entry.id)
    expect(typeof updated!.lastLaunchedAt).toBe('number')
    expect(updated!.lastLaunchedAtByCategory).toBeUndefined()
  })

  it('passes the freshly-loaded record to the resolver', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'Resolver Probe',
      installPath: path.join(tmpRoot, 'probe'),
      sourceId: 'standalone',
      status: 'installed'
    })

    let received: InstallationRecord | null = null
    await installations.markLaunched(entry.id, (inst) => {
      received = inst
      return 'local'
    })
    expect(received).not.toBeNull()
    expect(received!.id).toBe(entry.id)
    expect(received!.sourceId).toBe('standalone')
  })

  it('emits an installationEvents `updated` event on success', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'Event A',
      installPath: path.join(tmpRoot, 'event-a'),
      sourceId: 'standalone',
      status: 'installed'
    })

    const seen: InstallationRecord[] = []
    installations.installationEvents.on('updated', (rec: InstallationRecord) => seen.push(rec))

    await installations.markLaunched(entry.id, resolveCategory)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.id).toBe(entry.id)
    expect(seen[0]!.lastLaunchedAtByCategory).toEqual({ local: seen[0]!.lastLaunchedAt })
  })

  it('returns null and emits nothing when the install id does not exist', async () => {
    const installations = await loadInstallations()
    const seen: InstallationRecord[] = []
    installations.installationEvents.on('updated', (rec: InstallationRecord) => seen.push(rec))

    const updated = await installations.markLaunched('inst-does-not-exist', resolveCategory)
    expect(updated).toBeNull()
    expect(seen).toHaveLength(0)
  })
})

describe('installations.add (id uniqueness)', () => {
  it('produces a distinct id for each add(), even back-to-back inside the same millisecond', async () => {
    const installations = await loadInstallations()
    const fixed = 1_700_000_000_000
    vi.spyOn(Date, 'now').mockReturnValue(fixed)
    const records = []
    for (let i = 0; i < 5; i++) {
      records.push(
        await installations.add({
          name: `Same-ms ${i}`,
          installPath: path.join(tmpRoot, `same-ms-${i}`),
          sourceId: 'standalone',
          status: 'installed'
        })
      )
    }
    const ids = records.map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('installations.remove', () => {
  function folderOwnedBy(folder: string, owner: string): void {
    fs.mkdirSync(path.join(folder, 'ComfyUI'), { recursive: true })
    fs.writeFileSync(path.join(folder, INSTALL_MARKER_FILE), owner)
    fs.writeFileSync(path.join(folder, 'ComfyUI', 'main.py'), 'print("hi")\n')
  }

  it('forgets the saved log while retaining the current folder and any files the user added', async () => {
    const installations = await loadInstallations()
    const { saveInstallFailure, hasInstallFailure } = await import('./lib/installFailureRecord')
    const installPath = path.join(tmpRoot, 'failed')
    const entry = await installations.add({
      name: 'Failed',
      sourceId: 'standalone',
      status: 'failed',
      installPath
    })
    folderOwnedBy(installPath, entry.id)
    const userFile = path.join(installPath, 'workflow.json')
    fs.writeFileSync(userFile, '{}')
    saveInstallFailure(entry.id, {
      message: 'failed',
      steps: [],
      failedPhase: null,
      log: 'failed',
      at: 1
    })
    expect(hasInstallFailure(entry.id)).toBe(true)

    await installations.remove(entry.id)

    expect(await installations.get(entry.id)).toBeNull()
    expect(hasInstallFailure(entry.id)).toBe(false)
    expect(fs.readFileSync(userFile, 'utf8')).toBe('{}')
  })

  it('rechecks registrations added while old attempts are being discovered', async () => {
    const installations = await loadInstallations()
    const { discardSetAsideInstalls } = await import('./lib/failedInstallFolder')
    const installPath = path.join(tmpRoot, 'late')
    const entry = await installations.add({ name: 'Failed', sourceId: 'standalone', installPath })
    const attempt = `${installPath}.failed-1`
    folderOwnedBy(attempt, entry.id)
    const nested = path.join(attempt, 'ComfyUI')
    const cleanup = discardSetAsideInstalls(entry, installations.listForCleanup)
    await installations.add({ name: 'Previous', sourceId: 'git', installPath: nested })
    await cleanup
    expect(fs.readFileSync(path.join(nested, 'main.py'), 'utf8')).toBe('print("hi")\n')
  })

  it('blocks registrations only inside an attempt while cleanup owns the path', async () => {
    const installations = await loadInstallations()
    const { discardSetAsideInstalls, isBeingDiscarded } = await import('./lib/failedInstallFolder')
    const installPath = path.join(tmpRoot, 'busy')
    const entry = await installations.add({ name: 'Failed', sourceId: 'standalone', installPath })
    const attempt = `${installPath}.failed-1`
    folderOwnedBy(attempt, entry.id)
    const alias = path.join(tmpRoot, 'alias')
    fs.symlinkSync(attempt, alias, 'junction')
    const nested = path.join(alias, 'ComfyUI')
    const gate = Promise.withResolvers<InstallationRecord[]>()
    const cleanup = discardSetAsideInstalls(entry, () => gate.promise)
    try {
      await vi.waitFor(() => expect(isBeingDiscarded(nested)).toBe(true))
      await expect(
        installations.add({ name: 'Previous', sourceId: 'git', installPath: nested })
      ).rejects.toThrow('being removed')
      await installations.add({
        name: 'Other',
        sourceId: 'git',
        installPath: path.join(tmpRoot, 'other')
      })
    } finally {
      gate.resolve(await installations.listForCleanup())
      await cleanup
    }
    expect(isBeingDiscarded(nested)).toBe(false)
    expect(fs.existsSync(attempt)).toBe(false)
  })

  it('keeps a forgotten build inside an old attempt through later cleanup', async () => {
    const installations = await loadInstallations()
    const { discardSetAsideInstalls } = await import('./lib/failedInstallFolder')
    const installPath = path.join(tmpRoot, 'Build')
    const owner = await installations.add({ name: 'Build', sourceId: 'standalone', installPath })
    const attempt = `${installPath}.failed-1`
    folderOwnedBy(attempt, owner.id)
    folderOwnedBy(`${installPath}.failed-2`, owner.id)
    const nested = path.join(attempt, 'ComfyUI')
    fs.writeFileSync(path.join(nested, INSTALL_MARKER_FILE), 'tracked')
    const alias = path.join(tmpRoot, 'previous')
    fs.symlinkSync(nested, alias, 'junction')
    const previous = await installations.add({
      name: 'Previous',
      sourceId: 'git',
      installPath: alias
    })

    await installations.remove(previous.id)
    await discardSetAsideInstalls(owner, installations.listForCleanup)

    expect(await installations.get(previous.id)).toBeNull()
    expect(fs.existsSync(`${installPath}.failed-2`)).toBe(false)
    expect(fs.readFileSync(path.join(alias, 'main.py'), 'utf8')).toBe('print("hi")\n')
    expect(fs.readFileSync(path.join(alias, INSTALL_MARKER_FILE), 'utf8')).toBe('tracked')
  })

  it('ignores a locked marker when no remaining build could own the attempt', async () => {
    const installations = await loadInstallations()
    const attempt = path.join(tmpRoot, 'Build.failed-1')
    folderOwnedBy(attempt, 'unrelated')
    await installations.add({
      name: 'Other',
      sourceId: 'standalone',
      installPath: path.join(tmpRoot, 'other', 'Build')
    })
    const previous = await installations.add({
      name: 'Previous',
      sourceId: 'git',
      installPath: path.join(attempt, 'ComfyUI')
    })
    const marker = fs.realpathSync(path.join(attempt, INSTALL_MARKER_FILE))
    const read = fs.readFileSync.bind(fs)
    vi.spyOn(fs, 'readFileSync').mockImplementation((file, options) => {
      if (file === marker) throw Object.assign(new Error('locked'), { code: 'EACCES' })
      return read(file, options)
    })

    await installations.remove(previous.id)

    expect(await installations.get(previous.id)).toBeNull()
    expect(fs.existsSync(marker)).toBe(true)
  })

  it('keeps the marker of a current build whose name resembles an old attempt', async () => {
    const installations = await loadInstallations()
    const installPath = path.join(tmpRoot, 'Build.failed-1')
    const owner = await installations.add({ name: 'Build', sourceId: 'standalone', installPath })
    folderOwnedBy(installPath, owner.id)
    const previous = await installations.add({
      name: 'Previous',
      sourceId: 'git',
      installPath: path.join(installPath, 'ComfyUI')
    })

    await installations.remove(previous.id)

    expect(fs.readFileSync(path.join(installPath, INSTALL_MARKER_FILE), 'utf8')).toBe(owner.id)
  })

  it('keeps files reached through the folder being forgotten', async () => {
    const installations = await loadInstallations()
    const installPath = path.join(tmpRoot, 'linked')
    const entry = await installations.add({ name: 'Linked', sourceId: 'standalone', installPath })
    const target = `${installPath}.failed-1`
    folderOwnedBy(target, entry.id)
    folderOwnedBy(`${installPath}.failed-2`, entry.id)
    fs.symlinkSync(target, installPath, 'junction')

    await installations.remove(entry.id)

    await vi.waitFor(() => expect(fs.existsSync(`${installPath}.failed-2`)).toBe(false))
    expect(fs.readFileSync(path.join(installPath, 'ComfyUI', 'main.py'), 'utf8')).toBe(
      'print("hi")\n'
    )
  })

  it('deletes the attempts Try again set aside for the build, and nothing of another build', async () => {
    const installations = await loadInstallations()
    const installPath = path.join(tmpRoot, 'ComfyUI Build')
    const entry = await installations.add({
      name: 'Failed build',
      installPath,
      sourceId: 'standalone',
      status: 'failed'
    })
    folderOwnedBy(installPath, entry.id)
    folderOwnedBy(`${installPath}.failed-1`, entry.id)
    folderOwnedBy(`${installPath}.failed-2`, 'another-build')
    const protectedAttempt = `${installPath}.failed-3`
    folderOwnedBy(protectedAttempt, entry.id)
    const nested = path.join(protectedAttempt, 'ComfyUI')
    fs.writeFileSync(path.join(nested, INSTALL_MARKER_FILE), 'tracked')
    const previous = await installations.add({
      name: 'Previous',
      sourceId: 'git',
      installPath: nested,
      status: 'installed'
    })

    await installations.remove(entry.id)

    await vi.waitFor(() => expect(fs.existsSync(`${installPath}.failed-1`)).toBe(false))
    expect(fs.existsSync(`${installPath}.failed-2`)).toBe(true)
    expect(await installations.get(previous.id)).not.toBeNull()
    expect(fs.readFileSync(path.join(nested, 'main.py'), 'utf8')).toBe('print("hi")\n')
    expect(fs.existsSync(installPath)).toBe(true)
    expect(await installations.get(entry.id)).toBeNull()
  })
})

describe('installations.associateUnownedBuildInstalls', () => {
  it('associates exact legacy matches once without overwriting existing ownership', async () => {
    const installations = await loadInstallations()
    const matching = await installations.add({
      name: 'Exact Match',
      installPath: path.join(tmpRoot, 'matching'),
      sourceId: 'comfybuilder',
      distributionId: 'dist-visible',
      status: 'installed'
    })
    const sameName = await installations.add({
      name: 'Visible Build',
      installPath: path.join(tmpRoot, 'same-name'),
      sourceId: 'comfybuilder',
      distributionId: 'dist-not-visible',
      status: 'installed'
    })
    const localWithMatchingId = await installations.add({
      name: 'Local Record',
      installPath: path.join(tmpRoot, 'local-record'),
      sourceId: 'standalone',
      distributionId: 'dist-visible',
      status: 'installed'
    })
    const alreadyOwned = await installations.add({
      name: 'Already Owned',
      installPath: path.join(tmpRoot, 'already-owned'),
      sourceId: 'comfybuilder',
      workspaceId: 'workspace-old',
      distributionId: 'dist-visible',
      status: 'installed'
    })
    const changed = vi.fn()
    installations.installationEvents.on('changed', changed)

    const updated = await installations.associateUnownedBuildInstalls(
      'workspace-current',
      new Set(['dist-visible'])
    )

    expect(updated.map((record) => record.id)).toEqual([matching.id])
    expect((await installations.get(matching.id))!.workspaceId).toBe('workspace-current')
    expect((await installations.get(sameName.id))!.workspaceId).toBeUndefined()
    expect((await installations.get(localWithMatchingId.id))!.workspaceId).toBeUndefined()
    expect((await installations.get(alreadyOwned.id))!.workspaceId).toBe('workspace-old')
    expect(changed).toHaveBeenCalledOnce()

    await installations.associateUnownedBuildInstalls(
      'workspace-current',
      new Set(['dist-visible'])
    )
    expect(changed).toHaveBeenCalledOnce()
  })
})

describe('installations.reassignWorkspace', () => {
  it('re-keys exact workspace matches and preserves Personal and team records', async () => {
    const installations = await loadInstallations()
    const remotePersonal = await installations.add({
      name: 'Remote Personal',
      installPath: path.join(tmpRoot, 'remote-personal'),
      sourceId: 'comfybuilder',
      workspaceId: 'server-personal-id',
      status: 'installed'
    })
    const localPersonal = await installations.add({
      name: 'Local Personal',
      installPath: path.join(tmpRoot, 'local-personal'),
      sourceId: 'standalone',
      status: 'installed'
    })
    const team = await installations.add({
      name: 'Team',
      installPath: path.join(tmpRoot, 'team'),
      sourceId: 'comfybuilder',
      workspaceId: 'team-id',
      status: 'installed'
    })

    const updated = await installations.reassignWorkspace('server-personal-id', 'personal')

    expect(updated.map((record) => record.id)).toEqual([remotePersonal.id])
    expect((await installations.get(remotePersonal.id))!.workspaceId).toBe('personal')
    expect((await installations.get(localPersonal.id))!.workspaceId).toBeUndefined()
    expect((await installations.get(team.id))!.workspaceId).toBe('team-id')
  })
})

describe('installations.getRecent', () => {
  it('returns null when no installs have been launched', async () => {
    const installations = await loadInstallations()
    expect(await installations.getRecent()).toBeNull()

    await installations.add({
      name: 'Never Launched',
      installPath: path.join(tmpRoot, 'never'),
      sourceId: 'standalone',
      status: 'installed'
    })
    expect(await installations.getRecent()).toBeNull()
  })

  it('returns the install with the largest global lastLaunchedAt', async () => {
    const installations = await loadInstallations()
    const a = await installations.add({
      name: 'A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 100
    })
    const b = await installations.add({
      name: 'B',
      installPath: path.join(tmpRoot, 'b'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 500
    })
    await installations.add({
      name: 'C',
      installPath: path.join(tmpRoot, 'c'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 300
    })

    const recent = await installations.getRecent()
    expect(recent!.id).toBe(b.id)
    expect(recent!.id).not.toBe(a.id)
  })

  it('picks the build that ran 09:00 to 18:00 over one that ran 12:00 to 12:30', async () => {
    const installations = await loadInstallations()
    const day = (hour: number, minute = 0) => new Date(2026, 10, 18, hour, minute).getTime()
    const longRun = await installations.add({
      name: 'Long run',
      installPath: path.join(tmpRoot, 'long'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: day(9),
      lastStoppedAt: day(18)
    })
    await installations.add({
      name: 'Short run',
      installPath: path.join(tmpRoot, 'short'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: day(12),
      lastStoppedAt: day(12, 30)
    })

    expect((await installations.getRecent())!.id).toBe(longRun.id)
  })
})

describe('installations.load (legacy shared-storage flag migrations)', () => {
  function writeRawInstallations(records: Record<string, unknown>[]): string {
    fs.mkdirSync(userDataPath, { recursive: true })
    const file = path.join(userDataPath, 'installations.json')
    fs.writeFileSync(file, JSON.stringify(records))
    return file
  }

  it('translates legacy useSharedPaths: true -> all new flags true', async () => {
    writeRawInstallations([
      {
        id: 'legacy-on',
        name: 'Legacy On',
        installPath: path.join(tmpRoot, 'on'),
        sourceId: 'standalone',
        status: 'installed',
        createdAt: new Date().toISOString(),
        useSharedPaths: true
      }
    ])
    const installations = await loadInstallations()
    const list = await installations.list()
    const rec = list.find((r) => r.id === 'legacy-on')!
    expect(rec.useSharedModels).toBe(true)
    expect(rec.useSharedInput).toBe(true)
    expect(rec.useSharedOutput).toBe(true)
    expect(rec).not.toHaveProperty('useSharedPaths')
    expect(rec).not.toHaveProperty('useSharedInputOutput')
  })

  it('translates legacy useSharedPaths: false -> useSharedModels: true, per-folder flags false', async () => {
    writeRawInstallations([
      {
        id: 'legacy-off',
        name: 'Legacy Off',
        installPath: path.join(tmpRoot, 'off'),
        sourceId: 'standalone',
        status: 'installed',
        createdAt: new Date().toISOString(),
        useSharedPaths: false
      }
    ])
    const installations = await loadInstallations()
    const list = await installations.list()
    const rec = list.find((r) => r.id === 'legacy-off')!
    expect(rec.useSharedModels).toBe(true)
    expect(rec.useSharedInput).toBe(false)
    expect(rec.useSharedOutput).toBe(false)
    expect(rec).not.toHaveProperty('useSharedPaths')
    expect(rec).not.toHaveProperty('useSharedInputOutput')
  })

  it('splits legacy useSharedInputOutput into useSharedInput + useSharedOutput', async () => {
    writeRawInstallations([
      {
        id: 'split-off',
        name: 'Split Off',
        installPath: path.join(tmpRoot, 'split-off'),
        sourceId: 'standalone',
        status: 'installed',
        createdAt: new Date().toISOString(),
        useSharedInputOutput: false
      },
      {
        id: 'split-on',
        name: 'Split On',
        installPath: path.join(tmpRoot, 'split-on'),
        sourceId: 'standalone',
        status: 'installed',
        createdAt: new Date().toISOString(),
        useSharedInputOutput: true
      }
    ])
    const installations = await loadInstallations()
    const list = await installations.list()
    const off = list.find((r) => r.id === 'split-off')!
    expect(off.useSharedInput).toBe(false)
    expect(off.useSharedOutput).toBe(false)
    expect(off).not.toHaveProperty('useSharedInputOutput')
    const on = list.find((r) => r.id === 'split-on')!
    expect(on.useSharedInput).toBe(true)
    expect(on.useSharedOutput).toBe(true)
    expect(on).not.toHaveProperty('useSharedInputOutput')
  })

  it('keeps newer per-folder flags when a mixed-schema record also has the legacy flag', async () => {
    writeRawInstallations([
      {
        id: 'mixed',
        name: 'Mixed',
        installPath: path.join(tmpRoot, 'mixed'),
        sourceId: 'standalone',
        status: 'installed',
        createdAt: new Date().toISOString(),
        useSharedInputOutput: false,
        useSharedInput: true,
        useSharedOutput: false
      }
    ])
    const installations = await loadInstallations()
    const rec = (await installations.list()).find((r) => r.id === 'mixed')!
    expect(rec.useSharedInput).toBe(true)
    expect(rec.useSharedOutput).toBe(false)
    expect(rec).not.toHaveProperty('useSharedInputOutput')
  })

  it('leaves records without useSharedPaths untouched (no implicit migration)', async () => {
    writeRawInstallations([
      {
        id: 'modern',
        name: 'Modern',
        installPath: path.join(tmpRoot, 'modern'),
        sourceId: 'standalone',
        status: 'installed',
        createdAt: new Date().toISOString(),
        useSharedModels: false
      }
    ])
    const installations = await loadInstallations()
    const list = await installations.list()
    const rec = list.find((r) => r.id === 'modern')!
    expect(rec.useSharedModels).toBe(false)
    expect(rec.useSharedInput).toBeUndefined()
    expect(rec.useSharedOutput).toBeUndefined()
    expect(rec).not.toHaveProperty('useSharedPaths')
    expect(rec).not.toHaveProperty('useSharedInputOutput')
  })

  it('rewrites a legacy mid-update ComfyBuilder record from installing to updating', async () => {
    writeRawInstallations([
      {
        id: 'mid-update',
        name: 'Mid Update',
        installPath: path.join(tmpRoot, 'mid-update'),
        sourceId: 'comfybuilder',
        status: 'installing',
        createdAt: new Date().toISOString(),
        comfybuilderRollback: { version: '1', artifactId: 'old', status: 'installed' }
      },
      {
        id: 'fresh',
        name: 'Fresh',
        installPath: path.join(tmpRoot, 'fresh'),
        sourceId: 'comfybuilder',
        status: 'installing',
        createdAt: new Date().toISOString()
      },
      {
        id: 'other-source',
        name: 'Other',
        installPath: path.join(tmpRoot, 'other'),
        sourceId: 'standalone',
        status: 'installing',
        createdAt: new Date().toISOString(),
        comfybuilderRollback: { version: '1' }
      }
    ])
    const installations = await loadInstallations()
    const list = await installations.list()
    expect(list.find((r) => r.id === 'mid-update')!.status).toBe('updating')
    expect(list.find((r) => r.id === 'fresh')!.status).toBe('installing')
    expect(list.find((r) => r.id === 'other-source')!.status).toBe('installing')
  })

  it('strips legacy useSharedPaths from disk on next write', async () => {
    const file = writeRawInstallations([
      {
        id: 'legacy-strip',
        name: 'Legacy Strip',
        installPath: path.join(tmpRoot, 'strip'),
        sourceId: 'standalone',
        status: 'installed',
        createdAt: new Date().toISOString(),
        useSharedPaths: true
      }
    ])
    const installations = await loadInstallations()
    await installations.update('legacy-strip', { name: 'Renamed' })
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>[]
    const persisted = raw.find((r) => r['id'] === 'legacy-strip')!
    expect(persisted).not.toHaveProperty('useSharedPaths')
    expect(persisted).not.toHaveProperty('useSharedInputOutput')
    expect(persisted['useSharedModels']).toBe(true)
    expect(persisted['useSharedInput']).toBe(true)
    expect(persisted['useSharedOutput']).toBe(true)
  })
})

describe('installations.getRecentByCategory', () => {
  it('returns null when there are no installs', async () => {
    const installations = await loadInstallations()
    expect(await installations.getRecentByCategory('local', resolveCategory)).toBeNull()
  })

  it('returns null when no install in the category has been launched', async () => {
    const installations = await loadInstallations()
    await installations.add({
      name: 'Never Local',
      installPath: path.join(tmpRoot, 'nl'),
      sourceId: 'standalone',
      status: 'installed'
    })
    await installations.add({
      name: 'Cloud With Stamp',
      installPath: path.join(tmpRoot, 'cs'),
      sourceId: 'cloud',
      status: 'installed',
      lastLaunchedAt: 9999
    })

    expect(await installations.getRecentByCategory('local', resolveCategory)).toBeNull()
  })

  it('picks the install with the largest lastLaunchedAtByCategory[category] within the category', async () => {
    const installations = await loadInstallations()
    await installations.add({
      name: 'Local Old',
      installPath: path.join(tmpRoot, 'lo'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 200,
      lastLaunchedAtByCategory: { local: 200 }
    })
    const winner = await installations.add({
      name: 'Local New',
      installPath: path.join(tmpRoot, 'ln'),
      sourceId: 'portable',
      status: 'installed',
      lastLaunchedAt: 400,
      lastLaunchedAtByCategory: { local: 400 }
    })
    await installations.add({
      name: 'Cloud High',
      installPath: path.join(tmpRoot, 'ch'),
      sourceId: 'cloud',
      status: 'installed',
      lastLaunchedAt: 9999,
      lastLaunchedAtByCategory: { cloud: 9999 }
    })

    const recent = await installations.getRecentByCategory('local', resolveCategory)
    expect(recent!.id).toBe(winner.id)
  })

  it('falls back to global lastLaunchedAt for installs without a per-category entry', async () => {
    const installations = await loadInstallations()
    const legacy = await installations.add({
      name: 'Legacy Local',
      installPath: path.join(tmpRoot, 'leg'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 500
    })
    await installations.add({
      name: 'Newer Local',
      installPath: path.join(tmpRoot, 'new'),
      sourceId: 'portable',
      status: 'installed',
      lastLaunchedAt: 100,
      lastLaunchedAtByCategory: { local: 100 }
    })

    const recent = await installations.getRecentByCategory('local', resolveCategory)
    expect(recent!.id).toBe(legacy.id)
  })

  it('prefers the per-category timestamp over the global one when both exist', async () => {
    const installations = await loadInstallations()
    const winner = await installations.add({
      name: 'A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 100,
      lastLaunchedAtByCategory: { local: 1000 }
    })
    await installations.add({
      name: 'B',
      installPath: path.join(tmpRoot, 'b'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 500,
      lastLaunchedAtByCategory: { local: 500 }
    })

    const recent = await installations.getRecentByCategory('local', resolveCategory)
    expect(recent!.id).toBe(winner.id)
  })

  it('ignores installs in other categories even when their per-category map mentions ours', async () => {
    const installations = await loadInstallations()
    await installations.add({
      name: 'Stray Cloud',
      installPath: path.join(tmpRoot, 'stray'),
      sourceId: 'cloud',
      status: 'installed',
      lastLaunchedAt: 9999,
      lastLaunchedAtByCategory: { local: 9999, cloud: 9999 }
    })
    const winner = await installations.add({
      name: 'Real Local',
      installPath: path.join(tmpRoot, 'real'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 1,
      lastLaunchedAtByCategory: { local: 1 }
    })

    const recent = await installations.getRecentByCategory('local', resolveCategory)
    expect(recent!.id).toBe(winner.id)
  })

  it('updates getRecentByCategory after a markLaunched call', async () => {
    const installations = await loadInstallations()
    const a = await installations.add({
      name: 'A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 100,
      lastLaunchedAtByCategory: { local: 100 }
    })
    const b = await installations.add({
      name: 'B',
      installPath: path.join(tmpRoot, 'b'),
      sourceId: 'standalone',
      status: 'installed',
      lastLaunchedAt: 200,
      lastLaunchedAtByCategory: { local: 200 }
    })

    expect((await installations.getRecentByCategory('local', resolveCategory))!.id).toBe(b.id)

    await installations.markLaunched(a.id, resolveCategory)
    expect((await installations.getRecentByCategory('local', resolveCategory))!.id).toBe(a.id)
  })
})

describe('installations.hasNameConflict', () => {
  it('is false when no other install shares the name', async () => {
    const installations = await loadInstallations()
    const a = await installations.add({
      name: 'Alpha',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })
    expect(await installations.hasNameConflict(a.id, 'Beta')).toBe(false)
  })

  it('is true when another install already uses the name', async () => {
    const installations = await loadInstallations()
    await installations.add({
      name: 'Taken',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })
    const b = await installations.add({
      name: 'Free',
      installPath: path.join(tmpRoot, 'b'),
      sourceId: 'standalone',
      status: 'installed'
    })
    expect(await installations.hasNameConflict(b.id, 'Taken')).toBe(true)
  })

  it('ignores the install being renamed (renaming to its own name is not a conflict)', async () => {
    const installations = await loadInstallations()
    const a = await installations.add({
      name: 'Self',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })
    expect(await installations.hasNameConflict(a.id, 'Self')).toBe(false)
  })
})

describe('installations.enforceCloudDefaults', () => {
  it('resets a renamed Cloud entry back to the canonical name', async () => {
    const installations = await loadInstallations()
    const cloud = await installations.add({
      name: 'My Renamed Cloud',
      installPath: path.join(tmpRoot, 'cloud'),
      sourceId: installations.CLOUD_SOURCE_ID,
      status: 'installed'
    })
    await installations.enforceCloudDefaults(null)
    const rec = (await installations.list()).find((r) => r.id === cloud.id)!
    expect(rec.name).toBe(installations.CLOUD_INSTALL_NAME)
  })

  it('leaves a Cloud entry that already has the canonical name untouched', async () => {
    const installations = await loadInstallations()
    const cloud = await installations.add({
      name: installations.CLOUD_INSTALL_NAME,
      installPath: path.join(tmpRoot, 'cloud'),
      sourceId: installations.CLOUD_SOURCE_ID,
      status: 'installed'
    })
    await installations.enforceCloudDefaults(null)
    const rec = (await installations.list()).find((r) => r.id === cloud.id)!
    expect(rec.name).toBe(installations.CLOUD_INSTALL_NAME)
  })

  it('corrects a stored Cloud destination in a staging preview', async () => {
    const installations = await loadInstallations()
    const previewUrl = 'https://pr-42.testenvs.comfy.org/'
    const cloud = await installations.add({
      name: installations.CLOUD_INSTALL_NAME,
      sourceId: installations.CLOUD_SOURCE_ID,
      remoteUrl: 'https://cloud.comfy.org/',
      status: 'installed'
    })

    await installations.enforceCloudDefaults(null)
    expect((await installations.get(cloud.id))?.remoteUrl).toBe('https://cloud.comfy.org/')

    await installations.enforceCloudDefaults(previewUrl)
    expect((await installations.get(cloud.id))?.remoteUrl).toBe(previewUrl)
  })

  it('does not touch non-Cloud installs', async () => {
    const installations = await loadInstallations()
    const local = await installations.add({
      name: 'My Local',
      installPath: path.join(tmpRoot, 'local'),
      sourceId: 'standalone',
      status: 'installed'
    })
    await installations.enforceCloudDefaults(null)
    const rec = (await installations.list()).find((r) => r.id === local.id)!
    expect(rec.name).toBe('My Local')
  })

  it('is a no-op when there is no Cloud entry', async () => {
    const installations = await loadInstallations()
    await expect(installations.enforceCloudDefaults(null)).resolves.toBeUndefined()
  })
})

describe('installations.load (a build made when first run offered a starter workflow)', () => {
  it('lists, finds and updates a record that still carries the starter-template fields', async () => {
    fs.writeFileSync(
      path.join(userDataPath, 'installations.json'),
      JSON.stringify([
        {
          id: 'starter-build',
          name: 'Starter Build',
          installPath: path.join(tmpRoot, 'starter'),
          sourceId: 'standalone',
          status: 'installed',
          createdAt: new Date().toISOString(),
          bundledTemplateId: 'image_z_image_turbo',
          bundledTemplateSizeBytes: 5_000_000_000,
          pendingTemplateOpen: 'image_z_image_turbo',
          downloadTemplateModels: true
        }
      ])
    )
    const installations = await loadInstallations()

    expect((await installations.list()).map((record) => record.id)).toEqual(['starter-build'])
    expect(await installations.get('starter-build')).toMatchObject({
      name: 'Starter Build',
      status: 'installed'
    })

    await installations.update('starter-build', { name: 'Renamed' })
    expect((await installations.get('starter-build'))!.name).toBe('Renamed')
  })
})

describe('installations.uniqueName', () => {
  const recs = (...names: string[]): InstallationRecord[] =>
    names.map((name, i) => ({ id: `id-${i}`, name }) as InstallationRecord)

  it('returns the base name unchanged when it is free', async () => {
    const { uniqueName } = await loadInstallations()
    expect(uniqueName('ComfyUI', recs('Other'))).toBe('ComfyUI')
  })

  it('appends " (1)" when the base name is taken', async () => {
    const { uniqueName } = await loadInstallations()
    expect(uniqueName('ComfyUI', recs('ComfyUI'))).toBe('ComfyUI (1)')
  })

  it('finds the next free suffix when lower ones are taken', async () => {
    const { uniqueName } = await loadInstallations()
    expect(uniqueName('ComfyUI', recs('ComfyUI', 'ComfyUI (1)', 'ComfyUI (2)'))).toBe('ComfyUI (3)')
  })

  it('renumbers an already-suffixed name instead of compounding it', async () => {
    const { uniqueName } = await loadInstallations()
    expect(uniqueName('ComfyUI (1)', recs('ComfyUI', 'ComfyUI (1)'))).toBe('ComfyUI (2)')
  })

  it('does not compound even after repeated chaining of the deduped name', async () => {
    const { uniqueName } = await loadInstallations()
    const first = uniqueName('ComfyUI', recs('ComfyUI'))
    expect(uniqueName(first, recs('ComfyUI', 'ComfyUI (1)'))).toBe('ComfyUI (2)')
  })

  it('preserves an intentional " (N)" name when it is actually free', async () => {
    const { uniqueName } = await loadInstallations()
    expect(uniqueName('ComfyUI (1)', recs('ComfyUI'))).toBe('ComfyUI (1)')
  })

  it('excludes the renamed install from the conflict set', async () => {
    const { uniqueName } = await loadInstallations()
    const existing = recs('ComfyUI')
    expect(uniqueName('ComfyUI', existing, 'id-0')).toBe('ComfyUI')
  })
})

describe('mutations fail closed when installations.json cannot be recovered (issue #1367)', () => {
  it('serves stale .bak records for reads but rejects mutations', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'Local A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })
    const dataPath = path.join(userDataPath, 'installations.json')
    fs.copyFileSync(dataPath, dataPath + '.bak')

    const realRead = fs.promises.readFile.bind(fs.promises) as typeof fs.promises.readFile
    vi.spyOn(fs.promises, 'readFile').mockImplementation(((
      p: Parameters<typeof fs.promises.readFile>[0],
      opts?: unknown
    ) => {
      if (p === dataPath) {
        const err = new Error('fake EPERM') as NodeJS.ErrnoException
        err.code = 'EPERM'
        return Promise.reject(err)
      }
      return realRead(p, opts as BufferEncoding)
    }) as typeof fs.promises.readFile)

    expect(await installations.list()).toHaveLength(1)
    await expect(installations.update(entry.id, { name: 'Renamed' })).rejects.toThrow(
      /cannot be recovered/
    )

    vi.restoreAllMocks()
    const persisted = await installations.get(entry.id)
    expect(persisted!.name).toBe('Local A')
  })

  it('rejects mutations when installations.json is readable but corrupt', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'Local A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })
    const dataPath = path.join(userDataPath, 'installations.json')
    const corrupt = fs.readFileSync(dataPath, 'utf-8').slice(0, 20)
    fs.writeFileSync(dataPath, corrupt)
    fs.rmSync(dataPath + '.bak', { force: true })

    expect(await installations.list()).toEqual([])
    await expect(installations.update(entry.id, { name: 'Renamed' })).rejects.toThrow(
      /cannot be recovered/
    )
    expect(fs.readFileSync(dataPath, 'utf-8')).toBe(corrupt)
  })
})

function holdNextWriteAtItsRename(): { reached: Promise<void>; land: () => void } {
  const realRename = fs.promises.rename.bind(fs.promises)
  let markReached: () => void = () => {}
  const reached = new Promise<void>((resolve) => {
    markReached = resolve
  })
  let land: () => void = () => {}
  const allowed = new Promise<void>((resolve) => {
    land = resolve
  })
  vi.spyOn(fs.promises, 'rename').mockImplementationOnce(async (from, to) => {
    markReached()
    await allowed
    return realRename(from, to)
  })
  return { reached, land }
}

describe('reading the list while a write requested earlier is still reaching the disk', () => {
  it('lists a build that is still being added', async () => {
    const installations = await loadInstallations()
    const disk = holdNextWriteAtItsRename()
    const adding = installations.ensureExists('desktop', {
      name: 'ComfyUI Legacy Desktop',
      sourceId: 'desktop',
      installPath: path.join(tmpRoot, 'legacy'),
      status: 'installed'
    })
    const listed = installations.list()

    await disk.reached
    disk.land()

    expect((await listed).map((inst) => inst.sourceId)).toEqual(['desktop'])
    await adding
  })

  it('returns a build with a change that is still being saved', async () => {
    const installations = await loadInstallations()
    const entry = await installations.add({
      name: 'Local A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })
    const disk = holdNextWriteAtItsRename()
    const renaming = installations.update(entry.id, { name: 'Renamed' })
    const fetched = installations.get(entry.id)

    await disk.reached
    disk.land()

    expect((await fetched)!.name).toBe('Renamed')
    await renaming
  })

  it('still answers after a write that failed', async () => {
    const installations = await loadInstallations()
    await installations.add({
      name: 'Local A',
      installPath: path.join(tmpRoot, 'a'),
      sourceId: 'standalone',
      status: 'installed'
    })
    const full = new Error('fake ENOSPC') as NodeJS.ErrnoException
    full.code = 'ENOSPC'
    vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(full)
    const adding = installations.ensureExists('desktop', {
      name: 'ComfyUI Legacy Desktop',
      sourceId: 'desktop',
      installPath: path.join(tmpRoot, 'legacy'),
      status: 'installed'
    })
    const listed = installations.list()

    await expect(adding).rejects.toThrow('fake ENOSPC')
    expect((await listed).map((inst) => inst.name)).toEqual(['Local A'])
  })
})
