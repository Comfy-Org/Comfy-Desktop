import { createHash, randomUUID } from 'crypto'
import { app, safeStorage } from 'electron'
import * as fs from 'fs'
import * as path from 'path'

import { readFileWithRetrySync, writeFileDurablySync } from '../lib/safe-file'
import * as mainTelemetry from '../lib/telemetry'
import { statusFromAccessToken, subjectOf, workspaceIdOf } from './claims'
import { CLOUD_CONFIG, CLOUD_REFRESH_TOKEN_LIFETIME_MS } from './config'
import type { AuthStatus, AuthTokens, Workspace } from './types'

const AUTH_FILENAME = 'comfy-cloud-auth.bin'
const REFUSED_VAULT_FILENAME = 'comfy-cloud-auth.refused'
const ANY_VAULT = '*'
const NO_VAULT = '-'
const REVOCATIONS_DIRNAME = 'comfy-cloud-revocations'
const VAULT_VERSION = 2

export const STORED_SESSION_RESTORED_EVENT = 'comfy.platform.auth.stored_session_restored'
export const STORED_SESSION_FAILED_EVENT = 'comfy.platform.auth.stored_session_failed'

type StoredSessionFormat = 'current' | 'legacy'

type CountedSaveFailure = 'write_failed' | 'sync_failed'

type StoredSessionFailure =
  | { operation: 'load'; reason: 'unreadable' | 'undecryptable' | 'invalid' }
  | { operation: 'save'; reason: CountedSaveFailure | 'secure_storage_unavailable' }

export interface GrantOrigin {
  issuer: string
  clientId: string
}

interface TokenVault {
  version: typeof VAULT_VERSION
  issuer?: string
  clientId?: string
  subject?: string
  grant: AuthTokens
  activeWorkspaceId: string | null
  workspaceTokens: Record<string, AuthTokens>
  workspaceNames?: Record<string, string>
}

interface LegacyVault {
  version: 1
  activeKey: string
  subject?: string
  bundles: Record<string, AuthTokens>
  workspaceNames?: Record<string, string>
}

export interface PendingRevocation extends GrantOrigin {
  refreshToken: string
  queuedAt: number
}

let cachedVault: TokenVault | null = null
let cachedVaultUnsaved = false
const unsavedRevocations = new Map<string, PendingRevocation>()
let authFilePath: string | null = null
let secureStorageUnavailable = false
const reportedStoredSessions = new Set<string>()
const storedSessionSaveFailures = new Map<string, number>()
let vaultSaves = 0
let refusedVault: string | null = null
let vaultCommitted = false

function reportOncePerProcess(event: string, context: mainTelemetry.TelemetryContext): void {
  const report = JSON.stringify([event, context])
  if (reportedStoredSessions.has(report)) return
  reportedStoredSessions.add(report)
  mainTelemetry.emit(event, context)
}

function reportRestored(format: StoredSessionFormat): void {
  reportOncePerProcess(STORED_SESSION_RESTORED_EVENT, { format })
}

function isCountedSaveFailure(failure: StoredSessionFailure): boolean {
  return failure.reason === 'write_failed' || failure.reason === 'sync_failed'
}

function reportStorageFailure(failure: StoredSessionFailure): void {
  if (!isCountedSaveFailure(failure)) {
    reportOncePerProcess(STORED_SESSION_FAILED_EVENT, failure)
    return
  }
  const key = failure.reason
  const count = (storedSessionSaveFailures.get(key) ?? 0) + 1
  storedSessionSaveFailures.set(key, count)
  if ((count & (count - 1)) === 0) {
    mainTelemetry.emit(STORED_SESSION_FAILED_EVENT, { ...failure, failure_count: count })
  }
}

export function isSecureStorageUnavailable(): boolean {
  return secureStorageUnavailable
}

function filePath(): string {
  if (!authFilePath) authFilePath = path.join(app.getPath('userData'), AUTH_FILENAME)
  return authFilePath
}

function encryptionAvailable(): boolean {
  let ok: boolean
  try {
    ok = safeStorage.isEncryptionAvailable()
  } catch {
    ok = false
  }
  secureStorageUnavailable = !ok
  return ok
}

function isTokens(v: unknown): v is AuthTokens {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as AuthTokens).accessToken === 'string' &&
    typeof (v as AuthTokens).expiresAt === 'number'
  )
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function isWorkspaceNames(v: unknown): boolean {
  return (
    v === undefined || (isRecord(v) && Object.values(v).every((name) => typeof name === 'string'))
  )
}

