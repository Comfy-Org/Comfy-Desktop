<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { watchDebounced } from '@vueuse/core'
import { Link2, Plus, Search, TriangleAlert, X } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import Checkbox from '@comfyorg/design-system/checkbox/Checkbox'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import {
  CURATED_CUSTOM_NODES,
  MAX_CUSTOM_NODE_CHOICES,
  customNodeChoiceKey,
  parseCustomNodeGitUrl,
  type CustomNodeChoice
} from '../../../shared/customNodeChoices'
import {
  CUSTOM_NODE_SEARCH_MIN_CHARS,
  type CustomNodeSearchResult
} from '../../../shared/customNodeSearch'
import { SECTION_TITLE_CLASS } from '../lib/sectionTitle'
import BaseInput from './ui/BaseInput.vue'
import Tooltip from './ui/Tooltip.vue'

const props = defineProps<{ modelValue: CustomNodeChoice[] }>()

const emit = defineEmits<{
  'update:modelValue': [value: CustomNodeChoice[]]
}>()

const { t, locale } = useI18n()

interface RegistryRow {
  id: string
  name: string
  description: string
  downloads?: number
  flagged?: boolean
}

const SEARCH_DEBOUNCE_MS = 250

const query = ref('')
const results = ref<CustomNodeSearchResult[]>([])
const searchState = ref<'idle' | 'searching' | 'done' | 'failed'>('idle')
let searchRun = 0

const trimmedQuery = computed(() => query.value.trim())
const searching = computed(() => trimmedQuery.value.length >= CUSTOM_NODE_SEARCH_MIN_CHARS)

watchDebounced(
  trimmedQuery,
  async (value) => {
    const run = ++searchRun
    if (value.length < CUSTOM_NODE_SEARCH_MIN_CHARS) {
      results.value = []
      searchState.value = 'idle'
      return
    }
    searchState.value = 'searching'
    try {
      const found = await window.api.searchCustomNodes(value)
      if (run !== searchRun) return
      results.value = found
      searchState.value = 'done'
    } catch {
      if (run !== searchRun) return
      results.value = []
      searchState.value = 'failed'
    }
  },
  { debounce: SEARCH_DEBOUNCE_MS }
)

const popularRows = computed<RegistryRow[]>(() => {
  const curated: RegistryRow[] = CURATED_CUSTOM_NODES.map((node) => ({
    id: node.id,
    name: node.name,
    description: t(node.descriptionKey)
  }))
  const curatedIds = new Set(curated.map((row) => row.id))
  const pickedFromSearch: RegistryRow[] = props.modelValue
    .filter(
      (choice): choice is Extract<CustomNodeChoice, { kind: 'registry' }> =>
        choice.kind === 'registry' && !curatedIds.has(choice.id)
    )
    .map((choice) => ({ id: choice.id, name: choice.name, description: '' }))
  return [...curated, ...pickedFromSearch]
})

const rows = computed<RegistryRow[]>(() => (searching.value ? results.value : popularRows.value))

const downloadsFormat = computed(
  () => new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 })
)

const linkDraft = ref('')
const linkError = ref('')
const linkFormOpen = ref(props.modelValue.length === 0)

async function openLinkForm(): Promise<void> {
  linkFormOpen.value = true
  await nextTick()
  document.getElementById('install-custom-node-link')?.focus()
}

function closeLinkForm(): void {
  if (linkDraft.value.trim()) return
  linkFormOpen.value = false
  linkError.value = ''
}

const selectedKeys = computed(() => new Set(props.modelValue.map(customNodeChoiceKey)))
const linkChoices = computed(() =>
  props.modelValue.filter(
    (choice): choice is Extract<CustomNodeChoice, { kind: 'git' }> => choice.kind === 'git'
  )
)
const atLimit = computed(() => props.modelValue.length >= MAX_CUSTOM_NODE_CHOICES)

