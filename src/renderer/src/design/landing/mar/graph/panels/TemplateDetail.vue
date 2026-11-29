<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowDownToLine, ArrowUpRight, CircleCheck, Cloud, LoaderCircle } from 'lucide-vue-next'
import type { ProtoInstance, Template } from '../../../mock'
import { thumb } from '../../../mock'
import { hostActions } from '../../../useProto'
import { ComfyModel } from '../../icons/comfyIcons'
import TplCheckRow from '../../templateModal/TplCheckRow.vue'
import TplNeedsChips from '../../templateModal/TplNeedsChips.vue'
import { aboutFor, fmtGb } from '../../templateModal/templateData'
import { inputsFor } from '../../templateModal/tplInputs'
import { targetsFor } from '../../templateModal/runReadiness'
import {
  DOWNLOAD_COPY,
  downloadFor,
  formatGb,
  retry,
  startDownload
} from '../../downloads/templateDownloads'
import { openWithExample } from '../../templateOpen/openTemplate'
import { comfyTplLook } from '../comfyTplLook'
import { PICTURES } from './panelData'
import { modelRowsFor, remainingGb, summarizeModels, type ModelRow } from './templateChecklist'

const { template, inst } = defineProps<{ template: Template; inst: ProtoInstance }>()
const emit = defineEmits<{ open: [t: Template]; close: [] }>()

const COPY = {
  cloudAlternative: 'Or run it on Comfy Cloud, no downloads',
  partnerTitle: 'This workflow uses Partner Nodes',
  partnerText: 'Choose whether to run this workflow locally or in Comfy Cloud.',
  openInCloud: 'Open in Cloud',
  justOpen: 'Just open',
  open: 'Open',
  download: 'Download assets & open',
  getManually: 'Get it manually',
  installed: 'Installed',
  readyOnCloud: 'Ready on Cloud',
  offline: 'Offline',
  retry: 'Retry'
}

const targets = computed(() => targetsFor(template, { prefer: null }))
const target = computed(() => targets.value.find((x) => x.inst.id === inst.id))
const download = computed(() => {
  const d = downloadFor(template.id)
  return d && d.status !== 'cancelled' ? d : undefined
})
const rows = computed(() => modelRowsFor(template, inst, target.value, download.value))
const summary = computed(() => summarizeModels(rows.value, target.value))
const inputs = computed(() => inputsFor(template).filter((x) => x.kind !== 'text'))
const about = computed(() => aboutFor(template)[0] ?? '')

const userExpanded = ref<boolean>()
const expanded = computed(() => userExpanded.value ?? summary.value.attention)
function onToggle(e: Event): void {
  const open = (e.target as HTMLDetailsElement).open
  if (open !== expanded.value) userExpanded.value = open
}

const cloud = computed(() => {
  if (inst.kind === 'cloud') return undefined
  const c = targets.value.find((x) => x.inst.kind === 'cloud' && !x.inst.deployment)
  return c && c.state !== 'blocked' && c.state !== 'offline' ? c : undefined
})
const partner = computed(() => template.runs === 'cloud')

const remaining = computed(() => remainingGb(rows.value))
const offerDownload = computed(
  () =>
    inst.kind === 'local' &&
    rows.value.some((r) => r.state === 'toDownload' || r.state === 'failed')
)
const pending = ref(false)
const busy = computed(
  () => pending.value && Boolean(download.value) && download.value!.status !== 'failed'
)
const downloadLabel = computed(() =>
  remaining.value > 0 ? `${COPY.download} (${fmtGb(remaining.value)})` : COPY.download
)

watch(
  () => download.value?.status,
  (s) => {
    if (s !== 'done' || !pending.value) return
    pending.value = false
    emit('open', template)
  }
)

function getModels(): void {
  const d = download.value
  if (d?.status === 'failed') retry(d.id)
  else startDownload(template, inst, { opens: false })
}
function downloadAndOpen(): void {
  pending.value = true
  getModels()
}
function openInCloud(): void {
  const c = cloud.value
  if (!c) return
  emit('close')
  if (c.state === 'login') hostActions.signIn(() => openWithExample(template, c.inst))
  else openWithExample(template, c.inst)
}
const manualHref = (r: ModelRow): string =>
  `https://huggingface.co/models?search=${encodeURIComponent(r.name.replace(/\.\w+$/, ''))}`
const progressLine = (r: ModelRow): string => `${formatGb(r.gb * r.progress)} / ${formatGb(r.gb)}`

function fallback(e: Event): void {
  const img = e.target as HTMLImageElement
  const alt = PICTURES[0]?.src
  if (alt && img.src !== alt) img.src = alt
}
</script>

