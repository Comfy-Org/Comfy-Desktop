import type {
  PopupDownloadEntry,
  PopupDownloadsState
} from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'

function newestFirst(a: PopupDownloadEntry, b: PopupDownloadEntry): number {
  return (b.createdAt ?? 0) - (a.createdAt ?? 0)
}

export function orderedDownloads({ active, recent }: PopupDownloadsState): PopupDownloadEntry[] {
  const history = [...recent].sort(
    (a, b) => Number(b.status === 'error') - Number(a.status === 'error') || newestFirst(a, b)
  )
  return [...active].sort(newestFirst).concat(history)
}
