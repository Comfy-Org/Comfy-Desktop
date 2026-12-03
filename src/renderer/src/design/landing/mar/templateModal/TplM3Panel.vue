<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import {
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  ChevronDown,
  Cloud,
  Info,
  Laptop,
  Play,
  RotateCw,
  WifiOff,
  X
} from 'lucide-vue-next'
import { DialogClose, DialogDescription, DialogTitle } from 'reka-ui'
import ComfyCLogo from '../../../../components/icons/ComfyCLogo.vue'
import Tooltip from '../../ui/Tooltip.vue'
import type { ProtoInstance, Template } from '../../mock'
import MarSplitButton from '../pages/MarSplitButton.vue'
import MarModelRow from '../models/MarModelRow.vue'
import MarModelsHeader from '../models/MarModelsHeader.vue'
import { modelsStartOpen } from '../models/modelsList'
import type { CheckTone } from './checkTone'
import { CHECK_ICONS } from './checkTone'
import type { Component } from 'vue'
import { INPUT_ICONS } from './tplInputs'
import type { InputRow, ModelMark, ModelRow } from './tplRequirements'
import { fmtGb, minComfyShownFor, type TplInfo } from './templateData'
import { detailImproved } from '../details/detailPanel'
import './templateModal.css'

export interface M3Issue {
  tone: CheckTone
  text: string
  short: string
  fix?: string
  fixShort?: string
}

const props = defineProps<{
  template: Template
  info: TplInfo
  about: string
  models: ModelRow[]
  total: string
  inputs: InputRow[]
  modelsNote: string
  partner: boolean
  issue?: M3Issue
  primaryLabel: string
  primaryDisabled: boolean
  progress: number
  build?: ProtoInstance
  offline?: boolean
  openTooltip?: string
}>()
const emit = defineEmits<{
  open: []
  download: [model: string]
  downloadAll: []
  retry: [model: string]
  resume: [model: string]
  fix: []
}>()

const id = useId()
const aboutEl = ref<HTMLElement>()
const aboutOpen = ref(false)
const aboutLong = ref(false)
watch(
  [() => props.template.id, aboutEl],
  () => {
    aboutOpen.value = false
    void nextTick(() => {
      const el = aboutEl.value
      aboutLong.value = Boolean(el && el.scrollHeight > el.clientHeight + 1)
    })
  },
  { immediate: true }
)

const PENDING: ModelMark[] = ['missing', 'downloading', 'paused', 'stopped']
const pending = computed(() => props.models.filter((m) => PENDING.includes(m.mark)).length)
const modelsOpen = ref(true)
watch(
  () => props.template.id,
  () => {
    modelsOpen.value = modelsStartOpen(props.models.length)
  },
  { immediate: true }
)
const improved = computed(() => detailImproved.value)
const local = computed(() => props.build?.kind === 'local')
const missingGb = computed(() =>
  props.models.filter((m) => m.mark === 'missing').reduce((gb, m) => gb + gbOf(m.size), 0)
)
const getsModels = computed(() => local.value && missing.value > 0 && !props.offline)
const openSuffix = computed(() =>
  props.build && props.primaryLabel === 'Open' ? `on ${props.build.name}` : undefined
)
const MODELS_SHOWN = 4
const allModels = ref(false)
watch(
  () => props.template.id,
  () => (allModels.value = false)
)
const shownModels = computed(() =>
  improved.value && !allModels.value ? props.models.slice(0, MODELS_SHOWN) : props.models
)
const moreModels = computed(() =>
  improved.value ? Math.max(0, props.models.length - MODELS_SHOWN) : 0
)
const notice = computed(() => {
  if (!improved.value || !props.build || props.offline || props.issue) return ''
  if (stopped.value)
    return transferLine(stopped.value, 'stopped at', 'Try again here or from the canvas.')
  if (downloading.value)
    return transferLine(
      transferring.value.length,
      'downloading ·',
      'It opens now; downloads keep going in the background.'
    )
  if (paused.value)
    return transferLine(paused.value, 'paused at', 'Resume here or from the canvas.')
  if (!getsModels.value) return ''
  const count = `${missing.value} ${missing.value === 1 ? 'model' : 'models'} missing`
  const them = missing.value === 1 ? 'it' : 'them'
  return `${count} · ${fmtGb(missingGb.value)}. It opens now; download ${them} from the canvas.`
})
const transferring = computed(() =>
  props.models.filter((m) => ['downloading', 'paused', 'stopped'].includes(m.mark))
)
const transferPercent = computed(() => {
  const rows = transferring.value
  if (!rows.length) return 0
  return Math.round((rows.reduce((n, m) => n + m.progress, 0) / rows.length) * 100)
})
function transferLine(count: number, state: string, next: string): string {
  const models = `${count} ${count === 1 ? 'model' : 'models'}`
  return `${models} ${state} ${transferPercent.value}%. ${next}`
}
const minComfy = computed(() => minComfyShownFor(props.template).replace(/^v/, ''))
const allCloud = computed(
  () => props.models.length > 0 && props.models.every((m) => m.mark === 'cloud')
)
const allInstalled = computed(
  () => props.models.length > 0 && props.models.every((m) => m.mark === 'installed')
)
const missing = computed(() => props.models.filter((m) => m.mark === 'missing').length)
const gbOf = (size: string): number => {
  const n = parseFloat(size)
  if (!Number.isFinite(n)) return 0
  return /MB/i.test(size) ? n / 1000 : n
}
const pendingNote = computed(() => (pending.value ? props.modelsNote : ''))
const openTip = computed(
  () =>
    props.openTooltip ?? ((!improved.value && pendingNote.value) || `${props.primaryLabel} (Enter)`)
)
const downloading = computed(() => props.models.filter((m) => m.mark === 'downloading').length)
const stopped = computed(() => props.models.filter((m) => m.mark === 'stopped').length)
const paused = computed(() => props.models.filter((m) => m.mark === 'paused').length)
const totalInAction = computed(() => improved.value && missing.value > 1 && !props.offline)
const modelsState = computed(() => {
  if (stopped.value) return `${stopped.value} stopped`
  if (paused.value) return `${paused.value} paused`
  if (allCloud.value) return 'Nothing to download'
  if (allInstalled.value) return 'Installed'
  if (downloading.value) return `${downloading.value} downloading`
  if (missing.value > 1) return ''
  if (pending.value) return `${pending.value} to download`
  return ''
})

