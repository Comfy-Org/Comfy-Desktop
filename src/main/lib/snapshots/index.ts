export type {
  RestoreMode,
  Snapshot,
  SnapshotEntry,
  SnapshotExportEnvelope,
  SnapshotUploadEnvelope,
  SnapshotDiff,
  SnapshotDiffSummary,
  SnapshotSummary,
  SnapshotDetailData,
  SnapshotDiffData,
  RestoreResult,
  RestoreRevertOutcome,
  NodeRestoreResult
} from './types'

export {
  formatSnapshotVersion,
  resolveSnapshotVersion,
  diffSnapshots,
  diffAgainstCurrent
} from './diff'

export {
  captureSnapshotIfChanged,
  deleteSnapshot,
  getSnapshotCount,
  listSnapshots,
  loadSnapshot,
  saveSnapshot,
  statesMatch,
  ensureCurrentSnapshotOnTop,
  deduplicatePreUpdateSnapshot,
  pruneAutoSnapshots,
  snapshotsDir
} from './store'

export {
  buildExportEnvelope,
  buildUploadEnvelope,
  validateExportEnvelope,
  importSnapshots,
  stageSnapshotEnvelope,
  loadStagedSnapshotEnvelope,
  releaseStagedSnapshotEnvelope
} from './exportImport'

export {
  restoreComfyUIVersion,
  buildPostRestoreState,
  frozenSnapshotInstallOverrides,
  restorePipPackages,
  restoreCustomNodes,
  repairNodeRequirements,
  protectedPackageDrift,
  describePackageRevert,
  preexistingOnDisk
} from './restore'
export type { RequirementsRepairResult, ProtectedDriftEntry } from './restore'

export { getSnapshotListData, getSnapshotDetailData, getSnapshotDiffVsPrevious } from './tabData'
