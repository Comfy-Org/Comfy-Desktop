import { createHash } from 'node:crypto'
import type { UnsupportedModelReason } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { BuildDraft } from '../comfybuilder/types'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import type { InstallModelEntry } from '../lib/installModelList'

const SEARCH_LIMIT = 12

interface FileChoice extends InstallModelEntry {
  id: string
}

interface HashedFile extends FileChoice {
  sha256: string
}

type Approval = { action: 'cancel' } | { action: 'continue'; uploadIds: string[] }

type SearchState = 'idle' | 'finished' | 'skipped' | 'failed'

interface SearchBudget {
  attemptedNames: string[]
  remaining: number
  beforeUpload: SearchState
}

interface Match {
  id: string
  sourceUri: string
}

interface Uploaded {
  id: string
  blobId: string
}

interface VerifiedMatch extends Match {
  sha256: string
}

interface NameCandidate extends VerifiedMatch {
  sizeBytes: number
}

export type DraftModel = { type: string; filename: string } & (
  { sourceUri: string; sha256: string } | { blobId: string }
)

export type ModelCheck = {
  pass: 'catalog' | 'fingerprint' | 'web'
  name: string
  result: 'verified' | 'different' | 'unknown'
  settled: boolean
}

export interface ByteRange {
  start: number
  end: number
}

export interface UploadPiece {
  partNumber: number
  offsetBytes: number
  sizeBytes: number
  uploadUrl: string
}

interface ModelJobs {
  onCheck?: (check: ModelCheck) => Promise<void>
  searchAvailable?: () => boolean
  maxModels?: number
  matchNames: (files: Pick<FileChoice, 'id' | 'name'>[]) => Promise<NameCandidate[]>
  knownSha256?: (id: string) => string | undefined
  checkFile: (id: string, signal: AbortSignal) => Promise<void>
  read: (id: string, signal: AbortSignal, range?: ByteRange) => AsyncIterable<Uint8Array>
  progress: (id: string, stage: 'hash' | 'upload', done: number, total: number) => void
  matchHashes: (files: HashedFile[]) => Promise<Match[]>
  findUploaded?: (files: HashedFile[]) => Promise<Uploaded[]>
  approve: (files: FileChoice[], budget: SearchBudget) => Promise<Approval>
  skipSearch?: AbortSignal
  createBlob: (request: {
    kind: 'model'
    filename: string
    sha256: string
    sizeBytes: number
    reuse: true
  }) => Promise<{ blobId: string; deduplicated: boolean; parts?: UploadPiece[] }>
  upload: (
    file: HashedFile,
    destination: { blobId: string; parts: UploadPiece[] },
    signal: AbortSignal,
    progress: (done: number) => void
  ) => Promise<void>
  search: (names: string[], signal: AbortSignal) => Promise<void>
}

function selected<T extends FileChoice>(files: T[], ids: string[]): T[] {
  const wanted = new Set(ids)
  const result = files.filter((file) => wanted.has(file.id))
  const found = new Set(result.map((file) => file.id))
  if (wanted.size !== ids.length || found.size !== ids.length || result.length !== ids.length) {
    throw new Error('The model selection changed.')
  }
  return result
}

async function hashFile(
  file: FileChoice,
  jobs: ModelJobs,
  signal: AbortSignal
): Promise<HashedFile> {
  const hash = createHash('sha256')
  let done = 0
  jobs.progress(file.id, 'hash', 0, file.size)
  for await (const chunk of jobs.read(file.id, signal)) {
    signal.throwIfAborted()
    done += chunk.byteLength
    if (done > file.size) throw new Error('Model size changed.')
    hash.update(chunk)
    jobs.progress(file.id, 'hash', done, file.size)
  }
  if (done !== file.size || !done) throw new Error('Model size changed.')
  return { ...file, sha256: hash.digest('hex') }
}

