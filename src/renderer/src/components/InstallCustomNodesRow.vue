<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Blocks } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import SetupSummaryRow from './SetupSummaryRow.vue'
import { SUMMARY_META_CLASS } from '../lib/setupSummary'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'

const props = defineProps<{ choices: CustomNodeChoice[] }>()

const emit = defineEmits<{ edit: [] }>()

const { t } = useI18n()

const SUMMARY_NAME_COUNT = 2

const summary = computed(() => {
  if (props.choices.length === 0) return t('newInstall.customNodes.none')
  const names = props.choices
    .slice(0, SUMMARY_NAME_COUNT)
    .map((choice) => choice.name)
    .join(', ')
  const hidden = props.choices.length - SUMMARY_NAME_COUNT
  return hidden > 0 ? `${names} ${t('newInstall.customNodes.more', { count: hidden })}` : names
})
const allNames = computed(() => props.choices.map((choice) => choice.name).join(', '))
</script>

<template>
  <SetupSummaryRow
    class="config-summary-row install-custom-nodes"
    :icon="Blocks"
    :label="t('newInstall.customNodes.title')"
    data-testid="install-custom-nodes"
  >
    <span
      class="truncate"
      :class="choices.length > 0 ? 'text-foreground' : 'text-subtle-foreground'"
      :title="allNames || undefined"
      data-testid="install-custom-nodes-summary"
      >{{ summary }}</span
    >
    <span :class="SUMMARY_META_CLASS">
      <Button
        size="sm"
        variant="secondary"
        type="button"
        class="-my-1 flex-none rounded-lg px-3"
        data-testid="install-custom-nodes-toggle"
        @click="emit('edit')"
      >
        {{
          choices.length > 0 ? t('newInstall.customNodes.edit') : t('newInstall.customNodes.add')
        }}
      </Button>
    </span>
  </SetupSummaryRow>
</template>
