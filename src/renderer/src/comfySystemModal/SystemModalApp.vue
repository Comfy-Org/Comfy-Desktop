<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, nextTick } from 'vue'
import BaseAlert from '../components/ui/BaseAlert.vue'
import {
  systemModalBridge,
  type SystemModalAction,
  type SystemModalSpec
} from './systemModalBridge'

const bridge = systemModalBridge()

const spec = ref<SystemModalSpec | null>(null)

const tone = computed<'primary' | 'danger'>(() =>
  spec.value?.confirmStyle === 'danger' ? 'danger' : 'primary'
)

function ack(action: SystemModalAction): void {
  const current = spec.value
  if (!current) return
  bridge?.action({ modalId: current.id, action })
}

let unsubModal: (() => void) | undefined

let renderSeq = 0

onMounted(() => {
  unsubModal = bridge?.onModal((next) => {
    spec.value = next
    const seq = ++renderSeq
    void nextTick(() => {
      if (seq !== renderSeq) return
      bridge?.notifyRendered()
    })
  })
  bridge?.ready()
})

onUnmounted(() => {
  unsubModal?.()
})
</script>

<template>
  <BaseAlert
    :open="!!spec"
    :title="spec?.title ?? ''"
    :message="spec?.message ?? ''"
    :hint="spec?.hint"
    :note="spec?.note"
    :message-details="spec?.details"
    :button-label="spec?.confirmLabel ?? ''"
    :tone="tone"
    :secondary-label="spec?.secondaryLabel"
    :secondary-tone="spec?.secondaryStyle ?? 'default'"
    show-cancel
    @close="ack('confirm')"
    @cancel="ack('cancel')"
    @secondary="ack('secondary')"
  />
</template>
