import '@renderer/panel/main'
import { watch } from 'vue'
import { useDialogs } from '@renderer/composables/useDialogs'
import { useModal } from '@renderer/composables/useModal'

declare global {
  interface Window {
    desktopPanelHost: { setNativeDialogOpen(open: boolean): void }
  }
}

const { state: dialog } = useDialogs()
const { state: modal } = useModal()

watch(
  () => dialog.open || modal.visible,
  (open) => window.desktopPanelHost.setNativeDialogOpen(open),
  { immediate: true }
)