function isPicked(id: string): boolean {
  return selectedKeys.value.has(customNodeChoiceKey({ kind: 'registry', id, name: id }))
}

function toggleRegistry(id: string, name: string, picked: boolean): void {
  const choice: CustomNodeChoice = { kind: 'registry', id, name }
  const key = customNodeChoiceKey(choice)
  const rest = props.modelValue.filter((item) => customNodeChoiceKey(item) !== key)
  emit('update:modelValue', picked && !atLimit.value ? [...rest, choice] : rest)
}

function addLink(): void {
  const parsed = parseCustomNodeGitUrl(linkDraft.value)
  if (!parsed) {
    linkError.value = t('newInstall.customNodes.linkInvalid')
    return
  }
  const choice: CustomNodeChoice = { kind: 'git', ...parsed }
  if (selectedKeys.value.has(customNodeChoiceKey(choice))) {
    linkError.value = t('newInstall.customNodes.linkDuplicate')
    return
  }
  if (atLimit.value) {
    linkError.value = t('newInstall.customNodes.limit', { count: MAX_CUSTOM_NODE_CHOICES })
    return
  }
  emit('update:modelValue', [...props.modelValue, choice])
  linkDraft.value = ''
  linkError.value = ''
}

function removeLink(url: string): void {
  emit(
    'update:modelValue',
    props.modelValue.filter((item) => item.kind !== 'git' || item.url !== url)
  )
}