const MARK_TITLE: Record<ModelMark, string> = {
  installed: 'Installed',
  missing: 'Not on this build yet',
  downloading: 'Downloading',
  paused: 'Paused',
  stopped: 'Stopped',
  cloud: 'Ready on Cloud',
  none: ''
}
const RING = 2 * Math.PI * 6
const FLAG_ICONS: Record<CheckTone, Component> = { ...CHECK_ICONS, info: Info }
const OFFLINE_LINE = 'You’re offline. Downloads and Comfy Cloud need a connection.'
const compactUses = (uses: string): string => {
  const n = Number(uses.replace(/[^\d.]/g, ''))
  if (!Number.isFinite(n) || n < 1000) return uses
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}
</script>

<template>
  <aside class="mad-side mar-tpl3" aria-label="Workflow details" data-tpl-m3>
    <div class="mad-body mar-tpl3-body">
      <header class="mad-head mar-tpl3-head">
        <div class="mad-head-text">
          <DialogTitle class="mad-name">{{ template.title }}</DialogTitle>
          <DialogDescription class="mar-tpl-by mar-tpl-meta mar-tpl3-meta" data-tpl-m3-by>
            <span class="mar-tpl-meta-item"
              ><span class="mar-tpl-author"><ComfyCLogo :size="10" /></span>ComfyUI</span
            >
            <span class="mar-tpl-meta-item"><i />{{ info.useCase }}</span>
            <span class="mar-tpl-meta-item" :title="`${info.uses} uses`"
              ><i />{{ compactUses(info.uses) }} uses</span
            >
          </DialogDescription>
        </div>
        <DialogClose class="mad-icon mad-head-close" aria-label="Close" title="Close"
          ><X :size="16"
        /></DialogClose>
      </header>

      <section v-if="about" class="mar-tpl3-about">
        <p ref="aboutEl" :class="!aboutOpen && 'is-clamped'" data-tpl-m3-about>
          {{ about }}
        </p>
        <button
          v-if="aboutLong || aboutOpen"
          type="button"
          class="mar-tpl3-more"
          :aria-expanded="aboutOpen"
          @click="aboutOpen = !aboutOpen"
        >
          {{ aboutOpen ? 'Show less' : 'Show more'
          }}<ChevronDown :size="12" :class="aboutOpen && 'is-open'" />
        </button>
      </section>

      <section
        v-if="models.length"
        class="mar-tpl3-group mar-tpl3-card"
        :aria-labelledby="`${id}-models`"
        data-tpl-m3-models
      >
        <MarModelsHeader
          v-model:open="modelsOpen"
          :count="models.length"
          :label-id="`${id}-models`"
          :collapsible="!improved"
          :controls="`${id}-model-rows`"
          data-tpl-m3-models-head
        >
          <template #summary>
            <span v-if="modelsState" :class="allInstalled && 'mar-tpl3-ok'">{{ modelsState }}</span>
            <i v-if="modelsState" aria-hidden="true" />
            <span v-if="!totalInAction">{{ total }}</span>
          </template>
          <template v-if="missing > 1 && !offline" #actions>
            <button
              type="button"
              class="mar-tpl3-action"
              :class="improved && 'is-underlined'"
              data-tpl-m3-download-all
              @click="emit('downloadAll')"
            >
              {{ totalInAction ? `Download all · ${total}` : 'Download all' }}
            </button>
          </template>
        </MarModelsHeader>
        <ul v-show="improved || modelsOpen" :id="`${id}-model-rows`" class="mar-tpl3-rows">
          <MarModelRow
            v-for="m in shownModels"
            :key="m.name"
            :filename="m.name"
            :type="m.type"
            :size="m.size"
            :used-by="m.usedBy"
            :compact="improved"
            :data-mark="m.mark"
            data-tpl-m3-model
          >
            <span
              v-if="m.mark === 'installed'"
              class="mar-tpl3-mark is-ok"
              role="img"
              :aria-label="MARK_TITLE.installed"
              :title="MARK_TITLE.installed"
              ><Check :size="16"
            /></span>
            <span
              v-else-if="m.mark === 'cloud'"
              class="mar-tpl3-mark is-ok"
              role="img"
              :aria-label="MARK_TITLE.cloud"
              :title="MARK_TITLE.cloud"
              ><Check :size="16"
            /></span>
            <span
              v-else-if="m.mark === 'downloading'"
              class="mar-tpl3-mark"
              role="img"
              :aria-label="`${MARK_TITLE.downloading}, ${Math.round(m.progress * 100)}%`"
              :title="`${MARK_TITLE.downloading}, ${Math.round(m.progress * 100)}%`"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="6" class="mar-tpl3-ring-track" />
                <circle
                  cx="8"
                  cy="8"
                  r="6"
                  class="mar-tpl3-ring"
                  :stroke-dasharray="RING"
                  :stroke-dashoffset="RING * (1 - m.progress)"
                />
              </svg>
            </span>
            <span v-else-if="m.mark === 'paused'" class="mar-tpl3-paused" data-tpl-m3-paused
              >Paused<Tooltip v-if="!offline" content="Resume">
                <button
                  type="button"
                  class="mar-tpl3-mark is-button"
                  :aria-label="`Resume downloading ${m.name}, paused at ${Math.round(m.progress * 100)}%`"
                  data-tpl-m3-resume
                  @click="emit('resume', m.name)"
                >
                  <Play :size="15" />
                </button> </Tooltip
            ></span>
            <Tooltip v-else-if="m.mark === 'stopped' && !offline" content="Try again">
              <button
                type="button"
                class="mar-tpl3-mark is-button is-stopped"
                :aria-label="`Try downloading ${m.name} again, stopped at ${Math.round(m.progress * 100)}%`"
                data-tpl-m3-retry
                @click="emit('retry', m.name)"
              >
                <RotateCw :size="15" />
              </button>
            </Tooltip>
            <Tooltip v-else-if="m.mark === 'missing' && !offline" content="Download now">
              <button
                type="button"
                class="mar-tpl3-mark is-button"
                :aria-label="`Download ${m.name}`"
                data-tpl-m3-download
                @click="emit('download', m.name)"
              >
                <ArrowDownToLine :size="15" />
              </button>
            </Tooltip>
            <span v-else class="mar-tpl3-mark" />
          </MarModelRow>
        </ul>
        <button
          v-if="moreModels"
          type="button"
          class="mar-tpl3-more mar-tpl3-more-models"
          :aria-expanded="allModels"
          :aria-controls="`${id}-model-rows`"
          data-tpl-m3-more-models
          @click="allModels = !allModels"
        >
          {{ allModels ? 'Show less' : `Show ${moreModels} more`
          }}<ChevronDown :size="12" :class="allModels && 'is-open'" />
        </button>
      </section>
      <section v-else-if="partner" class="mar-tpl3-group mar-tpl3-card" data-tpl-m3-models>
        <h3 class="mar-tpl3-group-head"><span class="mar-tpl3-label">Models</span></h3>
        <p class="mar-tpl3-note">Runs a partner model through Comfy Cloud. Nothing to download.</p>
      </section>

      <section
        v-if="inputs.length"
        class="mar-tpl3-group mar-tpl3-card"
        :aria-labelledby="`${id}-inputs`"
        data-tpl-m3-inputs
      >
        <h3 class="mar-tpl3-group-head">
          <span :id="`${id}-inputs`" class="mar-tpl3-label">Inputs</span>
          <span class="mar-tpl3-count">{{ inputs.length }}</span>
        </h3>
        <ul class="mar-tpl3-badges">
          <Tooltip v-for="x in inputs" :key="x.key" :content="x.detail">
            <li class="mar-tpl3-badge" data-tpl-m3-input>
              <img v-if="x.pic" :src="x.pic" alt="" loading="lazy" draggable="false" />
              <component :is="INPUT_ICONS[x.kind]" v-else :size="14" />
              <span>{{ x.label }}</span>
              <span v-if="x.optional" class="mar-tpl3-badge-note">· optional</span>
              <span class="sr-only">, {{ x.detail }}</span>
            </li>
          </Tooltip>
        </ul>
      </section>
      <section
        class="mar-tpl3-group mar-tpl3-card"
        :aria-labelledby="`${id}-details`"
        data-tpl-m3-details
      >
        <h3 class="mar-tpl3-group-head">
          <span :id="`${id}-details`" class="mar-tpl3-label">Details</span>
        </h3>
        <dl class="mar-tpl3-kv">
          <div v-if="improved && info.model">
            <dt>Model</dt>
            <dd :title="info.model">{{ info.model }}</dd>
          </div>
          <div>
            <dt>License</dt>
            <dd :title="info.license">{{ info.license }}</dd>
          </div>
          <div v-if="improved && !partner && minComfy" data-tpl-m3-min-comfy>
            <dt>ComfyUI</dt>
            <dd>{{ minComfy }}+</dd>
          </div>
          <div v-if="info.tutorial">
            <dt>Tutorial</dt>
            <dd>
              <a
                class="mar-tpl3-link"
                :href="info.tutorial"
                target="_blank"
                rel="noreferrer"
                data-tpl-m3-tutorial
                >Watch<ArrowUpRight :size="12"
              /></a>
            </dd>
          </div>
        </dl>
      </section>
    </div>

    <footer class="mar-tpl3-foot" :class="improved && 'is-improved'">
      <div v-if="offline" class="mar-tpl3-flag" data-tone="info" role="status" data-tpl-m3-offline>
        <WifiOff :size="14" class="mar-tpl3-flag-icon" />
        <span class="mar-tpl3-flag-text">{{ OFFLINE_LINE }}</span>
      </div>
      <div
        v-else-if="issue"
        class="mar-tpl3-flag"
        :data-tone="issue.tone"
        role="status"
        data-tpl-status
      >
        <component :is="FLAG_ICONS[issue.tone]" :size="14" class="mar-tpl3-flag-icon" />
        <span class="mar-tpl3-flag-text" :title="issue.text"
          >{{ issue.short }}<span class="sr-only">. {{ issue.text }}</span></span
        >
        <button
          v-if="issue.fix"
          type="button"
          class="mar-tpl3-flag-fix"
          :aria-label="issue.fix"
          :title="issue.fix"
          data-tpl-fix
          @click="emit('fix')"
        >
          {{ issue.fixShort ?? issue.fix }}
        </button>
      </div>
      <div v-else-if="notice" class="mar-tpl3-flag" data-tone="info" role="status" data-tpl-m3-note>
        <Info :size="14" class="mar-tpl3-flag-icon" />
        <span class="mar-tpl3-flag-text">{{ notice }}</span>
      </div>
      <MarSplitButton
        class="mar-tpl3-split"
        :label="primaryLabel"
        :suffix="openSuffix"
        :icon="build?.kind === 'cloud' ? Cloud : Laptop"
        :disabled="primaryDisabled"
        menu-label="Choose the build to open"
        :tooltip="openTip"
        tooltip-side="top"
        :description="(!improved && pendingNote) || undefined"
        :style="{ '--p': progress }"
        data-tpl-primary
        @run="emit('open')"
      >
        <template v-if="$slots.picker" #more><slot name="picker" /></template>
      </MarSplitButton>
    </footer>
  </aside>
</template>