async function unmatched<T extends HashedFile>(
  files: T[],
  batchSize: number,
  match: (batch: T[]) => Promise<Match[]>,
  matches: VerifiedMatch[],
  signal: AbortSignal,
  onCheck?: ModelJobs['onCheck'],
  laterCheck: (file: T) => boolean = () => false
): Promise<T[]> {
  const remaining: T[] = []
  for (let start = 0; start < files.length; start += batchSize) {
    signal.throwIfAborted()
    const batch = files.slice(start, start + batchSize)
    const answers = await match(batch)
    signal.throwIfAborted()
    const matched = new Set(
      selected(
        batch,
        answers.map((answer) => answer.id)
      )
    )
    const byId = new Map(batch.map((file) => [file.id, file.sha256]))
    for (const answer of answers) matches.push({ ...answer, sha256: byId.get(answer.id)! })
    for (const file of batch) {
      signal.throwIfAborted()
      const verified = matched.has(file)
      if (!verified) remaining.push(file)
      const settled = verified || !laterCheck(file)
      await onCheck?.({
        pass: 'fingerprint',
        name: file.folder + '/' + file.name,
        result: verified ? 'verified' : 'unknown',
        settled
      })
    }
  }
  return remaining
}

function basename(file: FileChoice): string {
  return file.name.split(/[\\/]/).at(-1) ?? ''
}

function lookupFile(file: HashedFile): HashedFile {
  const { id, folder, size, sha256 } = file
  return { id, folder, name: basename(file), size, sha256 }
}

async function unresolvedByName(
  files: FileChoice[],
  jobs: ModelJobs,
  matches: VerifiedMatch[],
  signal: AbortSignal
): Promise<HashedFile[]> {
  const remaining: HashedFile[] = []
  for (let start = 0; start < files.length; start += 32) {
    signal.throwIfAborted()
    const batch = files.slice(start, start + 32)
    const candidates = await jobs.matchNames(
      batch.map((file) => ({ id: file.id, name: basename(file) }))
    )
    signal.throwIfAborted()
    selected(
      batch,
      candidates.map((candidate) => candidate.id)
    )
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
    for (const file of batch) {
      signal.throwIfAborted()
      const known = jobs.knownSha256?.(file.id)
      const local =
        known && /^[a-f0-9]{64}$/i.test(known)
          ? { ...file, sha256: known.toLowerCase() }
          : await hashFile(file, jobs, signal)
      const candidate = byId.get(file.id)
      const verified =
        candidate?.sourceUri &&
        candidate.sizeBytes === file.size &&
        candidate.sha256?.toLowerCase() === local.sha256
      if (verified) {
        matches.push({ id: file.id, sourceUri: candidate.sourceUri, sha256: local.sha256 })
      } else {
        remaining.push(local)
      }
      await jobs.onCheck?.({
        pass: 'catalog',
        name: file.folder + '/' + file.name,
        result: verified ? 'verified' : candidate ? 'different' : 'unknown',
        settled: Boolean(verified)
      })
    }
  }
  return remaining
}

async function uploadApproved(file: HashedFile, jobs: ModelJobs, signal: AbortSignal) {
  signal.throwIfAborted()
  const progress = (done: number) => jobs.progress(file.id, 'upload', done, file.size)
  progress(0)
  await jobs.checkFile(file.id, signal)
  signal.throwIfAborted()
  const blob = await jobs.createBlob({
    kind: 'model',
    filename: basename(file),
    sha256: file.sha256,
    sizeBytes: file.size,
    reuse: true
  })
  signal.throwIfAborted()
  if (!blob.blobId) throw new Error('Missing upload ID.')
  if (blob.deduplicated === false && blob.parts) {
    const { blobId, parts } = blob
    await jobs.upload(lookupFile(file), { blobId, parts }, signal, progress)
  } else if (blob.deduplicated !== true) {
    throw new Error('Missing upload destination.')
  }
  signal.throwIfAborted()
  progress(file.size)
  return { id: file.id, blobId: blob.blobId }
}

function searchableFilename(name: string): boolean {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return false
  const stem = name.replace(/\.[^.]*$/, '').toLowerCase()
  return !['none', 'null', 'undefined'].includes(stem) && !stem.includes('placeholder')
}

function searchNames(files: FileChoice[]): string[] {
  const names = new Set<string>()
  for (const file of [...files].sort((a, b) => b.size - a.size)) {
    if (names.size >= SEARCH_LIMIT) break
    const name = basename(file)
    if (searchableFilename(name)) names.add(name)
  }
  return [...names]
}

async function searchFiles(
  files: HashedFile[],
  names: string[],
  jobs: ModelJobs,
  matches: VerifiedMatch[],
  signal: AbortSignal
): Promise<HashedFile[]> {
  signal.throwIfAborted()
  await jobs.search(names, signal)
  signal.throwIfAborted()
  const targets = files.filter((file) => names.includes(basename(file)))
  await unmatched(targets, 64, (batch) => jobs.matchHashes(batch.map(lookupFile)), matches, signal)
  signal.throwIfAborted()
  const found = new Set(matches.map((match) => match.id))
  return files.filter((file) => !found.has(file.id))
}