function isVault(v: unknown): v is TokenVault {
  if (!isRecord(v) || v.version !== VAULT_VERSION) return false
  return (
    isTokens(v.grant) &&
    (v.activeWorkspaceId === null || typeof v.activeWorkspaceId === 'string') &&
    (v.subject === undefined || typeof v.subject === 'string') &&
    (v.issuer === undefined || typeof v.issuer === 'string') &&
    (v.clientId === undefined || typeof v.clientId === 'string') &&
    isRecord(v.workspaceTokens) &&
    Object.values(v.workspaceTokens).every(isTokens) &&
    isWorkspaceNames(v.workspaceNames)
  )
}

function isLegacyVault(v: unknown): v is LegacyVault {
  if (!isRecord(v) || v.version !== 1 || typeof v.activeKey !== 'string') return false
  return (
    (v.subject === undefined || typeof v.subject === 'string') &&
    isRecord(v.bundles) &&
    Object.values(v.bundles).every(isTokens) &&
    isWorkspaceNames(v.workspaceNames)
  )
}

function vaultFor(grant: AuthTokens): TokenVault {
  const subject = subjectOf(grant.accessToken)
  return {
    version: VAULT_VERSION,
    ...(subject ? { subject } : {}),
    grant,
    activeWorkspaceId: workspaceIdOf(grant.accessToken),
    workspaceTokens: {}
  }
}

function migratedVault(legacy: LegacyVault): TokenVault | null {
  const active = legacy.bundles[legacy.activeKey]
  if (!active) return null
  return {
    ...vaultFor(active),
    ...(legacy.subject ? { subject: legacy.subject } : {}),
    ...(legacy.workspaceNames ? { workspaceNames: legacy.workspaceNames } : {})
  }
}

function legacyStagingPath(): string {
  return `${filePath()}.tmp`
}

function isStagingName(name: string): boolean {
  return name.startsWith(`${AUTH_FILENAME}.`) && name.endsWith('.tmp')
}

function removeStagingFiles(): void {
  removeQuietly(legacyStagingPath())
  let names: string[]
  try {
    names = fs.readdirSync(path.dirname(filePath()))
  } catch {
    return
  }
  for (const name of names.filter(isStagingName)) {
    removeQuietly(path.join(path.dirname(filePath()), name))
  }
}

type VaultSave = 'saved' | 'in_memory' | 'failed'

function writeVaultFile(vault: TokenVault): CountedSaveFailure | null {
  const staging = `${filePath()}.${randomUUID()}.tmp`
  try {
    const contents = safeStorage.encryptString(JSON.stringify(vault))
    const written = writeFileDurablySync(filePath(), contents, staging)
    return written === 'synced' ? null : 'sync_failed'
  } catch {
    removeQuietly(staging)
    return 'write_failed'
  }
}

function persistVault(vault: TokenVault, attempts = 1): VaultSave {
  cachedVault = vault
  cachedVaultUnsaved = true
  vaultCommitted = false
  if (!encryptionAvailable()) {
    reportStorageFailure({ operation: 'save', reason: 'secure_storage_unavailable' })
    removeStagingFiles()
    try {
      fs.rmSync(filePath(), { force: true })
      forgetRefusedVault()
      return 'in_memory'
    } catch {
      return 'failed'
    }
  }
  let failure: CountedSaveFailure = 'write_failed'
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const written = writeVaultFile(vault)
    if (!written) vaultCommitted = true
    const failed = written ?? (forgetRefusedVault() ? null : 'write_failed')
    if (!failed) {
      cachedVaultUnsaved = false
      vaultSaves += 1
      storedSessionSaveFailures.clear()
      removeQuietly(legacyStagingPath())
      return 'saved'
    }
    failure = failed
  }
  reportStorageFailure({ operation: 'save', reason: failure })
  return 'failed'
}

function accepted(save: VaultSave): boolean {
  return save !== 'failed'
}

export function flushVault(): boolean {
  if (!cachedVault || !cachedVaultUnsaved) return true
  return accepted(persistVault(cachedVault))
}

export function savedVaultWrites(): number {
  return vaultSaves
}

export function vaultCommittedToDisk(): boolean {
  return vaultCommitted
}

type StoredVault =
  | { kind: 'none' }
  | { kind: 'refused' }
  | { kind: 'failed'; reason: Extract<StoredSessionFailure, { operation: 'load' }>['reason'] }
  | { kind: 'current'; vault: TokenVault }
  | { kind: 'legacy'; vault: TokenVault }

