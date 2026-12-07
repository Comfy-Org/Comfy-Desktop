<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Search } from '@lucide/vue'
import { CURATED_CUSTOM_NODES } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeSearchResult } from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'
import { useCustomNodeSearch } from '../composables/useCustomNodeSearch'
import { SECTION_TITLE_CLASS } from '../lib/sectionTitle'
import InstallCustomNodesLinks from './InstallCustomNodesLinks.vue'
import InstallCustomNodesRegistryList from './InstallCustomNodesRegistryList.vue'
import BaseInput from './ui/BaseInput.vue'

type RegistryRow = Pick<CustomNodeSearchResult, 'id' | 'name' | 'description'> &
  Partial<Pick<CustomNodeSearchResult, 'downloads' | 'flagged'>>

type RegistryDetails = Record<string, CustomNodeSearchResult>

const props = withDefaults(
  defineProps<{ modelValue: CustomNodeChoice[]; details?: RegistryDetails }>(),
  { details: () => ({}) }
)

const emit = defineEmits<{
  'update:modelValue': [value: CustomNodeChoice[]]
  'update:details': [value: RegistryDetails]
}>()

const { t } = useI18n()

const query = ref('')
const { results, state: searchState, trimmedQuery, active: searching } = useCustomNodeSearch(query)

const popularRows = computed<RegistryRow[]>(() => {
  const curated: RegistryRow[] = CURATED_CUSTOM_NODES.map((node) => ({
    id: node.id,
    name: node.name,
    description: t(node.descriptionKey),
    flagged: props.details[node.id]?.flagged
  }))
  const curatedIds = new Set(curated.map((row) => row.id))
  const pickedFromSearch = props.modelValue.flatMap((choice): RegistryRow[] =>
    choice.kind === 'registry' && !curatedIds.has(choice.id)
      ? [{ description: '', ...props.details[choice.id], id: choice.id, name: choice.name }]
      : []
  )
  return [...curated, ...pickedFromSearch]
})

function refreshDetails(choices: CustomNodeChoice[], received: CustomNodeSearchResult[]): void {
  const byId = new Map(received.map((result) => [result.id, result]))
  const freshDetails = choices.flatMap((choice) => {
    const result = choice.kind === 'registry' ? byId.get(choice.id) : undefined
    return result ? [[result.id, { ...result }] as const] : []
  })
  if (freshDetails.length > 0) {
    emit('update:details', { ...props.details, ...Object.fromEntries(freshDetails) })
  }
}

watch(results, (received) => refreshDetails(props.modelValue, received))

function updateChoices(next: CustomNodeChoice[]): void {
  refreshDetails(next, results.value)
  emit('update:modelValue', next)
}

const rows = computed<RegistryRow[]>(() => (searching.value ? results.value : popularRows.value))

const searchStatus = computed(() => {
  if (!searching.value) return null
  if (searchState.value === 'failed') {
    return { role: 'alert', text: t('newInstall.customNodes.searchFailed') }
  }
  if (searchState.value !== 'done') {
    return { role: 'status', text: t('newInstall.customNodes.searching') }
  }
  if (rows.value.length === 0) {
    return {
      role: 'status',
      text: t('newInstall.customNodes.noResults', { query: trimmedQuery.value })
    }
  }
  return null
})
</script>

<template>
  <div class="install-custom-nodes-picker mt-3 flex min-h-0 flex-col">
    <section
      class="flex flex-col rounded-[14px] bg-white/5 p-5"
      :aria-label="t('newInstall.customNodes.title')"
      data-testid="install-custom-nodes-body"
    >
      <BaseInput
        v-model="query"
        class="mb-5 h-[34px] [&_input]:text-[13px]"
        type="search"
        :placeholder="t('newInstall.customNodes.searchPlaceholder')"
        :aria-label="t('newInstall.customNodes.searchPlaceholder')"
        data-testid="install-custom-node-search"
      >
        <template #leading><Search :size="14" aria-hidden="true" /></template>
      </BaseInput>
      <h3
        id="install-custom-nodes-popular"
        :class="['m-0 mb-3', SECTION_TITLE_CLASS]"
        data-testid="install-custom-nodes-popular"
      >
        {{ searching ? t('newInstall.customNodes.results') : t('newInstall.customNodes.popular') }}
      </h3>
      <p
        v-if="searchStatus"
        class="m-0 text-[13px]/4 text-subtle-foreground"
        :role="searchStatus.role"
        data-testid="install-custom-node-search-status"
      >
        {{ searchStatus.text }}
      </p>
      <InstallCustomNodesRegistryList
        v-else
        :rows="rows"
        :choices="modelValue"
        labelled-by="install-custom-nodes-popular"
        @update:choices="updateChoices"
      />

      <InstallCustomNodesLinks
        :choices="modelValue"
        @update:choices="emit('update:modelValue', $event)"
      />
    </section>

    <p class="m-0 mt-3 px-1 text-xs/[15px] text-subtle-foreground">
      {{ t('newInstall.customNodes.managerNote') }}
    </p>
  </div>
</template>