async function runSearch(
  files: HashedFile[],
  names: string[],
  jobs: ModelJobs,
  matches: VerifiedMatch[],
  signal: AbortSignal,
  skip?: AbortSignal
): Promise<{ files: HashedFile[]; state: SearchState }> {
  signal.throwIfAborted()
  if (!names.length) return { files, state: 'idle' }
  if (skip?.aborted) return { files, state: 'skipped' }
  const searchSignal = skip ? AbortSignal.any([signal, skip]) : signal
  const skipped = Promise.withResolvers<HashedFile[]>()
  const stop = () => skipped.resolve(files)
  searchSignal.addEventListener('abort', stop, { once: true })
  try {
    const checked: VerifiedMatch[] = []
    const remaining = await Promise.race([
      searchFiles(files, names, jobs, checked, searchSignal),
      skipped.promise
    ])
    signal.throwIfAborted()
    if (skip?.aborted) return { files, state: 'skipped' }
    matches.push(...checked)
    return { files: remaining, state: 'finished' }
  } catch {
    signal.throwIfAborted()
    return { files, state: skip?.aborted ? 'skipped' : 'failed' }
  } finally {
    searchSignal.removeEventListener('abort', stop)
  }
}

function validModelFilename(name: string): boolean {
  return (
    name.length > 0 &&
    Buffer.byteLength(name) <= 200 &&
    !name.includes('..') &&
    !/^[. -]| $|[/\\:*?"<>|\p{Cc}\p{Cf}\p{Cs}]|[^\S ]/u.test(name)
  )
}

function validTopFolder(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/.test(name)
}

function validSubfolder(name: string): boolean {
  return /^[a-zA-Z0-9]([a-zA-Z0-9_. -]{0,253}[a-zA-Z0-9_.-])?$/.test(name)
}

function validFolderNames(type: string): boolean {
  const [top = '', ...subfolders] = type.split('/')
  return validTopFolder(top) && subfolders.every(validSubfolder)
}

function validModelSize(size: number): boolean {
  return Number.isSafeInteger(size) && size > 0
}

function modelPath(file: InstallModelEntry) {
  const parts = file.name.split(/[\\/]/)
  const filename = parts.pop() ?? ''
  return { type: [file.folder, ...parts].join('/'), filename }
}

function modelDestination(file: InstallModelEntry) {
  const { type, filename } = modelPath(file)
  if (
    !validModelSize(file.size) ||
    !validModelFilename(filename) ||
    type.length > 255 ||
    /^(configs|custom_nodes)(\/|$)/i.test(type) ||
    !validFolderNames(type) ||
    type
      .split('/')
      .some(
        (part) => part.endsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(\.|$)/i.test(part)
      )
  )
    return null
  return { type, filename }
}

function destination(file: FileChoice) {
  const target = modelDestination(file)
  if (!target) throw new Error('Unsupported model destination.')
  return target
}

export function unsupportedModelReason(
  file: InstallModelEntry
): UnsupportedModelReason | undefined {
  if (modelDestination(file)) return undefined
  if (!validModelSize(file.size)) return 'other'
  const { type, filename } = modelPath(file)
  if (!validFolderNames(type)) return 'folder-name'
  return validModelFilename(filename) ? 'other' : 'file-name'
}

export function modelPickerOptions(inventory: readonly InstallModelEntry[]) {
  return inventory.map(({ folder, name, size }, index) => {
    const file = { id: String(index), folder, name, size }
    return { ...file, unsupported: !modelDestination(file) }
  })
}

function draftModels(
  files: FileChoice[],
  matches: VerifiedMatch[],
  uploaded: Uploaded[]
): DraftModel[] {
  const chosen = new Map(files.map((file) => [file.id, destination(file)]))
  return [
    ...matches.map(({ id, sourceUri, sha256 }) => ({ ...chosen.get(id)!, sourceUri, sha256 })),
    ...uploaded.map(({ id, blobId }) => ({ ...chosen.get(id)!, blobId }))
  ]
}

export async function deployModels(
  inventory: FileChoice[],
  choice: { ids: string[] },
  jobs: ModelJobs,
  signal: AbortSignal
) {
  const files = selected(inventory, choice.ids)
  if (files.length > (jobs.maxModels ?? 512)) throw new Error('Too many selected models.')
  const destinations = new Set(
    files.map((file) => {
      const { type, filename } = destination(file)
      return (type + '/' + filename).toLowerCase()
    })
  )
  if (destinations.size !== files.length)
    throw new Error('Two models would use the same destination.')
  const matches: VerifiedMatch[] = []
  const available = () => jobs.searchAvailable?.() === true
  const awaitingSearch = new Set<HashedFile>()
  const hashed = await unresolvedByName(files, jobs, matches, signal)
  const hashMisses = await unmatched(
    hashed,
    64,
    (batch) => jobs.matchHashes(batch.map(lookupFile)),
    matches,
    signal,
    jobs.onCheck,
    (file) => {
      const searchable =
        available() && !jobs.skipSearch?.aborted && searchableFilename(basename(file))
      if (searchable) awaitingSearch.add(file)
      return searchable
    }
  )
  signal.throwIfAborted()
  const uploaded: Uploaded[] = hashMisses.length
    ? [...((await jobs.findUploaded?.(hashMisses.map(lookupFile))) ?? [])]
    : []
  signal.throwIfAborted()
  const held = new Set(
    selected(
      hashMisses,
      uploaded.map(({ id }) => id)
    )
  )
  for (const file of held) {
    awaitingSearch.delete(file)
    await jobs.onCheck?.({
      pass: 'fingerprint',
      name: file.folder + '/' + file.name,
      result: 'verified',
      settled: true
    })
  }
  const absent = hashMisses.filter((file) => !held.has(file))
  async function settle(targets: HashedFile[], pass: ModelCheck['pass']) {
    const found = new Set(matches.map(({ id }) => id))
    for (const file of targets) {
      signal.throwIfAborted()
      if (!awaitingSearch.delete(file)) continue
      await jobs.onCheck?.({
        pass,
        name: file.folder + '/' + file.name,
        result: found.has(file.id) ? 'verified' : 'unknown',
        settled: true
      })
    }
  }
  const names = available() && !jobs.skipSearch?.aborted ? searchNames(absent) : []
  await settle(
    absent.filter((file) => !names.includes(basename(file))),
    'fingerprint'
  )
  for (const file of absent) if (names.includes(basename(file))) awaitingSearch.add(file)
  const online = await runSearch(absent, names, jobs, matches, signal, jobs.skipSearch)
  await settle(absent, 'web')
  const unresolved = online.files
  signal.throwIfAborted()
  if (!unresolved.length) {
    return {
      matches,
      uploaded,
      leftOut: [],
      search: online.state,
      resolvedModels: draftModels(files, matches, uploaded)
    }
  }
  const approval = await jobs.approve(
    unresolved.map(({ id, folder, name, size }) => ({ id, folder, name, size })),
    {
      attemptedNames: [...names],
      remaining: available() ? SEARCH_LIMIT - names.length : 0,
      beforeUpload: online.state
    }
  )
  signal.throwIfAborted()
  if (approval.action !== 'continue') return null

  const accepted = new Set(selected(unresolved, approval.uploadIds))
  for (const file of accepted) uploaded.push(await uploadApproved(file, jobs, signal))
  const leftOut = unresolved.filter((file) => !accepted.has(file))
  signal.throwIfAborted()
  return {
    matches,
    uploaded,
    resolvedModels: draftModels(files, matches, uploaded),
    leftOut: leftOut.map((file) => file.id),
    search: online.state
  }
}

export async function deployModelDraft(
  snapshot: SnapshotUploadEnvelope,
  choice: Parameters<typeof deployModels>[1],
  jobs: ModelJobs & {
    saveDraft(snapshot: SnapshotUploadEnvelope, models: DraftModel[]): Promise<BuildDraft>
  },
  signal: AbortSignal
) {
  const result = await deployModels(modelPickerOptions(snapshot.models), choice, jobs, signal)
  if (!result) return null
  signal.throwIfAborted()
  for (const { id } of [...result.matches, ...result.uploaded]) {
    await jobs.checkFile(id, signal)
  }
  signal.throwIfAborted()
  const draft = await jobs.saveDraft(snapshot, result.resolvedModels)
  return { draft, leftOut: result.leftOut, search: result.search }
}
