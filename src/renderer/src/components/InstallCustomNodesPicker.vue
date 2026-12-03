<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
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

const props = defineProps<{ modelValue: CustomNodeChoice[] }>()

const emit = defineEmits<{
  'update:modelValue': [value: CustomNodeChoice[]]
}>()

const { t } = useI18n()

const linkDraft = ref('')
const linkError = ref('')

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

function toggleCurated(id: string, name: string, picked: boolean): void {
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
  <section
    class="install-custom-nodes-picker mt-3 flex flex-col gap-3 rounded-[14px] bg-white/5 p-5"
    :aria-label="t('newInstall.customNodes.title')"
    data-testid="install-custom-nodes-body"
  >
    <ul class="m-0 flex list-none flex-col gap-2.5 p-0">
      <li v-for="node in CURATED_CUSTOM_NODES" :key="node.id">
        <label
          class="flex cursor-pointer items-start gap-2.5 text-[13px]/4"
          :data-testid="`install-custom-node-${node.id}`"
        >
          <Checkbox
            :model-value="isPicked(node.id)"
            class="mt-px size-4 shrink-0 rounded-[4px] border-0 bg-white/6 text-[#070709] data-[state=checked]:bg-[#f1f1f3] [&_i]:size-2.5"
            :disabled="!isPicked(node.id) && atLimit"
            @update:model-value="toggleCurated(node.id, node.name, $event === true)"
          />
          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="text-foreground">{{ node.name }}</span>
            <span class="text-xs/[15px] text-subtle-foreground">{{ t(node.descriptionKey) }}</span>
          </span>
        </label>
      </li>
    </ul>

    <form class="mt-1 flex flex-col" @submit.prevent="addLink">
      <label for="install-custom-node-link" class="mb-1.5 text-xs/[15px] text-text-muted">{{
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

    <ul v-if="linkChoices.length > 0" class="m-0 flex list-none flex-col gap-1.5 p-0">
      <li
        v-for="choice in linkChoices"
        :key="choice.url"
        class="flex items-center gap-2 text-[13px]/4"
        data-testid="install-custom-node-linked"
      >
        <span class="max-w-[50%] shrink-0 truncate text-foreground">{{ choice.name }}</span>
        <span class="min-w-0 truncate text-xs text-subtle-foreground" :title="choice.url">{{
          choice.url
        }}</span>
        <Button
          size="icon-sm"
          variant="muted-textonly"
          type="button"
          class="ml-auto"
          :aria-label="t('newInstall.customNodes.remove', { name: choice.name })"
          :title="t('newInstall.customNodes.remove', { name: choice.name })"
          @click="removeLink(choice.url)"
        >
          <X :size="14" aria-hidden="true" />
        </Button>
      </li>
    </ul>

    <p class="m-0 text-xs/[15px] text-subtle-foreground">
      {{ t('newInstall.customNodes.managerNote') }}
    </p>
  </section>
</template>
