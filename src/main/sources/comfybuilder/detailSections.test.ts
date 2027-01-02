import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', isPackaged: false },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn() },
  dialog: {},
  shell: { openPath: vi.fn() },
  net: { request: vi.fn() }
}))

import { getDetailSections } from './detailSections'
import {
  clearVersionCache,
  getCachedVersions,
  setCachedVersions
} from '../../devplatform/versionCache'
import type { InstallationRecord } from '../../installations'

const record = (overrides: Record<string, unknown> = {}): InstallationRecord =>
  ({
    id: 'i1',
    name: 'Studio Render Pipeline',
    sourceId: 'comfybuilder',
    sourceLabel: 'Comfy Developer Platform',
    installPath: '/installs/studio',
    status: 'installed',
    distributionId: 'd1',
    distributionName: 'Studio Render Pipeline',
    version: '7',
    ...overrides
  }) as unknown as InstallationRecord

type Section = {
  tab?: string
  title?: string
  pinBottom?: boolean
  fields?: Record<string, unknown>[]
  actions?: Record<string, unknown>[]
}

const sectionsFor = (inst: InstallationRecord): Section[] =>
  getDetailSections(inst) as unknown as Section[]

const tabsOf = (s: Section[]): string[] => s.map((x) => x.tab).filter(Boolean) as string[]

const fieldIds = (s: Section | undefined): string[] =>
  (s?.fields ?? []).map((f) => (f.id ?? f.key) as string).filter(Boolean)

type StatRow = { id: string; label: string; value: string; highlight?: boolean }
type StatsValue = {
  headline: string
  headlineHighlight: boolean
  badge: string | null
  rows: StatRow[]
}

const statsField = (inst: InstallationRecord): Record<string, unknown> | undefined =>
  (sectionsFor(inst).find((s) => s.tab === 'update')?.fields ?? []).find(
    (f) => f.editType === 'version-stats'
  )

const statsValue = (inst: InstallationRecord): StatsValue =>
  (statsField(inst)?.value ?? { rows: [] }) as StatsValue

const rowIds = (inst: InstallationRecord): string[] => statsValue(inst).rows.map((r) => r.id)

const updateActions = (inst: InstallationRecord): Record<string, unknown>[] =>
  (sectionsFor(inst).find((s) => s.tab === 'update')?.actions ?? []) as Record<string, unknown>[]

beforeEach(() => clearVersionCache())