function readStoredVault(): StoredVault {
  let sealed: Buffer
  try {
    sealed = fs.readFileSync(filePath())
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
    return missing ? { kind: 'none' } : { kind: 'failed', reason: 'unreadable' }
  }
  if (isRefusedVault(sealed)) return { kind: 'refused' }
  let opened: string
  try {
    opened = safeStorage.decryptString(sealed)
  } catch {
    return { kind: 'failed', reason: 'undecryptable' }
  }
  try {
    const parsed: unknown = JSON.parse(opened)
    if (isVault(parsed)) return { kind: 'current', vault: parsed }
    const migrated = isLegacyVault(parsed)
      ? migratedVault(parsed)
      : isTokens(parsed)
        ? vaultFor(parsed)
        : null
    return migrated ? { kind: 'legacy', vault: migrated } : { kind: 'failed', reason: 'invalid' }
  } catch {
    return { kind: 'failed', reason: 'invalid' }
  }
}

function loadVault(): TokenVault | null {
  if (cachedVault) return cachedVault
  if (!encryptionAvailable()) return null
  const stored = readStoredVault()
  if (stored.kind === 'none') return null
  if (stored.kind === 'refused') {
    removeVaultFile()
    return null
  }
  if (stored.kind === 'failed') {
    reportStorageFailure({ operation: 'load', reason: stored.reason })
    return null
  }
  if (stored.kind === 'current') cachedVault = stored.vault
  else persistVault(stored.vault)
  reportRestored(stored.kind)
  return stored.vault
}

function holdsToken(vault: TokenVault, workspaceId: string | null): boolean {
  return (
    workspaceId === workspaceIdOf(vault.grant.accessToken) ||
    (workspaceId !== null && workspaceId in vault.workspaceTokens)
  )
}

export function saveGrant(grant: AuthTokens): boolean {
  const current = loadVault()
  const subject = subjectOf(grant.accessToken)
  if (!current || !subject || current.subject !== subject) {
    return accepted(persistVault({ ...vaultFor(grant), ...configuredOrigin() }))
  }
  const previous = current.grant
  const previousAnchor = workspaceIdOf(previous.accessToken)
  if (
    previousAnchor &&
    previousAnchor !== workspaceIdOf(grant.accessToken) &&
    previous.expiresAt > Date.now()
  ) {
    current.workspaceTokens[previousAnchor] = {
      accessToken: previous.accessToken,
      expiresAt: previous.expiresAt
    }
  }
  current.grant = grant
  Object.assign(current, configuredOrigin())
  if (!holdsToken(current, current.activeWorkspaceId))
    current.activeWorkspaceId = workspaceIdOf(grant.accessToken)
  return accepted(persistVault(current))
}

export function loadGrant(): AuthTokens | null {
  return loadVault()?.grant ?? null
}

function configuredOrigin(): GrantOrigin {
  return { issuer: CLOUD_CONFIG.issuer, clientId: CLOUD_CONFIG.clientId }
}

export function loadGrantOrigin(): GrantOrigin | null {
  const vault = loadVault()
  if (!vault) return null
  if (!vault.issuer || !vault.clientId) return configuredOrigin()
  return { issuer: vault.issuer, clientId: vault.clientId }
}

export function loadActiveWorkspaceId(): string | null {
  return loadVault()?.activeWorkspaceId ?? null
}

export function loadWorkspaceToken(workspaceId: string): AuthTokens | null {
  return loadVault()?.workspaceTokens[workspaceId] ?? null
}

export function saveWorkspaceToken(workspaceId: string, tokens: AuthTokens): void {
  const vault = loadVault()
  if (!vault) return
  vault.workspaceTokens[workspaceId] = tokens
  persistVault(vault)
}

export function dropWorkspaceToken(accessToken: string): boolean {
  const vault = loadVault()
  if (!vault) return false
  const entry = Object.entries(vault.workspaceTokens).find(
    ([, tokens]) => tokens.accessToken === accessToken
  )
  if (!entry) return false
  delete vault.workspaceTokens[entry[0]]
  persistVault(vault)
  return true
}

export function saveWorkspaceNames(accessToken: string, workspaces: Workspace[]): void {
  const vault = loadVault()
  const subject = subjectOf(accessToken)
  if (!vault || !subject || vault.subject !== subject) return
  vault.workspaceNames = Object.fromEntries(
    workspaces.map((workspace) => [workspace.id, workspace.name])
  )
  persistVault(vault)
}

