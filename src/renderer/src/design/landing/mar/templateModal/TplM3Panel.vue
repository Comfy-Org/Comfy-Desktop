<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import {
  ArrowDownToLine,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  CircleCheck,
  Cloud,
  CloudCheck,
  Laptop,
  Link2,
  Scale,
  X
} from 'lucide-vue-next'
import { DialogClose, DialogDescription, DialogTitle } from 'reka-ui'
import ComfyCLogo from '../../../../components/icons/ComfyCLogo.vue'
import Tooltip from '../../ui/Tooltip.vue'
import { ComfyModel } from '../icons/comfyIcons'
import type { ProtoInstance, Template } from '../../mock'
import MarSplitButton from '../pages/MarSplitButton.vue'
import type { CheckTone } from './checkTone'
import { CHECK_ICONS } from './checkTone'
import { INPUT_ICONS } from './tplInputs'
import type { InputRow, ModelMark, ModelRow } from './tplRequirements'
import type { TplInfo } from './templateData'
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
}>()
const emit = defineEmits<{
  open: []
  download: [model: string]
  downloadAll: []
  fix: []
  share: []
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

const PENDING: ModelMark[] = ['missing', 'downloading']
const pending = computed(() => props.models.filter((m) => PENDING.includes(m.mark)).length)
const MODELS_OPEN_MAX = 8
const modelsOpen = ref(true)
watch(
  () => props.template.id,
  () => {
    modelsOpen.value = props.models.length <= MODELS_OPEN_MAX
  },
  { immediate: true }
)
const openSuffix = computed(() =>
  props.build && props.primaryLabel === 'Open' ? `on ${props.build.name}` : undefined
)
const allCloud = computed(
  () => props.models.length > 0 && props.models.every((m) => m.mark === 'cloud')
)
const allInstalled = computed(
  () => props.models.length > 0 && props.models.every((m) => m.mark === 'installed')
)
const missing = computed(() => props.models.filter((m) => m.mark === 'missing').length)
const pendingNote = computed(() => (pending.value ? props.modelsNote : ''))
const openTip = computed(() => pendingNote.value || `${props.primaryLabel} (Enter)`)
const downloading = computed(() => props.models.filter((m) => m.mark === 'downloading').length)
const modelsState = computed(() => {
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
  cloud: 'Ready on Cloud',
  none: ''
}
const RING = 2 * Math.PI * 6
const extensionAt = (name: string): number => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? dot : name.length
}
const TAIL_CHARS = 6
const stemOf = (name: string): string => name.slice(0, extensionAt(name))
const nameHead = (name: string): string => stemOf(name).slice(0, -TAIL_CHARS)
const nameTail = (name: string): string => stemOf(name).slice(-TAIL_CHARS)
const modelTitle = (m: ModelRow): string => `${m.name}\n${m.role} · ${m.size}`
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
        <Tooltip content="Copy link">
          <button
            type="button"
            class="mad-icon mar-tpl-head-btn"
            aria-label="Copy link"
            @click="emit('share')"
          >
            <Link2 :size="15" />
          </button>
        </Tooltip>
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
          }}<ChevronDown :size="14" :class="aboutOpen && 'is-open'" />
        </button>
      </section>

      <section
        v-if="models.length"
        class="mar-tpl3-group mar-tpl3-card"
        :aria-labelledby="`${id}-models`"
        data-tpl-m3-models
      >
        <h3
          class="mar-tpl3-group-head is-toggle"
          data-tpl-m3-models-head
          @click="modelsOpen = !modelsOpen"
        >
          <button
            type="button"
            class="mar-tpl3-toggle"
            :aria-expanded="modelsOpen"
            :aria-controls="`${id}-model-rows`"
            data-tpl-m3-models-toggle
          >
            <span :id="`${id}-models`" class="mar-tpl3-label">Models</span>
            <span class="mar-tpl3-count">{{ models.length }}</span>
            <span class="mar-tpl3-sum" data-tpl-m3-models-sum>
              <CloudCheck v-if="allCloud" :size="14" class="mar-tpl3-ok" />
              <CircleCheck v-else-if="allInstalled" :size="14" class="mar-tpl3-ok" />
              <span v-if="modelsState">{{ modelsState }}</span>
              <i v-if="modelsState" aria-hidden="true" />
              <span>{{ total }}</span>
            </span>
          </button>
          <button
            v-if="missing > 1"
            type="button"
            class="mar-tpl3-action"
            data-tpl-m3-download-all
            @click.stop="emit('downloadAll')"
          >
            Download all
          </button>
          <ChevronDown
            :size="14"
            class="mar-tpl3-chev"
            :class="modelsOpen && 'is-open'"
            aria-hidden="true"
          />
        </h3>
        <ul v-show="modelsOpen" :id="`${id}-model-rows`" class="mar-tpl3-rows">
          <li
            v-for="m in models"
            :key="m.name"
            class="mar-tpl3-row is-model"
            :data-mark="m.mark"
            data-tpl-m3-model
          >
            <span class="mar-tpl3-tile"><ComfyModel :size="16" /></span>
            <span class="mar-tpl3-text">
              <span class="mar-tpl3-file" :title="modelTitle(m)"
                ><span class="mar-tpl3-file-head">{{ nameHead(m.name) }}</span
                ><span class="mar-tpl3-file-tail">{{ nameTail(m.name) }}</span></span
              >
              <span class="mar-tpl3-sub" :title="m.role">{{ m.role }}</span>
            </span>
            <span class="mar-tpl3-size">{{ m.size }}</span>
            <span
              v-if="m.mark === 'installed'"
              class="mar-tpl3-mark is-ok"
              role="img"
              :aria-label="MARK_TITLE.installed"
              :title="MARK_TITLE.installed"
              ><CircleCheck :size="15"
            /></span>
            <span
              v-else-if="m.mark === 'cloud'"
              class="mar-tpl3-mark is-ok"
              role="img"
              :aria-label="MARK_TITLE.cloud"
              :title="MARK_TITLE.cloud"
              ><CloudCheck :size="15"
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
            <Tooltip v-else-if="m.mark === 'missing'" content="Download now">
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
          </li>
        </ul>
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
        <ul class="mar-tpl3-rows">
          <li v-for="x in inputs" :key="x.key" class="mar-tpl3-row is-input">
            <span class="mar-tpl3-tile" :class="x.pic && 'has-pic'">
              <img v-if="x.pic" :src="x.pic" alt="" loading="lazy" draggable="false" />
              <component :is="INPUT_ICONS[x.kind]" v-else :size="16" />
            </span>
            <span class="mar-tpl3-input" :title="x.detail"
              ><span class="mar-tpl3-name">{{ x.label }}</span
              ><span v-if="x.optional" class="mar-tpl3-tag">Optional</span
              ><span class="sr-only">, {{ x.detail }}</span></span
            >
          </li>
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
        <ul class="mar-tpl3-rows">
          <li class="mar-tpl3-row is-fact">
            <span class="mar-tpl3-glyph"><Scale :size="16" /></span>
            <span class="mar-tpl3-fact-label">License</span>
            <span class="mar-tpl3-fact-value">{{ info.license }}</span>
          </li>
          <li v-if="info.tutorial" class="mar-tpl3-row is-fact">
            <span class="mar-tpl3-glyph"><BookOpen :size="16" /></span>
            <span class="mar-tpl3-fact-label">Tutorial</span>
            <span class="mar-tpl3-fact-value"
              ><a
                class="mar-tpl3-link"
                :href="info.tutorial"
                target="_blank"
                rel="noreferrer"
                data-tpl-m3-tutorial
                >Watch<ArrowUpRight :size="13" /></a
            ></span>
          </li>
        </ul>
      </section>
    </div>

    <footer class="mar-tpl3-foot">
      <div v-if="issue" class="mar-tpl3-flag" :data-tone="issue.tone" role="status" data-tpl-status>
        <component :is="CHECK_ICONS[issue.tone]" :size="14" class="mar-tpl3-flag-icon" />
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
      <MarSplitButton
        class="mar-tpl3-split"
        :label="primaryLabel"
        :suffix="openSuffix"
        :icon="build?.kind === 'cloud' ? Cloud : Laptop"
        :disabled="primaryDisabled"
        menu-label="Choose the build to open"
        :tooltip="openTip"
        tooltip-side="top"
        :description="pendingNote || undefined"
        :style="{ '--p': progress }"
        data-tpl-primary
        @run="emit('open')"
      >
        <template v-if="$slots.picker" #more><slot name="picker" /></template>
      </MarSplitButton>
    </footer>
  </aside>
</template>
