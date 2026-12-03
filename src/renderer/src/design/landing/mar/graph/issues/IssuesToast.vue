<script setup lang="ts">
import { CircleAlert, CircleCheck, Download, Pause, Play, RotateCw, X } from 'lucide-vue-next'
import { ISSUES_COPY, type ToastCopy } from './canvasIssues'

const { copy } = defineProps<{ copy: ToastCopy }>()
const emit = defineEmits<{
  see: []
  download: []
  pause: []
  resume: []
  retry: []
  locate: [nodeId: string]
  dismiss: []
}>()
</script>

<template>
  <div
    class="mg-issue-toast"
    :class="`is-${copy.tone}`"
    role="status"
    aria-live="polite"
    data-issues-toast
    :data-tone="copy.tone"
    @pointerdown.stop
  >
    <div class="mg-issue-toast-head">
      <CircleCheck v-if="copy.tone === 'ready'" :size="16" class="mg-issue-toast-icon" />
      <Download v-else-if="copy.live === 'downloading'" :size="16" class="mg-issue-toast-icon" />
      <Pause v-else-if="copy.live === 'paused'" :size="16" class="mg-issue-toast-icon" />
      <CircleAlert v-else :size="16" class="mg-issue-toast-icon" />
      <p class="mg-issue-toast-title tabular-nums">{{ copy.title }}</p>
      <button
        v-if="copy.tone !== 'ready'"
        type="button"
        class="mg-issue-toast-x"
        :aria-label="ISSUES_COPY.dismiss"
        @click="emit('dismiss')"
      >
        <X :size="14" />
      </button>
    </div>
    <p v-if="copy.message" class="mg-issue-toast-msg">{{ copy.message }}</p>
    <span
      v-if="copy.progress !== undefined"
      class="mg-issue-toast-bar"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="Math.round(copy.progress * 100)"
    >
      <i :style="{ transform: `scaleX(${copy.progress})` }" />
    </span>
    <div v-if="copy.tone !== 'ready'" class="mg-issue-toast-actions">
      <button type="button" class="mg-issue-btn" data-issues-see @click="emit('see')">
        {{ ISSUES_COPY.seeIssues }}
      </button>
      <button
        v-if="copy.errorNode"
        type="button"
        class="mg-issue-btn"
        @click="emit('locate', copy.errorNode)"
      >
        {{ ISSUES_COPY.showNode }}
      </button>
      <button
        v-if="copy.live === 'downloading'"
        type="button"
        class="mg-issue-btn"
        @click="emit('pause')"
      >
        <Pause :size="13" />{{ ISSUES_COPY.pause }}
      </button>
      <button
        v-else-if="copy.live === 'paused'"
        type="button"
        class="mg-issue-btn is-primary"
        @click="emit('resume')"
      >
        <Play :size="13" />{{ ISSUES_COPY.resume }}
      </button>
      <button
        v-else-if="copy.live === 'failed'"
        type="button"
        class="mg-issue-btn is-primary"
        @click="emit('retry')"
      >
        <RotateCw :size="13" />{{ ISSUES_COPY.retry }}
      </button>
      <button
        v-else-if="copy.canDownload && !copy.errorNode"
        type="button"
        class="mg-issue-btn is-primary"
        data-issues-download-all
        @click="emit('download')"
      >
        <Download :size="13" />{{ ISSUES_COPY.downloadAll(copy.downloadSize) }}
      </button>
    </div>
  </div>
</template>

<style>
.mg-issue-toast {
  --it-accent: var(--color-status-warning, #f5b14c);
  position: relative;
  display: flex;
  width: 360px;
  flex-direction: column;
  gap: 6px;
  overflow: hidden;
  padding: 12px 12px 12px 16px;
  border-radius: var(--mar-tab-radius);
  background: var(--mg-float);
  backdrop-filter: blur(24px) saturate(1.2);
  box-shadow:
    inset 3px 0 0 var(--it-accent),
    0 10px 30px rgb(0 0 0 / 0.28);
  color: var(--mg-text);
  font-size: var(--text-sm);
}
.mg-issue-toast.is-error {
  --it-accent: var(--color-status-danger, #e5484d);
}
.mg-issue-toast.is-live {
  --it-accent: var(--color-base-foreground);
}
.mg-issue-toast.is-ready {
  --it-accent: var(--color-status-success, #3fb950);
}
.is-current .mg-issue-toast {
  background: var(--mg-chrome-2);
  backdrop-filter: none;
  box-shadow:
    inset 3px 0 0 var(--it-accent),
    0 0 0 1px var(--mg-chrome-line),
    0 10px 30px rgb(0 0 0 / 0.28);
}
.mg-issue-toast-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.mg-issue-toast-icon {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--it-accent);
}
.mg-issue-toast.is-live .mg-issue-toast-icon {
  color: var(--mg-text);
}
.mg-issue-toast-title {
  min-width: 0;
  flex: 1;
  margin: 0;
  font-weight: 600;
  line-height: 18px;
}
.mg-issue-toast-msg {
  margin: 0;
  padding-left: 24px;
  color: var(--mg-muted);
  font-size: var(--text-xs);
  line-height: 17px;
  overflow-wrap: anywhere;
}
.mg-issue-toast-bar {
  display: block;
  height: 3px;
  margin: 2px 0 0 24px;
  overflow: hidden;
  border-radius: 2px;
  background: color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
}
.mg-issue-toast-bar i {
  display: block;
  height: 100%;
  background: var(--color-base-foreground);
  transform-origin: left;
  transition: transform 0.2s linear;
}
.mg-issue-toast.is-error .mg-issue-toast-bar i {
  background: var(--it-accent);
}
.mg-issue-toast-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding-top: 4px;
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-toast-x {
  display: inline-flex;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  margin: -2px -2px 0 0;
  padding: 0;
  border-radius: var(--mar-tab-item-radius);
  background: transparent;
  color: var(--mg-muted);
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-toast-x:hover {
  background: var(--mg-hover);
  color: var(--mg-text);
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-btn {
  display: inline-flex;
  height: 28px;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: var(--mar-tab-item-radius);
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--mg-text);
  font-size: var(--text-xs);
  font-weight: 500;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-btn:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-btn.is-primary {
  background: var(--color-base-foreground);
  color: var(--color-content-background);
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-btn.is-primary:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 88%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-btn.is-icon {
  width: 28px;
  justify-content: center;
  padding: 0;
  background: transparent;
  color: var(--mg-muted);
}
:root .proto-ui.proto-ui.proto-ui .mg-issue-btn.is-icon:hover {
  background: var(--mg-hover);
  color: var(--mg-text);
}
@media (prefers-reduced-motion: reduce) {
  .mg-issue-toast-bar i {
    transition: none;
  }
}
</style>