export function getCachedWorkspaceName(workspaceId: string): string | null {
  const names = loadVault()?.workspaceNames
  return names && Object.hasOwn(names, workspaceId) ? (names[workspaceId] ?? null) : null
}

export function activateWorkspace(workspaceId: string): boolean {
  const vault = loadVault()
  if (!vault || !holdsToken(vault, workspaceId)) return false
  vault.activeWorkspaceId = workspaceId
  persistVault(vault)
  return true
}

export type GrantReplacement = 'stored' | 'unpersisted' | 'refused'

export function replaceGrant(
  expectedAccessToken: string,
  expectedRefreshToken: string,
  grant: AuthTokens
): GrantReplacement {
  const vault = loadVault()
  if (
    !vault ||
    vault.grant.accessToken !== expectedAccessToken ||
    vault.grant.refreshToken !== expectedRefreshToken ||
    workspaceIdOf(grant.accessToken) !== workspaceIdOf(expectedAccessToken) ||
    subjectOf(grant.accessToken) !== subjectOf(expectedAccessToken)
  ) {
    return 'refused'
  }
  vault.grant = grant
  Object.assign(vault, configuredOrigin())
  return persistVault(vault, 2) === 'saved' ? 'stored' : 'unpersisted'
}

export function endGrant(expectedAccessToken: string): void {
  const vault = loadVault()
  if (!vault || vault.grant.accessToken !== expectedAccessToken) return
  const { refreshToken: _ended, ...grant } = vault.grant
  vault.grant = grant
  persistVault(vault)
}

function refusedVaultPath(): string {
  return path.join(path.dirname(filePath()), REFUSED_VAULT_FILENAME)
}

function digestOf(sealed: Buffer): string {
  return createHash('sha256').update(sealed).digest('hex')
}

function isRefusedVault(sealed: Buffer): boolean {
  const digest = digestOf(sealed)
  if (refusedVault === ANY_VAULT || refusedVault === digest) return true
  const saved = readFileWithRetrySync(refusedVaultPath())
  if (saved.kind === 'unreadable') return true
  if (saved.kind === 'absent') return false
  const refused = saved.data.trim()
  return refused === ANY_VAULT || refused === digest
}

function sealedVaultOnDisk(): Buffer | null | typeof ANY_VAULT {
  try {
    return fs.readFileSync(filePath())
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? null : ANY_VAULT
  }
}

function recordRefusedVault(refused: string): void {
  refusedVault = refused
  const staging = `${refusedVaultPath()}.${randomUUID()}.tmp`
  try {
    writeFileDurablySync(refusedVaultPath(), refused, staging)
  } catch {
    removeQuietly(staging)
  }
}

