import { promises as fsp } from 'fs'
import path from 'path'
import semver from 'semver'

import {
  DASHBOARD_WORKSPACE_SETTING,
  PERSONAL_WORKSPACE_ID,
  isInstallationInWorkspace
} from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { isInstallRunning } from '../lib/ipc/installationVisibility'
import { resolveDownloadContextById } from '../lib/modelDownloadPaths'
import { _hasActiveLaunch, _operationAborts, _runningSessions, sourceMap } from '../lib/ipc/shared'
import { resolveComfyDir } from '../lib/models'
import { coreSemver, coreVerifiedSemver } from '../lib/version'
import * as settings from '../settings'

const LEGACY_DESKTOP_SOURCE = 'desktop'
const VERSION_FILE = 'comfyui_version.py'
const VERSION_LINE = /^__version__\s*=\s*['"]([^'"]+)['"]/m

export interface LocalBuild {
  id: string
  name: string
  version: string | null
  updateVersion?: string
  port: number | null
  starting: boolean
  lastLaunchedAt: number
}

export type LocalChoice =
  { kind: 'build'; build: LocalBuild } | { kind: 'no-builds' } | { kind: 'too-old'; wanted: string }

function releaseVersion(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return semver.valid(semver.coerce(value.trim().replace(/^v/, ''), { includePrerelease: false }))
}

export function wantedVersion(want: unknown): string | null {
  if (typeof want !== 'object' || want === null) return null
  return releaseVersion((want as { minVersion?: unknown }).minVersion)
}

export function pickedBuild(want: unknown): string | null {
  if (typeof want !== 'object' || want === null) return null
  const build = (want as { build?: unknown }).build
  return typeof build === 'string' && build !== '' ? build : null
}

export async function versionOnDisk(inst: InstallationRecord): Promise<string | null> {
  const file = path.join(resolveComfyDir(inst.installPath), VERSION_FILE)
  const text = await fsp.readFile(file, 'utf8').catch(() => null)
  return text === null ? null : releaseVersion(VERSION_LINE.exec(text)?.[1])
}

export function recordedVersion(inst: InstallationRecord): string | null {
  return coreVerifiedSemver(inst) ?? coreSemver(inst)
}

export async function installedVersion(inst: InstallationRecord): Promise<string | null> {
  return (await versionOnDisk(inst)) ?? recordedVersion(inst)
}

export function runningPortOf(installationId: string): number | null {
  const session = _runningSessions.get(installationId)
  if (!session || session.url || session.port <= 0) return null
  return (session.sourceInstallationId ?? installationId) === installationId ? session.port : null
}

function isLocalBuild(inst: InstallationRecord): boolean {
  return (
    sourceMap[inst.sourceId]?.category === 'local' &&
    inst.sourceId !== LEGACY_DESKTOP_SOURCE &&
    typeof inst.installPath === 'string' &&
    inst.installPath !== ''
  )
}

export function runsOnThisComputer(inst: InstallationRecord): boolean {
  return isLocalBuild(inst) && inst.status === 'installed'
}

function isFirstInstallUnderWay(inst: InstallationRecord): boolean {
  return isLocalBuild(inst) && inst.status === 'installing' && isInstallRunning(inst.id)
}

function isBeingChanged(installationId: string): boolean {
  if (runningPortOf(installationId) !== null || _hasActiveLaunch(installationId)) return false
  return _operationAborts.has(installationId)
}

async function describeBuild(inst: InstallationRecord): Promise<LocalBuild> {
  const tag = sourceMap[inst.sourceId]?.getStatusTag?.(inst)
  return {
    id: inst.id,
    ...(tag?.style === 'update' && tag.version ? { updateVersion: tag.version } : {}),
    name: inst.name,
    version: await installedVersion(inst),
    port: runningPortOf(inst.id),
    starting: _hasActiveLaunch(inst.id),
    lastLaunchedAt: typeof inst.lastLaunchedAt === 'number' ? inst.lastLaunchedAt : 0
  }
}

async function buildsInSelectedWorkspace(): Promise<InstallationRecord[]> {
  const workspaceId = settings.get(DASHBOARD_WORKSPACE_SETTING) || PERSONAL_WORKSPACE_ID
  return (await installations.list()).filter((inst) => isInstallationInWorkspace(inst, workspaceId))
}

function isUsable(inst: InstallationRecord): boolean {
  return runsOnThisComputer(inst) && !isBeingChanged(inst.id)
}

export async function usableLocalBuilds(): Promise<LocalBuild[]> {
  return Promise.all((await buildsInSelectedWorkspace()).filter(isUsable).map(describeBuild))
}

export async function usableLocalBuildsInAnyWorkspace(): Promise<LocalBuild[]> {
  return Promise.all((await installations.list()).filter(isUsable).map(describeBuild))
}

export async function installingLocalBuilds(): Promise<LocalBuild[]> {
  const installing = (await buildsInSelectedWorkspace()).filter(isFirstInstallUnderWay)
  return Promise.all(installing.map(describeBuild))
}

export async function isStillInstalling(installationId: string): Promise<boolean> {
  const inst = await installations.get(installationId)
  return inst !== null && isFirstInstallUnderWay(inst)
}

export interface ModelTarget {
  installing: boolean
  modelsInsideBuild: boolean
}

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

export async function modelTargetOf(installationId: string): Promise<ModelTarget | null> {
  const inst = await installations.get(installationId)
  if (!inst) return null
  const installing = isFirstInstallUnderWay(inst)
  if (!installing && (!runsOnThisComputer(inst) || isBeingChanged(inst.id))) return null
  const search = await resolveDownloadContextById(installationId)
  return {
    installing,
    modelsInsideBuild: search === null || isInside(search.downloadBaseDir, inst.installPath)
  }
}

function fits(build: LocalBuild, wanted: string | null): boolean {
  if (wanted === null) return true
  return build.version !== null && semver.gte(build.version, wanted)
}

function newerFirst(one: LocalBuild, other: LocalBuild): number {
  if (one.version === null || other.version === null) {
    return Number(other.version !== null) - Number(one.version !== null)
  }
  return semver.rcompare(one.version, other.version)
}

export function chooseInstallingBuild(
  builds: readonly LocalBuild[],
  wanted: string | null
): LocalBuild | null {
  return builds.find((build) => build.version === null || fits(build, wanted)) ?? null
}

export function chooseLocalBuild(
  builds: readonly LocalBuild[],
  wanted: string | null,
  picked: string | null = null
): LocalChoice {
  if (builds.length === 0) return { kind: 'no-builds' }
  const fitting = builds.filter((build) => fits(build, wanted))
  if (fitting.length === 0) return { kind: 'too-old', wanted: wanted ?? '' }
  const named = fitting.find((build) => build.id === picked)
  if (named) return { kind: 'build', build: named }
  const [build] = [...fitting].sort(
    (one, other) =>
      Number(other.port !== null) - Number(one.port !== null) ||
      Number(other.starting) - Number(one.starting) ||
      other.lastLaunchedAt - one.lastLaunchedAt ||
      newerFirst(one, other)
  )
  return build ? { kind: 'build', build } : { kind: 'no-builds' }
}
