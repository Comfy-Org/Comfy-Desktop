<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { LoaderCircle } from '@lucide/vue'
import BasePrompt from './ui/BasePrompt.vue'
import BaseActionSheet from './ui/BaseActionSheet.vue'
import BaseAlert from './ui/BaseAlert.vue'
import SnapshotDiffView from './SnapshotDiffView.vue'
import { useDialogs } from '../composables/useDialogs'
import { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'

const {
  state,
  submitPrompt,
  selectActionSheet,
  acknowledgeAlert,
  confirmPrimary,
  confirmSecondary,
  cancel
} = useDialogs()

const { t } = useI18n()

const showPrompt = computed(() => state.open && state.kind === 'prompt')
const showActionSheet = computed(() => state.open && state.kind === 'actionSheet')
const showAlert = computed(() => state.open && state.kind === 'alert')
const showConfirm = computed(() => state.open && state.kind === 'confirm')
</script>

<template>
  <BasePrompt
    :open="showPrompt"
    :title="state.prompt.title"
    :message="state.prompt.message"
    :placeholder="state.prompt.placeholder"
    :default-value="state.prompt.defaultValue"
    :confirm-label="state.prompt.confirmLabel"
    :cancel-label="state.prompt.cancelLabel"
    :input-label="state.prompt.inputLabel"
    :required="state.prompt.required"
    :message-details="state.prompt.messageDetails"
    :size="state.prompt.size"
    @submit="submitPrompt"
    @cancel="cancel"
  />

  <BaseActionSheet
    :open="showActionSheet"
    :title="state.actionSheet.title"
    :message="state.actionSheet.message"
    :items="state.actionSheet.items"
    :cancel-label="state.actionSheet.cancelLabel"
    :size="state.actionSheet.size"
    @select="selectActionSheet"
    @cancel="cancel"
  />

  <BaseAlert
    :open="showAlert"
    :title="state.alert.title"
    :message="state.alert.message"
    :button-label="state.alert.buttonLabel"
    :message-details="state.alert.messageDetails"
    @close="acknowledgeAlert"
  />

  <BaseAlert
    :open="showConfirm"
    :title="state.confirm.title"
    :message="state.confirm.message"
    :hint="state.confirm.hint"
    :note="state.confirm.note"
    :button-label="state.confirm.confirmLabel"
    :tone="state.confirm.tone"
    :show-cancel="state.confirm.showCancel"
    :cancel-label="state.confirm.cancelLabel"
    :secondary-label="state.confirm.secondaryLabel"
    :secondary-tone="state.confirm.secondaryTone"
    :show-close-icon="state.confirm.showCloseIcon"
    :message-details="state.confirm.messageDetails"
    @close="confirmPrimary"
    @secondary="confirmSecondary"
    @cancel="cancel"
  >
    <template v-if="state.confirm.restoreDiffPending" #extra>
      <p
        :data-testid="TID.restoreDiffPending"
        class="flex items-center gap-1.5 text-[12px] text-text-muted"
        aria-live="polite"
      >
        <LoaderCircle
          :size="12"
          aria-hidden="true"
          class="shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
        />
        {{ t('snapshots.restoreDiffChecking') }}
      </p>
    </template>
    <template v-else-if="state.confirm.restoreDiff" #extra>
      <SnapshotDiffView :diff="state.confirm.restoreDiff" collapsible />
    </template>
  </BaseAlert>
</template>
