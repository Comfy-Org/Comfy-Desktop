import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeSearchResult } from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'
import { hostCustomNodeSearch } from '../lib/customNodeSearch'

export type InstallWizardView = 'summary' | 'change' | 'customNodes'

const MODAL_SELECTOR = '[data-testid="new-build-modal"]'

function copyChoices(choices: CustomNodeChoice[]): CustomNodeChoice[] {
  return choices.map((choice) => ({ ...choice }))
}

export function useInstallCustomNodes(view: Ref<InstallWizardView>, offered: () => boolean) {
  const customNodeChoices = ref<CustomNodeChoice[]>([])
  const customNodeDraft = ref<CustomNodeChoice[]>([])
  const customNodeDetails = ref<Record<string, CustomNodeSearchResult>>({})
  const customNodesHeight = ref<number | undefined>(undefined)
  const offersCustomNodes = computed(() => hostCustomNodeSearch() !== null && offered())

  function openCustomNodes(): void {
    customNodesHeight.value =
      document.querySelector<HTMLElement>(MODAL_SELECTOR)?.offsetHeight || undefined
    customNodeDraft.value = copyChoices(customNodeChoices.value)
    view.value = 'customNodes'
  }

  function saveCustomNodes(): void {
    customNodeChoices.value = customNodeDraft.value
    view.value = 'summary'
  }

  function discardCustomNodes(): void {
    view.value = 'summary'
  }

  function resetCustomNodes(): void {
    customNodeChoices.value = []
    customNodeDraft.value = []
    customNodeDetails.value = {}
  }

  function customNodeInstallFields(): { customNodes?: CustomNodeChoice[] } {
    if (!offersCustomNodes.value || customNodeChoices.value.length === 0) return {}
    return { customNodes: copyChoices(customNodeChoices.value) }
  }

  return {
    customNodeChoices,
    customNodeDraft,
    customNodeDetails,
    customNodesHeight,
    offersCustomNodes,
    openCustomNodes,
    saveCustomNodes,
    discardCustomNodes,
    resetCustomNodes,
    customNodeInstallFields
  }
}