<template>
  <article
    class="ctd"
    :data-look="comfyTplLook.id"
    :aria-label="template.title"
    data-comfy-tpl-detail
  >
    <div class="ctd-main">
      <aside class="ctd-preview">
        <img :src="thumb(template.id)" alt="" @error="fallback" />
      </aside>
      <div class="ctd-side">
        <div class="ctd-what">
          <h2 class="ctd-title">{{ template.title }}</h2>
          <p v-if="about" class="ctd-about">{{ about }}</p>
          <TplNeedsChips v-if="inputs.length" :inputs="inputs" />
        </div>
        <div
          class="mar-tpl-runcard mar-tpl-check ctd-card"
          role="region"
          aria-label="Template requirements"
          data-comfy-tpl-checklist
        >
          <TplCheckRow
            v-if="rows.length"
            fold
            :tone="summary.tone"
            :open="expanded"
            data-tpl-check="models"
            @toggle="onToggle"
          >
            <span class="mar-tpl-total">{{ summary.title }}</span><span
              v-for="p in summary.parts"
              :key="p.id"
              class="mar-tpl-check-word ctd-word"
              :data-tone="p.tone"
              >· {{ p.text }}</span
            >
            <template #body>
              <ul class="ctd-models">
                <li
                  v-for="r in rows"
                  :key="r.name"
                  :class="(r.state === 'installed' || r.state === 'cloud') && 'is-done'"
                  :data-model-state="r.state"
                >
                  <span class="ctd-model-tile"><ComfyModel :size="16" /></span>
                  <span class="ctd-model-text">
                    <span class="ctd-model-name" :title="r.name">{{ r.name }}</span>
                    <span class="ctd-model-sub">{{ r.folder }} · {{ r.size }}</span>
                  </span>
                  <a
                    v-if="r.state === 'manual'"
                    class="ctd-manual"
                    :href="manualHref(r)"
                    target="_blank"
                    rel="noopener noreferrer"
                    >{{ COPY.getManually }}<ArrowUpRight :size="12"
                  /></a>
                  <button
                    v-else-if="r.state === 'toDownload'"
                    type="button"
                    class="rp-icon ctd-get"
                    :aria-label="`Download ${r.name}`"
                    @click="getModels"
                  >
                    <ArrowDownToLine :size="15" />
                  </button>
                  <span
                    v-else-if="r.state === 'installed' || r.state === 'cloud'"
                    class="ctd-done"
                    role="img"
                    :aria-label="r.state === 'cloud' ? COPY.readyOnCloud : COPY.installed"
                    :title="r.state === 'cloud' ? COPY.readyOnCloud : COPY.installed"
                    ><CircleCheck :size="15"
                  /></span>
                  <span v-else-if="r.state === 'failed'" class="ctd-failed">
                    <span class="ctd-badge is-bad">{{ DOWNLOAD_COPY.failed }}</span>
                    <button type="button" class="rp-btn ctd-retry" @click="getModels">
                      {{ COPY.retry }}
                    </button>
                  </span>
                  <span v-else-if="r.state === 'offline'" class="ctd-badge">{{
                    COPY.offline
                  }}</span>
                  <span v-else-if="r.state === 'queued'" class="ctd-badge">{{
                    DOWNLOAD_COPY.waiting
                  }}</span>
                  <span v-if="r.state === 'downloading'" class="ctd-progress">
                    <span class="ctd-bar"><i :style="{ width: `${r.progress * 100}%` }" /></span>
                    <span class="ctd-bytes">{{ progressLine(r) }}</span>
                  </span>
                </li>
              </ul>
            </template>
          </TplCheckRow>
          <TplCheckRow
            v-if="cloud"
            tone="info"
            :icon="Cloud"
            class="ctd-cloud"
            data-tpl-check="cloud"
          >
            {{ partner ? COPY.partnerTitle : COPY.cloudAlternative }}
            <template #sub>
              <span v-if="partner" class="mar-tpl-check-sub">{{ COPY.partnerText }}</span>
            </template>
            <template #action>
              <button type="button" class="rp-btn ctd-cloud-btn" @click="openInCloud">
                {{ COPY.openInCloud }}
              </button>
            </template>
          </TplCheckRow>
        </div>
      </div>
    </div>
    <footer class="ctd-foot">
      <button
        v-if="offerDownload || busy"
        type="button"
        class="rp-btn ctd-btn"
        :aria-disabled="busy"
        @click="emit('open', template)"
      >
        {{ COPY.justOpen }}
      </button>
      <button
        type="button"
        class="rp-btn is-inverted ctd-btn"
        :disabled="busy"
        data-comfy-tpl-primary
        @click="offerDownload ? downloadAndOpen() : emit('open', template)"
      >
        <LoaderCircle v-if="busy" :size="15" class="ctd-spin" />{{
          offerDownload || busy ? downloadLabel : COPY.open
        }}
      </button>
    </footer>
  </article>
