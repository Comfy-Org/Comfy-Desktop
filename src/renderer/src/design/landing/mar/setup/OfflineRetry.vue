<script setup lang="ts">
import { RotateCcw, WifiOff } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'

defineProps<{ message: string; waiting?: string; label: string; checking: boolean }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="mss-attach" data-edge-offline-unit>
    <div class="mss-attach-tray">
      <p class="mss-attach-msg" role="status" data-edge-offline>
        <WifiOff :size="15" class="shrink-0" />
        <span class="truncate" :title="message">{{ message }}</span>
      </p>
      <Button
        variant="primary"
        size="md"
        class="mss-attach-btn"
        :disabled="checking"
        data-edge-retry
        @click="$emit('retry')"
        ><RotateCcw :size="14" />{{ label }}</Button
      >
    </div>
    <span v-if="waiting" class="mss-attach-meta">{{ waiting }}</span>
  </div>
</template>

<style scoped>
.mss-attach {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 6px;
}
.mss-attach-tray {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 12px;
  padding: 8px 8px 8px 16px;
  border-radius: 14px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  animation: mss-tray-in 280ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.mss-attach-msg {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 10px;
  margin: 0;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  line-height: 20px;
}
.mss-attach-msg > svg {
  color: var(--color-muted-foreground);
}
.mss-attach-btn {
  flex: none;
}
.mss-attach-btn:disabled {
  opacity: 1;
}
.mss-attach-meta {
  padding-left: 39px;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
@keyframes mss-tray-in {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .mss-attach-tray {
    animation: none;
  }
}
</style>
