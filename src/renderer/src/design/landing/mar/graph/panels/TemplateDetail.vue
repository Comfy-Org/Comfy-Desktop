<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  Cloud,
  Link2,
  X
} from 'lucide-vue-next'
import type { ProtoInstance, Template } from '../../../mock'
import { thumb } from '../../../mock'
import { hostActions, toast } from '../../../useProto'
import { ComfyModel } from '../../icons/comfyIcons'
import '../../assets/AssetDetail.vue'
import TplCheckRow from '../../templateModal/TplCheckRow.vue'
import TplNeedsChips from '../../templateModal/TplNeedsChips.vue'
import { aboutFor, fmtGb, mediaFor, type Target } from '../../templateModal/templateData'
import { examplesFor } from '../../templateModal/tplExamples'
import TplExamplesStrip from '../../templateModal/TplExamplesStrip.vue'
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
import TemplateDetailActions from './TemplateDetailActions.vue'
import { createReusableTemplate, onClickOutside } from '@vueuse/core'
import LocationIcon from '../../../ui/LocationIcon.vue'
import { modelRowsFor, remainingGb, summarizeModels, type ModelRow } from './templateChecklist'
import TemplateDetailM3 from './TemplateDetailM3.vue'
import { can } from '../../../milestones'
import { catalogName } from '../../shell/sidebarSections'
import { tplM3Look } from '../../templateModal/tplM3Look'

const { template, inst } = defineProps<{ template: Template; inst: ProtoInstance }>()
const emit = defineEmits<{ open: [t: Template]; close: []; back: [] }>()

const COPY = {
  cloudAlternative: 'Or run it on Comfy Cloud',
  cloudNoDownloads: 'Nothing to download',
  partnerTitle: 'This workflow uses Partner Nodes',
  partnerText: 'Choose whether to run this workflow locally or in Comfy Cloud.',
  openInCloud: 'Open in Cloud',
  nothingToDownload: 'Nothing to download',
  downloadShort: 'Download & open',
  justOpen: 'Just open',
  open: 'Open',
  download: 'Download assets & open',
  getManually: 'Get it manually',
  installed: 'Installed',
  readyOnCloud: 'Ready on Cloud',
  offline: 'Offline',
  retry: 'Retry'
}

const [DefineChecklist, ChecklistCard] = createReusableTemplate<{ desk?: boolean }>()

const targets = computed(() => targetsFor(template, { prefer: null }))
const m3 = computed(() => can.value.library && tplM3Look.id === 'new')
const desktop = computed(() => comfyTplLook.id === 'desktop' || m3.value)
const examples = computed(() => (m3.value ? examplesFor(template, mediaFor(template)) : []))
const exampleAt = ref(0)
const stagePic = computed(() => examples.value[exampleAt.value]?.pic ?? thumb(template.id))
watch(
  () => template.id,
  () => (exampleAt.value = 0)
)
const pickedId = ref(inst.id)
const builds = computed(() =>
  targets.value.filter((x) => x.inst.kind === 'local' || !x.inst.deployment)
)
const active = computed<ProtoInstance>(() =>
  desktop.value ? (builds.value.find((x) => x.inst.id === pickedId.value)?.inst ?? inst) : inst
)
const target = computed(() => targets.value.find((x) => x.inst.id === active.value.id))
const onCloud = computed(() => active.value.kind === 'cloud')
const buildMenu = ref(false)
const buildBox = ref<HTMLElement>()
onClickOutside(buildBox, () => (buildMenu.value = false))
function pickBuild(x: Target): void {
  if (x.disabled) return
  pickedId.value = x.inst.id
  buildMenu.value = false
}
const buildSub = (x: Target): string =>
  x.disabled ? x.status : x.inst.kind === 'cloud' ? 'Cloud GPUs' : 'This Mac'
const download = computed(() => {
  const d = downloadFor(template.id)
  return d && d.status !== 'cancelled' ? d : undefined
})
const rows = computed(() => modelRowsFor(template, active.value, target.value, download.value))
const summary = computed(() => summarizeModels(rows.value, target.value))
const onlyToDownload = computed(
  () => summary.value.parts.length === 1 && summary.value.parts[0]?.id === 'toDownload'
)
const deskModelsLine = computed(() => {
  if (onCloud.value) return COPY.nothingToDownload
  return onlyToDownload.value ? `${summary.value.title} to download` : summary.value.title
})
const deskParts = computed(() => (onCloud.value || onlyToDownload.value ? [] : summary.value.parts))
const deskTone = computed(() => (onCloud.value ? 'ok' : summary.value.tone))
const modelsIcon = computed(() =>
  desktop.value && deskTone.value === 'info' ? ArrowDownToLine : undefined
)
const inputs = computed(() => inputsFor(template).filter((x) => x.kind !== 'text'))
const about = computed(() => aboutFor(template)[0] ?? '')

