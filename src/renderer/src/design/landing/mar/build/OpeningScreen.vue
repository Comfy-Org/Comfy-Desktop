<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { Check, ChevronDown, CircleAlert, Download, Loader2, Pause } from 'lucide-vue-next'
import type { ProtoInstance } from '../../mock'
import { proto } from '../../useProto'
import InstanceGlyph from '../../parts/InstanceGlyph.vue'
import { OFFLINE_COPY } from '../offline/connection'
import { mediaFor } from '../templateModal/templateData'
import { percentOf, progressOf } from '../downloads/templateDownloads'
import { activityAt, START_COPY } from './comfyStart'
import { cancelStart, runs, START_TICK_MS, viewLogs } from './homeRun'
import { modelCountOf, modelsDownloadFor, OPENING_COPY, openingTemplate } from './openingFrom'
import { shortName } from '../templateOpen/openTemplate'

const { inst } = defineProps<{ inst: ProtoInstance }>()

type StepState = 'pending' | 'active' | 'done' | 'paused' | 'failed'
interface Step {
  key: string
  label: string
  state: StepState
  progress?: number
  percent?: number
  note?: string
}

const LOAD_FROM = 80
const PROCESS_MS = 1500

const run = computed(() => runs.get(inst.id))
const tab = computed(() => proto.tabs.find((t) => t.id === proto.activeTab))
const workflow = computed(() => tab.value?.workflow)
const template = computed(() => openingTemplate(workflow.value, inst.id))
const download = computed(() => modelsDownloadFor(workflow.value, inst.id))
const cover = computed(() => (template.value ? mediaFor(template.value).hero : ''))

const now = ref(Date.now())
const clock = setInterval(() => (now.value = Date.now()), 250)
onBeforeUnmount(() => clearInterval(clock))
const secs = computed(() => Math.round((now.value - (run.value?.startedAt ?? now.value)) / 1000))

const title = computed(() =>
  template.value ? OPENING_COPY.opening(shortName(template.value)) : OPENING_COPY.starting
)
const secsLeft = computed(() =>
  Math.max(1, Math.ceil(((100 - (run.value?.percent ?? 0)) * START_TICK_MS) / 1000))
)
const subtitle = computed(() =>
  run.value?.connecting ? inst.name : `${inst.name} · ${OPENING_COPY.about(secsLeft.value)}`
)

const gb = (n: number): string => n.toFixed(1)

const steps = computed<Step[]>(() => {
  const r = run.value
  if (!r) return []
  if (r.connecting)
    return [{ key: 'connect', label: OFFLINE_COPY.connecting(secs.value), state: 'active' }]
  const loading = r.percent >= LOAD_FROM
  const list: Step[] = [
    { key: 'start', label: OPENING_COPY.startStep, state: loading ? 'done' : 'active' },
    { key: 'load', label: OPENING_COPY.loadStep, state: loading ? 'active' : 'pending' }
  ]
  const d = download.value
  if (d) {
    const failed = d.status === 'failed'
    list.push({
      key: 'download',
      label: OPENING_COPY.downloadStep(modelCountOf(d), gb(d.doneGb), gb(d.totalGb)),
      state:
        d.status === 'done'
          ? 'done'
          : failed
            ? 'failed'
            : d.status === 'paused'
              ? 'paused'
              : 'active',
      progress: progressOf(d),
      percent: percentOf(d),
      note: failed
        ? d.error || START_COPY.failedTitle
        : d.status === 'paused'
          ? OPENING_COPY.paused
          : d.status === 'done'
            ? undefined
            : OPENING_COPY.lookAround
    })
  }
  return list
})

const status = computed(() => {
  const r = run.value
  if (!r || r.connecting) return ''
  if (now.value - (r.startedAt ?? now.value) < PROCESS_MS) return START_COPY.process
  return START_COPY.waiting(secs.value)
})
const activity = computed(() =>
  run.value && !run.value.connecting ? activityAt(run.value.percent) : undefined
)
const details = ref(false)
</script>

