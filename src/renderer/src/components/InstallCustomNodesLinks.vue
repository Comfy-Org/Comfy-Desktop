<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Link2, Plus, X } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import {
  MAX_CUSTOM_NODE_CHOICES,
  customNodeChoiceKey,
  parseCustomNodeGitUrl
} from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import { SECTION_TITLE_CLASS } from '../lib/sectionTitle'
import { choiceInSameFolder } from '../lib/customNodeFolders'

type GitChoice = Extract<CustomNodeChoice, { kind: 'git' }>

const props = defineProps<{ choices: CustomNodeChoice[] }>()

const emit = defineEmits<{ 'update:choices': [value: CustomNodeChoice[]] }>()

const { t } = useI18n()

const linkDraft = ref('')
const linkError = ref('')
const linkFormOpen = ref(props.choices.length === 0)

const linkChoices = computed(() =>
  props.choices.filter((choice): choice is GitChoice => choice.kind === 'git')
)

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

function linkProblem(choice: GitChoice | null): string {
  if (!choice) return t('newInstall.customNodes.linkInvalid')
  if (props.choices.some((item) => customNodeChoiceKey(item) === customNodeChoiceKey(choice))) {
    return t('newInstall.customNodes.linkDuplicate')
  }
  const sameFolder = choiceInSameFolder(props.choices, choice)
  if (sameFolder) return t('newInstall.customNodes.folderTaken', { name: sameFolder.name })
  if (props.choices.length >= MAX_CUSTOM_NODE_CHOICES) {
    return t('newInstall.customNodes.limit', { count: MAX_CUSTOM_NODE_CHOICES })
  }
  return ''
}

function addLink(): void {
  const parsed = parseCustomNodeGitUrl(linkDraft.value)
  const choice: GitChoice | null = parsed ? { kind: 'git', ...parsed } : null
  linkError.value = linkProblem(choice)
  if (!choice || linkError.value) return
  emit('update:choices', [...props.choices, choice])
  linkDraft.value = ''
}

function removeLink(url: string): void {
  emit(
    'update:choices',
    props.choices.filter((item) => item.kind !== 'git' || item.url !== url)
  )
}

function onLinkInput(value: string): void {
  linkDraft.value = value
  linkError.value = ''
}
</script>

<template>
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
</template>