const userExpanded = ref<boolean>()
const expanded = computed(() => userExpanded.value ?? summary.value.attention)
function onToggle(e: Event): void {
  const open = (e.target as HTMLDetailsElement).open
  if (open !== expanded.value) userExpanded.value = open
}

const cloud = computed(() => {
  if (active.value.kind === 'cloud') return undefined
  const c = targets.value.find((x) => x.inst.kind === 'cloud' && !x.inst.deployment)
  return c && c.state !== 'blocked' && c.state !== 'offline' ? c : undefined
})
const partner = computed(() => template.runs === 'cloud')

const remaining = computed(() => remainingGb(rows.value))
const offerDownload = computed(
  () =>
    active.value.kind === 'local' &&
    rows.value.some((r) => r.state === 'toDownload' || r.state === 'failed')
)
const pending = ref(false)
const busy = computed(
  () => pending.value && Boolean(download.value) && download.value!.status !== 'failed'
)
const downloadLabel = computed(() =>
  remaining.value > 0 ? `${COPY.download} (${fmtGb(remaining.value)})` : COPY.download
)
const primaryLabel = computed(() =>
  offerDownload.value || busy.value ? downloadLabel.value : COPY.open
)
const deskPrimaryLabel = computed(() => {
  if (onCloud.value) return COPY.openInCloud
  if (!offerDownload.value && !busy.value) return COPY.open
  return remaining.value > 0
    ? `${COPY.downloadShort} · ${fmtGb(remaining.value)}`
    : COPY.downloadShort
})
function deskPrimary(): void {
  if (onCloud.value) openOn(active.value)
  else if (offerDownload.value) downloadAndOpen()
  else openHere()
}
function openHere(): void {
  if (active.value.id === inst.id) emit('open', template)
  else openOn(active.value)
}
function openOn(i: ProtoInstance): void {
  emit('close')
  if (target.value?.state === 'login') hostActions.signIn(() => openWithExample(template, i))
  else openWithExample(template, i)
}
const inPanel = computed(() => comfyTplLook.id !== 'lines')
const ratio = ref(1)
const natural = ref(0)
function measure(e: Event): void {
  const img = e.target as HTMLImageElement
  if (img.naturalWidth && img.naturalHeight) ratio.value = img.naturalWidth / img.naturalHeight
  natural.value = img.naturalWidth
}
const fitStyle = computed(() => ({
  '--r': ratio.value,
  '--natural-w': natural.value ? `${natural.value}px` : undefined
}))
function share(): void {
  void navigator.clipboard?.writeText(`https://comfy.org/templates/${template.id}`).catch(() => {})
  toast('Link copied')
}
function primary(): void {
  if (offerDownload.value) downloadAndOpen()
  else emit('open', template)
}

watch(
  () => download.value?.status,
  (s) => {
    if (s !== 'done' || !pending.value) return
    pending.value = false
    openHere()
  }
)