</template>

<style>
.ctd {
  --tpl-ink: var(--color-base-foreground);
  --tpl-ok: var(--color-status-running);
  --tpl-warn: oklch(0.8 0.14 75);
  --tpl-danger: var(--color-status-danger, oklch(0.68 0.19 25));
  --mad-fill: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  display: flex;
  width: 100%;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}
.ctd-main {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-columns: minmax(280px, 5fr) minmax(0, 6fr);
}
.ctd-preview {
  min-height: 0;
  overflow-y: auto;
  padding: 8px 16px 32px 32px;
}
.ctd-preview img {
  display: block;
  width: 100%;
  border-radius: var(--mar-tab-radius);
  background: var(--rp-chip);
}
.ctd-side {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 24px;
  padding: 8px 32px 32px 16px;
}
.ctd[data-look='lines'] .ctd-main {
  box-shadow: inset 0 1px 0 var(--rp-line);
}
.ctd[data-look='lines'] .ctd-preview {
  padding: 32px;
  box-shadow: inset -1px 0 0 var(--rp-line);
}
.ctd[data-look='lines'] .ctd-side {
  padding: 32px;
}
.ctd[data-look='panel'] .ctd-side {
  margin: 8px 24px 24px 8px;
  padding: 20px 16px 16px 20px;
  border-radius: 14px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, var(--color-card-background));
}
.ctd-what {
  display: flex;
  min-height: 96px;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}
.ctd-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.ctd-about {
  margin: 0;
  color: var(--rp-meta);
  font-size: 13px;
  line-height: 20px;
  text-wrap: pretty;
}
.ctd-card {
  min-height: 0;
  flex-shrink: 1;
  overflow-y: auto;
}
.ctd-word[data-tone='warn'] {
  color: var(--tpl-warn);
}
.ctd-word[data-tone='block'] {
  color: var(--tpl-danger);
}
.ctd-word[data-tone='ok'] {
  color: var(--tpl-ok);
}
.ctd-word[data-tone='info'] {
  color: var(--color-muted-foreground);
}
.ctd-models {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0 8px 6px;
  list-style: none;
}
.ctd-models > li {
  display: grid;
  min-height: 56px;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 12px;
  padding: 8px;
  border-radius: 8px;
}
.ctd-models > li.is-done {
  opacity: 0.6;
}
.ctd-model-tile {
  display: flex;
  width: 40px;
  height: 40px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: var(--rp-chip);
  color: var(--rp-meta);
}
.ctd-model-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}
.ctd-model-name,
.ctd-model-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ctd-model-name {
  font-size: 13px;
}
.ctd-model-sub {
  color: var(--rp-meta);
  font-size: 12px;
}
.ctd-manual {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--rp-text);
  font-size: 12px;
  text-decoration: none;
}
.ctd-manual:hover {
  text-decoration: underline;
}
.ctd-done {
  display: inline-flex;
  width: 32px;
  justify-content: center;
  color: var(--tpl-ok);
}
.ctd-failed {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.ctd-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--rp-chip);
  color: var(--rp-meta);
  font-size: 12px;
  white-space: nowrap;
}
.ctd-badge.is-bad {
  background: color-mix(in oklch, var(--tpl-danger) 80%, transparent);
  color: #fff;
}
:root .proto-ui.proto-ui.proto-ui .ctd-retry {
  height: 26px;
}
.ctd-progress {
  display: grid;
  grid-column: 2 / -1;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}
.ctd-bar {
  height: 4px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--rp-chip-on);
}
.ctd-bar > i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-status-progress, oklch(0.62 0.17 250));
  transition: width 200ms linear;
}
.ctd-bytes {
  color: var(--rp-meta);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.ctd-cloud.mar-tpl-check-row {
  align-items: center;
}
.ctd-cloud .mar-tpl-check-icon {
  margin-top: 0;
}
:root .proto-ui.proto-ui.proto-ui .ctd-cloud-btn {
  height: 28px;
}
.ctd-foot {
  display: flex;
  min-height: 60px;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 14px 24px;
  box-shadow: inset 0 1px 0 var(--rp-line);
}
:root .proto-ui.proto-ui.proto-ui .ctd-btn {
  height: 36px;
  padding: 0 16px;
  font-size: 13px;
}
:root .proto-ui.proto-ui.proto-ui .ctd-btn:not(.is-inverted) {
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--rp-chip-on);
}
:root .proto-ui.proto-ui.proto-ui .ctd-btn:disabled {
  opacity: 0.7;
}
.ctd-spin {
  animation: ctd-spin 0.9s linear infinite;
}
@keyframes ctd-spin {
  to {
    rotate: 360deg;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ctd-spin {
    animation: none;
  }
  .ctd-bar > i {
    transition: none;
  }
}
</style>