function onLinkInput(value: string): void {
  linkDraft.value = value
  linkError.value = ''
}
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
        v-if="searching && searchState !== 'done'"
        class="m-0 text-[13px]/4 text-subtle-foreground"
        :role="searchState === 'failed' ? 'alert' : 'status'"
        data-testid="install-custom-node-search-status"
      >
        {{
          searchState === 'failed'
            ? t('newInstall.customNodes.searchFailed')
            : t('newInstall.customNodes.searching')
        }}
      </p>
      <p
        v-else-if="searching && rows.length === 0"
        class="m-0 text-[13px]/4 text-subtle-foreground"
        role="status"
        data-testid="install-custom-node-search-status"
      >
        {{ t('newInstall.customNodes.noResults', { query: trimmedQuery }) }}
      </p>
      <ul
        v-else
        class="m-0 flex list-none flex-col gap-2.5 p-0"
        aria-labelledby="install-custom-nodes-popular"
      >
        <li v-for="node in rows" :key="node.id" class="flex items-start gap-3">
          <label
            class="flex min-w-0 flex-auto cursor-pointer items-start gap-2.5 text-[13px]/4"
            :data-testid="`install-custom-node-${node.id}`"
          >
            <Checkbox
              :model-value="isPicked(node.id)"
              class="mt-px size-4 shrink-0 rounded-[4px] border-0 bg-white/6 text-[#070709] data-[state=checked]:bg-[#f1f1f3] [&_i]:size-2.5"
              :disabled="!isPicked(node.id) && atLimit"
              @update:model-value="toggleRegistry(node.id, node.name, $event === true)"
            />
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="truncate text-foreground">{{ node.name }}</span>
              <span
                v-if="node.description"
                class="line-clamp-2 text-xs/[15px] text-subtle-foreground"
                >{{ node.description }}</span
              >
            </span>
          </label>
          <Tooltip
            v-if="node.flagged"
            :text="t('newInstall.customNodes.flagged')"
            side="left"
            align="center"
          >
            <span
              class="mt-px flex size-4 shrink-0 items-center justify-center text-[var(--warning)]"
              tabindex="0"
              role="img"
              :aria-label="t('newInstall.customNodes.flagged')"
              :data-testid="`install-custom-node-flagged-${node.id}`"
            >
              <TriangleAlert :size="14" aria-hidden="true" />
            </span>
          </Tooltip>
          <span
            v-if="node.downloads !== undefined"
            class="w-12 shrink-0 text-right text-xs/4 text-subtle-foreground tabular-nums"
            :title="t('newInstall.customNodes.downloads', { count: node.downloads })"
            >{{ downloadsFormat.format(node.downloads) }}</span
          >
        </li>
      </ul>

      <div class="mt-6 flex flex-col gap-3" data-testid="install-custom-node-links">
        <div class="flex items-center gap-4">
          <h3
            id="install-custom-nodes-from-github"
            :class="['m-0 flex-auto', SECTION_TITLE_CLASS]"
            data-testid="install-custom-nodes-from-github"
          >
            {{ t('newInstall.customNodes.fromGithub') }}
          </h3>
          <Button
            v-if="!linkFormOpen"
            size="sm"
            variant="muted-textonly"
            type="button"
            class="-my-1 shrink-0 gap-1.5 rounded-lg px-2"
            data-testid="install-custom-node-link-open"
            @click="openLinkForm"
          >
            <Plus :size="14" aria-hidden="true" />
            {{ t('newInstall.customNodes.addFromLink') }}
          </Button>
        </div>
        <form
          v-if="linkFormOpen"
          class="flex flex-col"
          @submit.prevent="addLink"
          @keydown.esc="closeLinkForm"
        >
          <label for="install-custom-node-link" class="sr-only">{{
            t('newInstall.customNodes.linkLabel')
          }}</label>
          <div class="flex items-stretch gap-2">
            <InputGroup
              class="config-input min-w-0 flex-auto"
              :class="{ 'config-input--invalid': linkError }"
            >
              <InputGroupInput
                id="install-custom-node-link"
                class="text-[13px] text-neutral-100"
                type="text"
                placeholder="https://github.com/owner/repo"
                :model-value="linkDraft"
                :aria-invalid="!!linkError"
                :aria-describedby="linkError ? 'install-custom-node-link-error' : undefined"
                data-testid="install-custom-node-link"
                @input="onLinkInput(($event.target as HTMLInputElement).value)"
              />
            </InputGroup>
            <Button
              size="lg"
              variant="secondary"
              type="submit"
              class="shrink-0"
              data-testid="install-custom-node-add"
              :disabled="!linkDraft.trim()"
            >
              {{ t('newInstall.customNodes.add') }}
            </Button>
          </div>
          <div
            v-if="linkError"
            id="install-custom-node-link-error"
            class="mt-1.5 text-xs/[15px] text-[var(--danger)]"
            role="alert"
            data-testid="install-custom-node-link-error"
          >
            {{ linkError }}
          </div>
        </form>
        <ul
          v-if="linkChoices.length > 0"
          class="m-0 mt-1 flex list-none flex-col gap-3 p-0"
          aria-labelledby="install-custom-nodes-from-github"
        >
          <li
            v-for="choice in linkChoices"
            :key="choice.url"
            class="flex items-center gap-2.5 text-[13px]/4"
            data-testid="install-custom-node-linked"
          >
            <span
              class="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-white/6 text-subtle-foreground"
              aria-hidden="true"
            >
              <Link2 :size="11" />
            </span>
            <span class="flex min-w-0 flex-auto flex-col gap-0.5">
              <span class="truncate text-foreground">{{ choice.name }}</span>
              <span class="truncate text-xs/[15px] text-subtle-foreground" :title="choice.url">{{
                choice.url
              }}</span>
            </span>
            <Button
              size="icon-sm"
              variant="muted-textonly"
              type="button"
              class="-my-1 shrink-0"
              :aria-label="t('newInstall.customNodes.remove', { name: choice.name })"
              :title="t('newInstall.customNodes.remove', { name: choice.name })"
              @click="removeLink(choice.url)"
            >
              <X :size="14" aria-hidden="true" />
            </Button>
          </li>
        </ul>
      </div>
    </section>

    <p class="m-0 mt-3 px-1 text-xs/[15px] text-subtle-foreground">
      {{ t('newInstall.customNodes.managerNote') }}
    </p>
  </div>
</template>