describe('comfybuilder.getDetailSections', () => {
  it('surfaces the tabs a build install should have', () => {
    const tabs = tabsOf(sectionsFor(record()))
    expect(tabs).toContain('status')
    expect(tabs).toContain('settings')
    expect(tabs).toContain('update')
  })

  it('declares NO snapshots section, which is what hides the tab', () => {
    expect(tabsOf(sectionsFor(record()))).not.toContain('snapshots')
  })

  it('sends its folders, all read-only, so Desktop refuses to change them', () => {
    const storage = sectionsFor(record({ useSharedModels: false })).find((s) => s.tab === 'storage')
    const values = Object.fromEntries((storage?.fields ?? []).map((f) => [f.id, f.value]))
    expect(values).toMatchObject({
      useSharedModels: false,
      modelDirs: [],
      useSharedInput: true,
      useSharedOutput: true
    })
    expect(values.installModelsDir).toMatch(/studio.ComfyUI.models$/)
    expect(storage?.fields?.filter((f) => f.editable !== false)).toEqual([])
  })

  it('keeps startup arguments editable', () => {
    const settings = sectionsFor(record()).find((s) => s.tab === 'settings')
    const args = (settings?.fields ?? []).find((f) => f.id === 'launchArgs')
    expect(args).toBeDefined()
    expect(args?.editable).toBe(true)
  })

  it('labels the build version apart from the ComfyUI version', () => {
    const status = sectionsFor(record()).find((s) => s.tab === 'status')
    const ids = fieldIds(status)
    expect(ids).toContain('build-version')
    expect(ids).toContain('comfyui-version')
    const buildField = (status?.fields ?? []).find((f) => f.key === 'build-version')
    expect(buildField?.value).toBe('v7')
  })

  it('lists Python and PyTorch with the ComfyUI version, so the Overview can show them', () => {
    const status = sectionsFor(record()).find((s) => s.tab === 'status')
    const ids = fieldIds(status)
    expect(ids).toEqual(expect.arrayContaining(['comfyui-version', 'python', 'pytorch']))
    const python = (status?.fields ?? []).find((f) => f.key === 'python')
    expect(python?.value).toBe('—')
  })

  it('sends when the published versions were last read, once they have been', () => {
    expect(statsField(record())?.value).not.toHaveProperty('lastCheckedAt')
    setCachedVersions('d1', [7, 8])
    const checkedAt = (statsField(record())?.value as { lastCheckedAt?: number }).lastCheckedAt
    expect(checkedAt).toBe(getCachedVersions('d1')?.fetchedAt)
  })

  it('pins all session-dispatched Build actions', () => {
    const pinned = sectionsFor(record()).find((s) => s.pinBottom === true)
    const ids = (pinned?.actions ?? []).map((a) => a.id)
    expect(ids).toEqual(
      expect.arrayContaining(['launch', 'rename', 'copy', 'open-folder', 'remove', 'delete'])
    )
  })

  it('declares the duplicate prompt and disables it until the Build is installed', () => {
    const actions = sectionsFor(record()).find((s) => s.pinBottom === true)?.actions ?? []
    const copy = actions.find((action) => action.id === 'copy')
    expect(copy).toMatchObject({
      enabled: true,
      showProgress: true,
      cancellable: true,
      prompt: {
        defaultValue: 'Studio Render Pipeline',
        uniquifyDefault: true,
        field: 'name'
      }
    })

    const unavailableActions =
      sectionsFor(record({ status: 'failed' })).find((s) => s.pinBottom === true)?.actions ?? []
    expect(unavailableActions.find((action) => action.id === 'copy')?.enabled).toBe(false)
  })

  it('renders the update tab as a version-stats table, like a local install', () => {
    setCachedVersions('d1', [3, 7, 9])
    const field = statsField(record({ version: '7' }))
    expect(field?.editType).toBe('version-stats')
    expect(field?.editable).toBe(false)
  })

  it('omits the published-version list until the catalog has been read', () => {
    const update = sectionsFor(record()).find((s) => s.tab === 'update')
    expect(rowIds(record())).not.toContain('latest')
    expect(rowIds(record())).not.toContain('last-checked')
    expect((update?.actions ?? []).map((a) => a.id)).toContain('check-update')
  })

  it('states installed and latest as bare versions once the cache is warm', () => {
    setCachedVersions('d1', [3, 7, 9])
    const rows = statsValue(record({ version: '7' })).rows
    expect(rows.find((r) => r.id === 'installed')?.value).toBe('v7')
    expect(rows.find((r) => r.id === 'latest')?.value).toBe('v9')
  })

  it('offers the update action only when a newer version exists', () => {
    setCachedVersions('d1', [3, 7, 9])
    const behind = updateActions(record({ version: '7' }))
    const update = behind.find((a) => a.id === 'update-comfyui')
    expect(update).toBeDefined()
    expect(update?.data).toEqual({ version: 9 })
    expect(update?.showProgress).toBe(true)
    expect(update?.confirm).toEqual({
      title: 'comfybuilder.updateConfirmTitle',
      message: 'comfybuilder.updateConfirmMessage',
      note: 'comfybuilder.updateConfirmInfo',
      confirmLabel: 'comfybuilder.updateNow'
    })

    setCachedVersions('d1', [7, 3])
    expect(
      updateActions(record({ version: '7' })).find((a) => a.id === 'update-comfyui')
    ).toBeUndefined()
  })

  it('offers no update when the installed version is unknown', () => {
    setCachedVersions('d1', [9, 7])
    const blank = record({ version: '' })
    expect(updateActions(blank).find((a) => a.id === 'update-comfyui')).toBeUndefined()
    expect(statsValue(blank).headlineHighlight).toBe(false)
  })

  it('disables the update action while the install is not ready', () => {
    setCachedVersions('d1', [9, 7])
    const update = updateActions(record({ version: '7', status: 'failed' })).find(
      (a) => a.id === 'update-comfyui'
    )
    expect(update?.enabled).toBe(false)
  })

  it('accents the latest row and the headline only when an update is waiting', () => {
    setCachedVersions('d1', [3, 7, 9])
    const behind = statsValue(record({ version: '7' }))
    expect(behind.headlineHighlight).toBe(true)
    expect(behind.rows.find((r) => r.id === 'latest')?.highlight).toBe(true)

    setCachedVersions('d1', [7, 3])
    const current = statsValue(record({ version: '7' }))
    expect(current.headlineHighlight).toBe(false)
    expect(current.rows.find((r) => r.id === 'latest')?.highlight).toBe(false)
  })

  it('shows installed and latest as equal when already on the newest version', () => {
    setCachedVersions('d1', [7, 3])
    const rows = statsValue(record({ version: '7' })).rows
    expect(rows.find((r) => r.id === 'installed')?.value).toBe('v7')
    expect(rows.find((r) => r.id === 'latest')?.value).toBe('v7')
  })

  it('dedupes repeated versions from the catalog', () => {
    setCachedVersions('d1', [5, 5, 2, 5])
    expect(getCachedVersions('d1')?.versions).toEqual([5, 2])
  })

  it('drops the update tab for a record with no build link', () => {
    const tabs = tabsOf(sectionsFor(record({ distributionId: undefined })))
    expect(tabs).not.toContain('update')
    expect(tabs).toContain('settings')
  })
})