function getModels(): void {
  const d = download.value
  if (d?.status === 'failed') retry(d.id)
  else startDownload(template, active.value, { opens: false })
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
  <DefineChecklist v-slot="{ desk }">
    <div
      class="mar-tpl-runcard mar-tpl-check"
      role="region"
      aria-label="Template requirements"
      data-comfy-tpl-checklist
    >
      <div v-if="desk" ref="buildBox" class="mad-pick ctd-pick" data-comfy-tpl-build>
        <button
          type="button"
          class="mar-tpl-on"
          :data-s="target?.state"
          :aria-label="`Open in ${active.name}. Change build`"
          aria-haspopup="menu"
          :aria-expanded="buildMenu"
          :disabled="busy || builds.length < 2"
          @click="buildMenu = !buildMenu"
        >
          <span class="mar-tpl-glyph">
            <LocationIcon :kind="active.kind === 'cloud' ? 'cloud' : 'local'" :size="18" />
            <i v-if="active.state === 'running'" />
          </span>
          <span class="mar-tpl-row-text">
            <span class="mar-tpl-row-name">{{ active.name }}</span>
            <span class="mar-tpl-row-status">{{ target ? buildSub(target) : '' }}</span>
          </span>
          <ChevronDown v-if="builds.length > 1" :size="14" class="mar-tpl-chev" />
        </button>
        <div v-if="buildMenu" class="mad-menu mar-tpl-builds is-up" role="menu">
          <button
            v-for="x in builds"
            :key="x.inst.id"
            type="button"
            role="menuitemradio"
            :aria-checked="x.inst.id === active.id"
            :class="x.inst.id === active.id && 'is-on'"
            :disabled="x.disabled"
            :data-s="x.state"
            @click="pickBuild(x)"
          >
            <LocationIcon :kind="x.inst.kind === 'cloud' ? 'cloud' : 'local'" :size="15" />
            <span class="mar-tpl-row-text">
              <span class="mar-tpl-row-name">{{ x.inst.name }}</span>
              <span class="mar-tpl-row-status">{{ buildSub(x) }}</span>
            </span>
          </button>
        </div>
      </div>
      <TplCheckRow
        v-if="rows.length"
        fold
        :tone="desk ? deskTone : summary.tone"
        :icon="desk ? modelsIcon : undefined"
        :open="expanded"
        data-tpl-check="models"
        @toggle="onToggle"
      >
        <span class="mar-tpl-total">{{ desk ? deskModelsLine : summary.title }}</span
        ><span
          v-for="p in desk ? deskParts : summary.parts"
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
              <span v-else-if="r.state === 'offline'" class="ctd-badge">{{ COPY.offline }}</span>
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
        v-if="!desk && cloud && (partner || offerDownload)"
        tone="info"
        :icon="Cloud"
        class="ctd-cloud"
        data-tpl-check="cloud"
      >
        {{ partner ? COPY.partnerTitle : COPY.cloudAlternative }}
        <template #sub>
          <span class="mar-tpl-check-sub">{{
            partner ? COPY.partnerText : COPY.cloudNoDownloads
          }}</span>
        </template>
        <template #action>
          <button type="button" class="rp-btn ctd-cloud-btn" @click="openInCloud">
            {{ COPY.openInCloud }}
          </button>
        </template>
      </TplCheckRow>
    </div>
  </DefineChecklist>
  <article
    v-if="desktop"
    class="ctd ctd-desk mar-tpl"
    :aria-label="template.title"
    data-comfy-tpl-detail
  >
    <section class="mad-stage" data-comfy-tpl-preview>
      <header class="mad-bar">
        <div class="mar-pseg ctd-desk-back">
          <button type="button" class="mar-pseg-btn" @click="emit('back')">
            <ArrowLeft :size="14" />{{ can.library ? catalogName : 'Templates' }}
          </button>
        </div>
      </header>
      <div class="mad-view">
        <div class="mad-fit" :class="natural > 0 && 'is-natural'" :style="fitStyle">
          <div class="mad-media">
            <img :src="stagePic" alt="" @load="measure" @error="fallback" />
          </div>
        </div>
      </div>
      <footer v-if="examples.length" class="mad-foot">
        <TplExamplesStrip :examples="examples" :at="exampleAt" @pick="exampleAt = $event" />
      </footer>
    </section>
    <TemplateDetailM3
      v-if="m3"
      :template="template"
      :inst="inst"
      @open="emit('open', $event)"
      @close="emit('close')"
    />
    <aside v-else class="mad-side" aria-label="Template details" data-comfy-tpl-side>
      <div class="mad-body">
        <header class="mad-head">
          <div class="mad-head-text">
            <h2 class="mad-name is-clamped">{{ template.title }}</h2>
          </div>
          <button
            type="button"
            class="mad-icon mar-tpl-head-btn"
            aria-label="Copy link"
            title="Copy link"
            @click="share"
          >
            <Link2 :size="15" />
          </button>
          <button
            type="button"
            class="mad-icon mad-head-close"
            aria-label="Close"
            title="Close"
            @click="emit('close')"
          >
            <X :size="16" />
          </button>
        </header>
        <section class="mad-sec">
          <div v-if="about" class="mar-tpl-about is-plain">
            <p class="is-clamped">{{ about }}</p>
          </div>
          <TplNeedsChips v-if="inputs.length" :inputs="inputs" />
        </section>
      </div>
      <footer class="mad-actions">
        <ChecklistCard :desk="true" />
        <button
          type="button"
          class="mad-btn is-primary mar-tpl-go"
          :disabled="busy"
          data-comfy-tpl-primary
          @click="deskPrimary"
        >
          <span>{{ deskPrimaryLabel }}</span>
        </button>
        <button
          v-if="offerDownload || busy"
          type="button"
          class="mad-btn"
          data-comfy-tpl-just-open
          @click="emit('open', template)"
        >
          <span>{{ COPY.justOpen }}</span>
        </button>
      </footer>
    </aside>
  </article>
  <article
    v-else
    class="ctd"
    :data-look="comfyTplLook.id"
    :aria-label="template.title"
    data-comfy-tpl-detail
  >
    <div class="ctd-main">
      <aside class="ctd-preview" data-comfy-tpl-preview>
        <img :src="thumb(template.id)" alt="" @error="fallback" />
      </aside>
      <div class="ctd-side" data-comfy-tpl-side>
        <div class="ctd-what">
          <h2 class="ctd-title">{{ template.title }}</h2>
          <p v-if="about" class="ctd-about">{{ about }}</p>
          <TplNeedsChips v-if="inputs.length" :inputs="inputs" />
        </div>
        <ChecklistCard class="ctd-card" />
        <TemplateDetailActions
          v-if="inPanel"
          :offer-download="offerDownload"
          :busy="busy"
          :primary-label="primaryLabel"
          :just-open-label="COPY.justOpen"
          @primary="primary"
          @just-open="emit('open', template)"
        />
      </div>
    </div>
    <footer v-if="!inPanel" class="ctd-foot">
      <TemplateDetailActions
        :offer-download="offerDownload"
        :busy="busy"
        :primary-label="primaryLabel"
        :just-open-label="COPY.justOpen"
        @primary="primary"
        @just-open="emit('open', template)"
      />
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
}
.ctd[data-look='lines'] .ctd-main {
  box-shadow: inset 0 1px 0 var(--rp-line);
}
.ctd[data-look='lines'] .ctd-preview {
  padding: 24px;
  box-shadow: inset -1px 0 0 var(--rp-line);
}
.ctd[data-look='lines'] .ctd-side {
  padding: 24px;
}
.ctd[data-look='lines'] .ctd-title {
  text-box-trim: trim-start;
  text-box-edge: cap alphabetic;
}
.ctd[data-look='panel'] .ctd-main {
  grid-template-columns: minmax(0, 1fr) clamp(320px, 40%, 380px);
  gap: 16px;
  padding: 0 24px 24px;
}
.ctd[data-look='panel'] .ctd-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: 24px;
  border-radius: 14px;
  background: var(--color-content-background);
}
.ctd[data-look='panel'] .ctd-preview img {
  width: auto;
  max-width: 100%;
  height: auto;
  max-height: 100%;
  object-fit: contain;
}
.ctd[data-look='panel'] .ctd-side {
  gap: 10px;
  padding: 20px 20px 16px;
  border-radius: 14px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, var(--color-card-background));
}
.rp-dialog-main:has(> .rp-dialog-body > .ctd) > .rp-dialog-head {
  padding-right: 24px;
}
:root
  .proto-ui.proto-ui.proto-ui
  .rp-dialog-main:has(> .rp-dialog-body > .ctd)
  > .rp-dialog-head
  > .rp-icon:last-child {
  margin-right: -7px;
}
:root .proto-ui .ctd-desk.mar-tpl {
  border-radius: 0;
  background: none;
  backdrop-filter: none;
  box-shadow: none;
}
.ctd-desk {
  display: grid;
  width: 100%;
  min-height: 0;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) clamp(380px, 32vw, 440px);
  gap: 8px;
  padding: 8px;
}
.ctd-desk .mad-stage {
  margin: -8px 0 -8px -8px;
}
.ctd-desk .mad-actions {
  gap: 12px;
  padding-top: 16px;
}
.ctd-desk .mar-tpl-runcard {
  --rc-radius: 10px;
  --rc-pad: 12px;
  --rc-gap: 12px;
  --rc-row: 56px;
  --rc-hover: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  padding: 0;
  border-radius: var(--rc-radius);
}
.ctd-desk .ctd-pick {
  position: relative;
}
.ctd-desk .ctd-pick::after {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 1px;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  content: '';
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk .ctd-pick > .mar-tpl-on {
  min-height: var(--rc-row);
  column-gap: var(--rc-gap);
  padding: 10px var(--rc-pad);
  border-radius: var(--rc-radius) var(--rc-radius) 0 0;
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk .ctd-pick > .mar-tpl-on:not(:disabled):hover,
:root .proto-ui.proto-ui.proto-ui .ctd-desk .ctd-pick > .mar-tpl-on[aria-expanded='true'] {
  background: var(--rc-hover);
}
.ctd-desk .ctd-pick > .mar-tpl-on:focus-visible {
  outline-offset: -2px;
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk [data-tpl-check='models'] > summary {
  min-height: var(--rc-row);
  grid-template-columns: 32px minmax(0, 1fr) auto 14px;
  align-items: center;
  column-gap: var(--rc-gap);
  padding: 10px var(--rc-pad);
  border-radius: 0 0 var(--rc-radius) var(--rc-radius);
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk [data-tpl-check='models'][open] > summary {
  border-radius: 0;
}
.ctd-desk [data-tpl-check='models'] > summary:hover {
  background: var(--rc-hover);
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk [data-tpl-check='models'] .mar-tpl-fold {
  grid-row: 1;
  grid-column: 4;
  margin: 0;
}
:root[data-mar-ui='on'] .proto-ui.proto-ui.proto-ui .mad-bar .ctd-desk-back.mar-pseg,
:root[data-mar-ui='on'][data-ds-theme='light']
  .proto-ui.proto-ui.proto-ui
  .mad-bar
  .ctd-desk-back.mar-pseg,
:root .proto-ui.proto-ui.proto-ui .ctd-desk-back.mar-pseg {
  border: 0;
  background: transparent;
  box-shadow: none;
  backdrop-filter: none;
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk [data-tpl-check='models'] .mar-tpl-check-icon {
  justify-self: center;
  margin: 0;
}
.ctd-desk .ctd-models {
  padding: 0 0 4px;
}
.ctd-desk .ctd-models > li {
  column-gap: 8px;
  padding: 8px var(--rc-pad) 8px 8px;
  border-radius: 0;
}
.ctd-desk .mad-view {
  inset: 64px 32px 72px;
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk-back .mar-pseg-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 11px 0 8px;
}
:root .proto-ui.proto-ui.proto-ui .ctd-desk-back .mar-pseg-btn:hover {
  color: var(--color-base-foreground);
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
  font-size: var(--text-base);
  font-weight: 600;
  line-height: 24px;
}
.ctd-about {
  margin: 0;
  color: var(--rp-meta);
  font-size: var(--text-sm);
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
  font-size: var(--text-sm);
}
.ctd-model-sub {
  color: var(--rp-meta);
  font-size: var(--text-xs);
}
.ctd-manual {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--rp-text);
  font-size: var(--text-xs);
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
  font-size: var(--text-xs);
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
  font-size: var(--text-xs);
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
  padding: 12px 24px;
  box-shadow: inset 0 1px 0 var(--rp-line);
}
.ctd-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}
:root .proto-ui.proto-ui.proto-ui .ctd-btn {
  height: 36px;
  padding: 0 16px;
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .ctd-btn:not(.is-inverted) {
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--rp-chip-on);
}
:root .proto-ui.proto-ui.proto-ui .ctd-btn:disabled {
  opacity: 0.7;
}
.ctd:not([data-look='lines']) .ctd-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
:root .proto-ui.proto-ui.proto-ui .ctd:not([data-look='lines']) .ctd-btn {
  justify-content: center;
  padding: 0 12px;
  border-radius: 10px;
}
:root .proto-ui.proto-ui.proto-ui .ctd:not([data-look='lines']) .ctd-btn.is-primary {
  order: -1;
}
:root .proto-ui.proto-ui.proto-ui .ctd:not([data-look='lines']) .ctd-btn:not(.is-inverted) {
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  box-shadow: none;
}
:root .proto-ui.proto-ui.proto-ui .ctd:not([data-look='lines']) .ctd-btn:not(.is-inverted):hover {
  background: color-mix(in oklch, var(--color-base-foreground) 11%, transparent);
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
