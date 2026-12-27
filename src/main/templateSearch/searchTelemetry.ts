import { TEMPLATE_SEARCH_EVENTS } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import * as telemetry from '../lib/telemetry'
import type { BundleDownload } from './bundles'
import type { StartAttempt } from './service'

function send(eventName: string, properties: telemetry.TelemetryContext): void {
  try {
    telemetry.capture(eventName, properties)
  } catch {
    return
  }
}

export function reportStartAttempt(attempt: StartAttempt): void {
  if (attempt.result === 'aborted') return
  const eventName =
    attempt.result === 'ready'
      ? TEMPLATE_SEARCH_EVENTS.processStarted
      : TEMPLATE_SEARCH_EVENTS.processStartFailed
  send(eventName, {
    result: attempt.result,
    start_ms: attempt.startMs,
    bundle_version: attempt.bundleVersion,
    snapshot_id: attempt.snapshotId,
    is_verified: attempt.verified
  })
}

export function reportBundleDownload(download: BundleDownload): void {
  if (download.result === 'up_to_date') return
  if (download.result === 'completed') {
    send(TEMPLATE_SEARCH_EVENTS.bundleDownloaded, {
      result: download.result,
      size_bytes: download.bytes,
      duration_ms: download.durationMs,
      trigger: download.trigger,
      bundle_version: download.version,
      snapshot_id: download.snapshotId,
      used_mirror: download.usedMirror
    })
    return
  }
  send(TEMPLATE_SEARCH_EVENTS.bundleDownloadFailed, {
    result: download.result,
    size_bytes: download.bytes,
    duration_ms: download.durationMs,
    trigger: download.trigger,
    bundle_version: download.version,
    snapshot_id: download.snapshotId,
    used_mirror: download.usedMirror,
    has_cached_bundle: download.hasCachedBundle === true,
    ...(download.failureReason ? { failure_reason: download.failureReason } : {})
  })
}

export function emitTemplateSearchTelemetry(
  eventName: string,
  properties: telemetry.TelemetryContext
): void {
  send(eventName, properties)
}