function syncRefusedVaultDir(): boolean {
  if (process.platform === 'win32') return true
  try {
    const fd = fs.openSync(path.dirname(refusedVaultPath()), 'r')
    try {
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    return true
  } catch {
    return false
  }
}

function forgetRefusedVault(): boolean {
  const staging = `${refusedVaultPath()}.${randomUUID()}.tmp`
  const persisted = fs.existsSync(refusedVaultPath())
  try {
    fs.rmSync(refusedVaultPath(), { force: true })
    if (persisted && !syncRefusedVaultDir()) return false
  } catch {
    try {
      if (writeFileDurablySync(refusedVaultPath(), NO_VAULT, staging) !== 'synced') return false
    } catch {
      removeQuietly(staging)
      return false
    }
  }
  refusedVault = null
  return true
}

function removeVaultFile(): boolean {
  try {
    fs.rmSync(filePath(), { force: true })
  } catch {
    return false
  }
  forgetRefusedVault()
  return true
}

export function clearTokens(): boolean {
  cachedVault = null
  cachedVaultUnsaved = false
  const sealed = sealedVaultOnDisk()
  const removed = removeVaultFile()
  if (!removed && sealed) recordRefusedVault(sealed === ANY_VAULT ? ANY_VAULT : digestOf(sealed))
  removeStagingFiles()
  return removed
}

function revocationsDir(): string {
  return path.join(app.getPath('userData'), REVOCATIONS_DIRNAME)
}

function revocationPath(refreshToken: string): string {
  const name = createHash('sha256').update(refreshToken).digest('hex')
  return path.join(revocationsDir(), `${name}.bin`)
}

function isSavedRevocation(
  v: unknown
): v is Omit<PendingRevocation, 'queuedAt'> & { queuedAt?: number } {
  return (
    isRecord(v) &&
    typeof v.issuer === 'string' &&
    typeof v.clientId === 'string' &&
    typeof v.refreshToken === 'string' &&
    (v.queuedAt === undefined || typeof v.queuedAt === 'number')
  )
}

function writeRevocation(revocation: PendingRevocation): boolean {
  if (!encryptionAvailable()) return false
  const target = revocationPath(revocation.refreshToken)
  try {
    fs.mkdirSync(revocationsDir(), { recursive: true })
    fs.writeFileSync(`${target}.tmp`, safeStorage.encryptString(JSON.stringify(revocation)))
    fs.renameSync(`${target}.tmp`, target)
    return true
  } catch {
    removeQuietly(`${target}.tmp`)
    return false
  }
}

export interface PendingRevocations {
  pending: PendingRevocation[]
  complete: boolean
}

function dropIfOutlived(file: string): boolean {
  try {
    if (fs.statSync(file).mtimeMs + CLOUD_REFRESH_TOKEN_LIFETIME_MS > Date.now()) return false
    fs.rmSync(file, { force: true })
    return true
  } catch {
    return false
  }
}

function readSavedRevocations(): PendingRevocations {
  let names: string[]
  try {
    names = fs.readdirSync(revocationsDir()).filter((name) => name.endsWith('.bin'))
  } catch (error) {
    return { pending: [], complete: (error as NodeJS.ErrnoException).code === 'ENOENT' }
  }
  if (names.length > 0 && !encryptionAvailable()) return { pending: [], complete: false }
  let unreadable = 0
  const pending = names.flatMap((name) => {
    const file = path.join(revocationsDir(), name)
    try {
      const parsed: unknown = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)))
      if (isSavedRevocation(parsed)) {
        const writtenAt = fs.statSync(file).mtimeMs
        return [{ ...parsed, queuedAt: Math.min(parsed.queuedAt ?? writtenAt, writtenAt) }]
      }
    } catch {}
    if (!dropIfOutlived(file)) unreadable += 1
    return []
  })
  return { pending, complete: unreadable === 0 }
}

export function loadPendingRevocations(): PendingRevocations {
  for (const [refreshToken, revocation] of unsavedRevocations) {
    if (writeRevocation(revocation)) unsavedRevocations.delete(refreshToken)
  }
  const saved = readSavedRevocations()
  const savedTokens = new Set(saved.pending.map((entry) => entry.refreshToken))
  const unsaved = [...unsavedRevocations.values()].filter(
    (entry) => !savedTokens.has(entry.refreshToken)
  )
  return { pending: [...saved.pending, ...unsaved], complete: saved.complete }
}

export function addPendingRevocation(revocation: PendingRevocation): boolean {
  const saved = writeRevocation(revocation)
  if (!saved) unsavedRevocations.set(revocation.refreshToken, revocation)
  return saved
}

export function removePendingRevocation(refreshToken: string): boolean {
  unsavedRevocations.delete(refreshToken)
  removeQuietly(`${revocationPath(refreshToken)}.tmp`)
  try {
    fs.rmSync(revocationPath(refreshToken), { force: true })
    return true
  } catch {
    return false
  }
}

function removeQuietly(file: string): void {
  try {
    fs.rmSync(file, { force: true })
  } catch {}
}

function activeToken(vault: TokenVault): string | null {
  const active = vault.activeWorkspaceId
  if (active === workspaceIdOf(vault.grant.accessToken)) return vault.grant.accessToken
  return (active && vault.workspaceTokens[active]?.accessToken) || null
}

export function getAuthStatus(): AuthStatus {
  const vault = loadVault()
  if (!vault) return { signedIn: false }
  const token = activeToken(vault)
  const status: AuthStatus = token
    ? statusFromAccessToken(token)
    : {
        signedIn: true,
        email: statusFromAccessToken(vault.grant.accessToken).email,
        workspaceId: vault.activeWorkspaceId ?? undefined
      }
  const workspaceName = status.workspaceId ? vault.workspaceNames?.[status.workspaceId] : undefined
  return workspaceName ? { ...status, workspaceName } : status
}

export function _resetForTest(): void {
  cachedVault = null
  cachedVaultUnsaved = false
  unsavedRevocations.clear()
  authFilePath = null
  secureStorageUnavailable = false
  reportedStoredSessions.clear()
  storedSessionSaveFailures.clear()
  vaultSaves = 0
  refusedVault = null
}
