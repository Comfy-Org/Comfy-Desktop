<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { TriangleAlert } from '@lucide/vue'
import Checkbox from '@comfyorg/design-system/checkbox/Checkbox'
import {
  MAX_CUSTOM_NODE_CHOICES,
  customNodeChoiceKey
} from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeSearchResult } from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'
import Tooltip from './ui/Tooltip.vue'
import { choiceInSameFolder } from '../lib/customNodeFolders'

type RegistryRow = Pick<CustomNodeSearchResult, 'id' | 'name' | 'description'> &
  Partial<Pick<CustomNodeSearchResult, 'downloads' | 'flagged'>>

const props = defineProps<{
  rows: RegistryRow[]
  choices: CustomNodeChoice[]
  labelledBy: string
}>()

const emit = defineEmits<{ 'update:choices': [value: CustomNodeChoice[]] }>()

const { t, locale } = useI18n()

const downloadsFormat = computed(
  () => new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 })
)
const selectedKeys = computed(() => new Set(props.choices.map(customNodeChoiceKey)))
const atLimit = computed(() => props.choices.length >= MAX_CUSTOM_NODE_CHOICES)

function isPicked(id: string): boolean {
  return selectedKeys.value.has(customNodeChoiceKey({ kind: 'registry', id, name: id }))
}

const folderTaken = ref<{ id: string; message: string } | null>(null)

function toggleRegistry(id: string, name: string, picked: boolean): void {
  const choice: CustomNodeChoice = { kind: 'registry', id, name }
  const key = customNodeChoiceKey(choice)
  const sameFolder = picked ? choiceInSameFolder(props.choices, choice) : null
  folderTaken.value = sameFolder
    ? { id, message: t('newInstall.customNodes.folderTaken', { name: sameFolder.name }) }
    : null
  if (sameFolder) return
  const rest = props.choices.filter((item) => customNodeChoiceKey(item) !== key)
  emit('update:choices', picked && !atLimit.value ? [...rest, choice] : rest)
}
</script>

<template>
  <ul class="m-0 flex list-none flex-col gap-2.5 p-0" :aria-labelledby="labelledBy">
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
          <span
            v-if="folderTaken?.id === node.id"
            class="text-xs/[15px] text-[var(--danger)]"
            role="alert"
            :data-testid="`install-custom-node-folder-taken-${node.id}`"
            >{{ folderTaken.message }}</span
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
</template>
