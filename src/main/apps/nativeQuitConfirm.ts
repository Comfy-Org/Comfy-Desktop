export interface NativeQuitConfirmSources {
  quitInProgress: () => boolean
  runningAppCount: () => number
  confirmStopsAppRuns: () => boolean
  downloadingTemplates: () => boolean
  confirmStopsTemplateDownloads: () => boolean
  getReadyToExit: () => boolean
  tearDown: () => void
}

export function createNativeQuitConfirm(
  sources: NativeQuitConfirmSources
): (event: { preventDefault: () => void }) => boolean {
  function personAgrees(): boolean {
    if (sources.runningAppCount() > 0) return sources.confirmStopsAppRuns()
    return !sources.downloadingTemplates() || sources.confirmStopsTemplateDownloads()
  }

  return (event) => {
    if (sources.quitInProgress()) return true
    if (!personAgrees() || !sources.getReadyToExit()) {
      event.preventDefault()
      return false
    }
    sources.tearDown()
    return true
  }
}