<template>
  <div
    class="mar-opening absolute inset-0 flex items-center justify-center overflow-hidden p-6"
    :class="cover && 'has-cover'"
    data-state="placeholder"
    data-opening
  >
    <div v-if="cover" class="mar-opening-bg" aria-hidden="true">
      <img :src="cover" alt="" />
    </div>

    <div class="relative flex w-full max-w-[420px] min-w-0 flex-col items-center text-center">
      <span v-if="cover" class="mar-opening-thumb">
        <img :src="cover" alt="" />
      </span>
      <InstanceGlyph v-else :inst="inst" size="lg" />
      <h2 class="m-0 mt-4 max-w-full truncate text-lg font-semibold" :title="title">
        {{ title }}
      </h2>
      <p class="m-0 mt-1 text-sm text-muted-foreground tabular-nums" aria-live="polite">
        {{ subtitle }}
      </p>

      <ol class="mar-opening-steps mt-6" :aria-label="title">
        <li
          v-for="s in steps"
          :key="s.key"
          class="mar-opening-step"
          :data-step="s.key"
          :data-step-state="s.state"
        >
          <span class="mar-opening-icon" aria-hidden="true">
            <Check v-if="s.state === 'done'" :size="15" :stroke-width="2.25" />
            <CircleAlert v-else-if="s.state === 'failed'" :size="15" class="text-status-danger" />
            <Pause v-else-if="s.state === 'paused'" :size="13" />
            <Download v-else-if="s.key === 'download'" :size="14" />
            <Loader2
              v-else-if="s.state === 'active'"
              :size="15"
              class="animate-spin motion-reduce:animate-none"
            />
            <span v-else class="mar-opening-dot" />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-1.5">
            <span class="flex items-baseline gap-3">
              <span class="min-w-0 flex-1 truncate">{{ s.label }}</span>
              <span
                v-if="s.percent !== undefined && s.state !== 'done'"
                class="text-xs text-muted-foreground tabular-nums"
                >{{ s.percent }}%</span
              >
            </span>
            <span
              v-if="s.progress !== undefined && s.state !== 'done'"
              class="mar-opening-bar"
              role="progressbar"
              :aria-valuenow="s.percent"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-label="s.label"
            >
              <span :style="{ transform: `scaleX(${s.progress})` }" />
            </span>
            <span v-if="s.note" class="text-xs text-muted-foreground">{{ s.note }}</span>
          </span>
        </li>
      </ol>

      <div class="mt-5 flex items-center gap-5 text-sm">
        <button type="button" class="mar-opening-link" @click="cancelStart(inst)">
          {{ START_COPY.cancel }}
        </button>
        <button
          v-if="!run?.connecting"
          type="button"
          class="mar-opening-link"
          :aria-expanded="details"
          data-opening-details
          @click="details = !details"
        >
          {{ OPENING_COPY.details }}
          <ChevronDown :size="13" class="mar-opening-chev" :class="details && 'is-open'" />
        </button>
      </div>
      <div v-if="details" class="mar-opening-details" data-opening-detail-box>
        <p class="m-0 text-base-foreground tabular-nums">{{ status }}</p>
        <p v-if="activity" class="m-0">{{ activity }}</p>
        <p v-if="inst.version && inst.version !== 'unknown'" class="m-0">
          {{ inst.name }} · {{ inst.version }}
        </p>
        <button type="button" class="mar-opening-link mt-1 self-start" @click="viewLogs(inst)">
          {{ START_COPY.viewLogs }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mar-opening-bg {
  position: absolute;
  inset: 0;
  overflow: hidden;
  contain: strict;
}
.mar-opening-bg img {
  width: 4%;
  height: 4%;
  object-fit: cover;
  opacity: 0.6;
  transform: scale(25);
  transform-origin: 2% 2%;
  will-change: transform;
}
.mar-opening-bg::after {
  position: absolute;
  inset: 0;
  background: radial-gradient(
    ellipse at center,
    color-mix(in oklch, var(--color-content-background) 55%, transparent) 0%,
    var(--color-content-background) 80%
  );
  content: '';
}
.mar-opening-thumb {
  display: block;
  width: 96px;
  height: 96px;
  overflow: hidden;
  border-radius: 14px;
  box-shadow: 0 12px 40px rgb(0 0 0 / 0.35);
}
.mar-opening-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mar-opening-steps {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 4px;
  margin: 24px 0 0;
  padding: 12px 18px;
  border-radius: 14px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, var(--color-content-background));
  list-style: none;
  text-align: left;
}
.has-cover .mar-opening-steps {
  background: rgb(14 14 16 / 0.28);
}
.mar-opening-step {
  display: flex;
  min-height: 36px;
  align-items: flex-start;
  gap: 12px;
  padding: 9px 0;
  font-size: var(--text-sm);
  line-height: 18px;
  color: var(--color-base-foreground);
}
.mar-opening-step[data-step-state='pending'] {
  color: var(--color-muted-foreground);
}
.mar-opening-icon {
  display: inline-flex;
  width: 16px;
  height: 18px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}
.mar-opening-step[data-step-state='done'] .mar-opening-icon {
  color: var(--color-muted-foreground);
}
.mar-opening-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.5;
}
.mar-opening-bar {
  display: block;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
}
.mar-opening-bar > span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--color-base-foreground);
  transform-origin: left;
  transition: transform 0.2s linear;
}
:root .proto-ui.proto-ui.proto-ui .mar-opening-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  background: none;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .mar-opening-link:hover {
  color: var(--color-base-foreground);
}
.mar-opening-chev {
  transition: rotate 0.15s ease;
}
.mar-opening-chev.is-open {
  rotate: 180deg;
}
.mar-opening-details {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 2px;
  margin-top: 12px;
  padding: 12px 18px;
  border-radius: 14px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, var(--color-content-background));
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  line-height: 18px;
  text-align: left;
}
@media (prefers-reduced-motion: reduce) {
  .mar-opening-bar > span,
  .mar-opening-chev {
    transition: none;
  }
}
</style>
