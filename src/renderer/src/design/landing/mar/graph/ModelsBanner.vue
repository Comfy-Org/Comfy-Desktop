<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { CircleAlert, CircleCheck, Download, Pause } from 'lucide-vue-next'
import { downloadFor, downloadsTray, percentOf } from '../downloads/templateDownloads'
import { modelCountOf, modelsDownloadFor, OPENING_COPY } from '../build/openingFrom'
import { MISSING_MODELS_COPY } from './missingModels'

const { workflow, instId, missing, templateId } = defineProps<{
  workflow: string
  instId: string
  missing?: { count: number; size: string }
  templateId?: string
}>()
const emit = defineEmits<{ download: [] }>()

const READY_MS = 2600

const d = computed(
  () => modelsDownloadFor(workflow, instId) ?? (templateId ? downloadFor(templateId) : undefined)
)
const ready = ref(false)
let readyTimer: ReturnType<typeof setTimeout> | undefined

watch(
  () => d.value?.status,
  (now, before) => {
    if (now !== 'done' || !before || before === 'done') return
    ready.value = true
    clearTimeout(readyTimer)
    readyTimer = setTimeout(() => (ready.value = false), READY_MS)
  }
)
onBeforeUnmount(() => clearTimeout(readyTimer))

const state = computed(() => {
  const x = d.value
  if (!x) return missing ? 'missing' : ''
  if (x.status === 'done') return ready.value ? 'ready' : ''
  return x.status
})
const line = computed(() => {
  const x = d.value
  if (!x) return missing ? MISSING_MODELS_COPY.banner(missing.count, missing.size) : ''
  const n = modelCountOf(x)
  if (state.value === 'ready') return OPENING_COPY.ready
  if (state.value === 'failed') return OPENING_COPY.failedBanner
  if (state.value === 'paused') return OPENING_COPY.pausedBanner(n, percentOf(x))
  return OPENING_COPY.downloading(n, percentOf(x))
})

function view(): void {
  setTimeout(() => (downloadsTray.open = true))
}
</script>

<template>
  <Transition name="mg-models-banner">
    <div
      v-if="state"
      class="mg-models-banner"
      :class="`is-${state}`"
      role="status"
      aria-live="polite"
      data-models-banner
      :data-state="state"
    >
      <CircleCheck v-if="state === 'ready'" :size="15" class="mg-models-banner-ok" />
      <CircleAlert v-else-if="state === 'failed'" :size="15" class="text-status-danger" />
      <Pause v-else-if="state === 'paused'" :size="14" />
      <CircleAlert v-else-if="state === 'missing'" :size="15" class="mg-models-banner-warn" />
      <Download v-else :size="15" />
      <span class="tabular-nums">{{ line }}</span>
      <button
        v-if="state === 'missing'"
        type="button"
        class="mg-models-banner-view is-primary"
        @click="emit('download')"
      >
        {{ MISSING_MODELS_COPY.bannerDownload }}
      </button>
      <button
        v-else-if="state !== 'ready'"
        type="button"
        class="mg-models-banner-view"
        @click="view"
      >
        {{ OPENING_COPY.view }}
      </button>
      <span
        v-if="d && state !== 'ready'"
        class="mg-models-banner-bar"
        :style="{ transform: `scaleX(${percentOf(d) / 100})` }"
        aria-hidden="true"
      />
    </div>
  </Transition>
</template>

<style scoped>
.mg-models-banner {
  position: absolute;
  top: calc(var(--mg-top) + 16px);
  left: 50%;
  z-index: 4;
  display: flex;
  height: 40px;
  max-width: calc(100% - 520px);
  align-items: center;
  gap: 10px;
  overflow: hidden;
  padding: 0 6px 0 14px;
  border-radius: 12px;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, var(--color-content-background));
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.28);
  color: var(--color-base-foreground);
  font-size: 13px;
  white-space: nowrap;
  translate: -50% 0;
}
.mg-models-banner > span:not(.mg-models-banner-bar) {
  overflow: hidden;
  text-overflow: ellipsis;
}
.mg-models-banner.is-ready {
  padding-right: 14px;
}
.mg-models-banner-warn {
  color: var(--color-status-warning, #f5b14c);
}
.mg-models-banner-ok {
  color: var(--color-status-success, #3fb950);
}
:root .proto-ui.proto-ui.proto-ui .mg-models-banner-view {
  flex-shrink: 0;
  height: 28px;
  padding: 0 10px;
  border-radius: 8px;
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
  font-size: 12px;
  font-weight: 500;
}
:root .proto-ui.proto-ui.proto-ui .mg-models-banner-view.is-primary {
  background: var(--color-base-foreground);
  color: var(--color-content-background);
}
:root .proto-ui.proto-ui.proto-ui .mg-models-banner-view:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .mg-models-banner-view.is-primary:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 88%, transparent);
}
.mg-models-banner-bar {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 2px;
  background: var(--color-base-foreground);
  opacity: 0.7;
  transform-origin: left;
  transition: transform 0.2s linear;
}
.mg-models-banner-enter-active,
.mg-models-banner-leave-active {
  transition:
    opacity 0.35s ease,
    translate 0.35s ease;
}
.mg-models-banner-enter-from,
.mg-models-banner-leave-to {
  opacity: 0;
  translate: -50% -6px;
}
@media (prefers-reduced-motion: reduce) {
  .mg-models-banner-enter-active,
  .mg-models-banner-leave-active,
  .mg-models-banner-bar {
    transition: none;
  }
}
</style>
