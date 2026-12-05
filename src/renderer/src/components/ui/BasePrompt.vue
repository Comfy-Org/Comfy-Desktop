<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import Input from '@comfyorg/design-system/input/Input'
import BaseModal from './BaseModal.vue'
import Button from '@comfyorg/design-system/button/Button'
import { linkify, handleModalLinkClick } from '../../lib/modalLinkify'
import { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'
import type { ModalDetailGroup } from '../../types/ipc'
import { SECTION_TITLE_CLASS } from '../../lib/sectionTitle'
import { MODAL_TITLE_CLASS } from '../../lib/modalTitle'

interface Props {
  open: boolean
  title: string
  message?: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  cancelLabel?: string
  inputLabel?: string
  required?: boolean | string
  messageDetails?: ModalDetailGroup[]
  size?: 'sm' | 'md' | 'lg' | 'xl'
  dismissOnEscape?: boolean
  dismissOnOutside?: boolean
  testIdInput?: string
  testIdAction?: string
  testIdCancel?: string
}

const props = withDefaults(defineProps<Props>(), {
  message: '',
  placeholder: '',
  defaultValue: '',
  confirmLabel: undefined,
  cancelLabel: undefined,
  inputLabel: undefined,
  required: false,
  messageDetails: () => [],
  size: 'sm',
  dismissOnEscape: true,
  dismissOnOutside: true,
  testIdInput: undefined,
  testIdAction: undefined,
  testIdCancel: undefined
})

const emit = defineEmits<{
  'update:open': [open: boolean]
  submit: [value: string]
  cancel: []
}>()

const TITLE_ID = `base-prompt-title-${useId()}`
const inputId = `base-prompt-input-${useId()}`

const SMALL_MODAL_PANEL = [
  'base-prompt-panel',
  '[&>.base-modal-header]:pt-5 [&>.base-modal-header]:pr-5 [&>.base-modal-header]:pl-5',
  '[&>.base-modal-body]:px-5 [&>.base-modal-body]:pt-4 [&>.base-modal-body]:pb-5',
  '[&>.base-modal-footer]:px-5 [&>.base-modal-footer]:py-4'
]

const linkClass =
  '[&_.modal-link]:cursor-pointer [&_.modal-link]:text-[var(--action)] [&_.modal-link]:underline'

const inputValue = ref('')
const error = ref('')

const linkifiedMessage = computed(() => linkify(props.message))

function cancel(): void {
  emit('update:open', false)
  emit('cancel')
}

function submit(): void {
  const value = inputValue.value.trim()
  if (props.required && !value) {
    error.value = typeof props.required === 'string' ? props.required : 'This field is required'
    return
  }
  emit('update:open', false)
  emit('submit', value)
}

watch(
  () => props.open,
  (isOpen, wasOpen) => {
    if (isOpen && !wasOpen) {
      inputValue.value = props.defaultValue
      error.value = ''
    }
  },
  { immediate: true }
)
</script>

<template>
  <BaseModal
    :open="open"
    :size="size"
    :aria-labelledby="TITLE_ID"
    :dismiss-on-escape="dismissOnEscape"
    :dismiss-on-outside="dismissOnOutside"
    :show-close-button="false"
    :content-class="SMALL_MODAL_PANEL"
    @close="cancel"
  >
    <template #header>
      <h2 :id="TITLE_ID" class="base-prompt-title m-0 text-neutral-100" :class="MODAL_TITLE_CLASS">
        {{ title }}
      </h2>
    </template>

    <div class="base-prompt-body flex flex-col gap-5 text-sm leading-[1.5] text-text-muted">
      <div
        v-if="message"
        class="base-prompt-message whitespace-pre-line select-text [&_strong]:font-semibold [&_strong]:text-text"
        :class="linkClass"
        @click="handleModalLinkClick"
        v-html="linkifiedMessage"
      ></div>

      <div v-if="messageDetails.length" class="base-prompt-details flex flex-col gap-5">
        <div
          v-for="(group, gi) in messageDetails"
          :key="gi"
          class="base-prompt-detail-group flex flex-col gap-2"
        >
          <span class="base-prompt-detail-label" :class="SECTION_TITLE_CLASS">{{
            group.label
          }}</span>
          <div
            class="base-prompt-detail-recessed max-h-[200px] overflow-y-auto rounded-lg bg-[var(--surface)] px-2.5 py-2"
            @click="handleModalLinkClick"
          >
            <div
              v-for="(item, ii) in group.items"
              :key="ii"
              class="base-prompt-detail-item text-[13px] leading-[1.45] text-neutral-100"
              :class="linkClass"
              v-html="linkify(item)"
            ></div>
          </div>
        </div>
      </div>

      <div class="base-prompt-field flex flex-col gap-2">
        <label :for="inputId" class="base-prompt-field-label text-[13px] font-semibold text-text">
          {{ inputLabel ?? $t('common.name') }}
        </label>
        <Input
          :id="inputId"
          v-model="inputValue"
          data-initial-focus
          type="text"
          class="base-prompt-input w-full"
          :placeholder="placeholder"
          :aria-invalid="error ? true : undefined"
          :data-testid="testIdInput ?? TID.basePromptInput"
          @focus="($event.target as HTMLInputElement).select()"
          @keydown.enter.prevent.stop="submit"
        />
        <div v-if="error" class="base-prompt-error min-h-3 text-[13px] text-danger">
          {{ error }}
        </div>
      </div>
    </div>

    <template #footer>
      <Button
        type="button"
        variant="secondary"
        size="lg"
        :data-testid="testIdCancel ?? TID.basePromptCancel"
        @click="cancel"
      >
        {{ cancelLabel ?? $t('common.cancel') }}
      </Button>
      <Button
        type="button"
        variant="inverted"
        size="lg"
        :data-testid="testIdAction ?? TID.basePromptAction"
        @click="submit"
      >
        {{ confirmLabel ?? $t('modal.ok') }}
      </Button>
    </template>
  </BaseModal>
</template>
