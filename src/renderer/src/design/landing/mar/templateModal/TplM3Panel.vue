<script setup lang="ts">
import { nextTick, ref, useId, watch } from 'vue'
import {
  ArrowDownToLine,
  BookOpen,
  ChevronDown,
  CircleCheck,
  CloudCheck,
  Link2,
  X
} from 'lucide-vue-next'
import { DialogClose, DialogDescription, DialogTitle } from 'reka-ui'
import ComfyCLogo from '../../../../components/icons/ComfyCLogo.vue'
import Tooltip from '../../ui/Tooltip.vue'
import type { Template } from '../../mock'
import { ComfyModel } from '../icons/comfyIcons'
import type { CheckTone } from './checkTone'
import { CHECK_ICONS } from './checkTone'
import { INPUT_ICONS } from './tplInputs'
import type { InputRow, ModelMark, ModelRow } from './tplRequirements'
import type { TplInfo } from './templateData'
import './templateModal.css'

export interface M3Issue {
  tone: CheckTone
  text: string
  fix?: string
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
}>()
const emit = defineEmits<{
  open: []
  download: [model: string]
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

const MARK_TITLE: Record<ModelMark, string> = {
  installed: 'Installed',
  missing: 'Not on this build yet',
  downloading: 'Downloading',
  cloud: 'Ready on Cloud',
  none: ''
}
const RING = 2 * Math.PI * 6
const usesLine = (uses: string): string => `${uses} uses`
</script>

<template>
  <aside class="mad-side mar-tpl3" aria-label="Workflow details" data-tpl-m3>
    <div class="mad-body mar-tpl3-body">
      <header class="mad-head mar-tpl3-head">
        <div class="mad-head-text">
          <DialogTitle class="mad-name">{{ template.title }}</DialogTitle>
          <DialogDescription class="mar-tpl-by mar-tpl-meta" data-tpl-m3-by>
            <span class="mar-tpl-meta-item"
              ><span class="mar-tpl-author"><ComfyCLogo :size="10" /></span>ComfyUI</span
            >
            <span class="mar-tpl-meta-item"><i />{{ info.useCase }}</span>
            <span class="mar-tpl-meta-item"><i />{{ usesLine(info.uses) }}</span>
            <span class="mar-tpl-meta-item" :title="`License: ${info.license}`"
              ><i />{{ info.license }}</span
            >
            <span v-if="info.tutorial" class="mar-tpl-meta-item"
              ><i /><a
                class="mar-tpl-tutorial"
                :href="info.tutorial"
                target="_blank"
                rel="noreferrer"
                ><BookOpen :size="12" />Tutorial</a
              ></span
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
        <p ref="aboutEl" :class="!aboutOpen && 'is-clamped'" data-tpl-m3-about>{{ about }}</p>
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
        class="mar-tpl3-group"
        :aria-labelledby="`${id}-models`"
        data-tpl-m3-models
      >
        <header class="mar-tpl3-group-head">
          <h3 :id="`${id}-models`">Models</h3>
          <span class="mar-tpl3-count">{{ models.length }}</span>
          <span class="mar-tpl3-total">{{ total }}</span>
        </header>
        <ul class="mar-tpl3-rows">
          <li v-for="m in models" :key="m.name" class="mar-tpl3-row" :data-mark="m.mark">
            <span class="mar-tpl3-tile"><ComfyModel :size="16" /></span>
            <span class="mar-tpl3-text">
              <span class="mar-tpl3-name" :title="m.name">{{ m.name }}</span>
              <span class="mar-tpl3-detail" :title="m.detail">{{ m.detail }}</span>
            </span>
            <span
              v-if="m.mark === 'installed'"
              class="mar-tpl3-mark is-ok"
              role="img"
              :aria-label="MARK_TITLE.installed"
              :title="MARK_TITLE.installed"
              ><CircleCheck :size="16"
            /></span>
            <span
              v-else-if="m.mark === 'cloud'"
              class="mar-tpl3-mark is-ok"
              role="img"
              :aria-label="MARK_TITLE.cloud"
              :title="MARK_TITLE.cloud"
              ><CloudCheck :size="16"
            /></span>
            <span
              v-else-if="m.mark === 'downloading'"
              class="mar-tpl3-mark"
              role="img"
              :aria-label="`${MARK_TITLE.downloading}, ${Math.round(m.progress * 100)}%`"
              :title="`${Math.round(m.progress * 100)}%`"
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
          </li>
        </ul>
        <p v-if="modelsNote" class="mar-tpl3-note" data-tpl-m3-note>{{ modelsNote }}</p>
      </section>
      <section v-else-if="partner" class="mar-tpl3-group" data-tpl-m3-models>
        <header class="mar-tpl3-group-head"><h3>Models</h3></header>
        <p class="mar-tpl3-note">Runs a partner model through Comfy Cloud. Nothing to download.</p>
      </section>

      <section
        v-if="inputs.length"
        class="mar-tpl3-group"
        :aria-labelledby="`${id}-inputs`"
        data-tpl-m3-inputs
      >
        <header class="mar-tpl3-group-head">
          <h3 :id="`${id}-inputs`">Inputs</h3>
          <span class="mar-tpl3-count">{{ inputs.length }}</span>
        </header>
        <ul class="mar-tpl3-rows">
          <li v-for="x in inputs" :key="x.key" class="mar-tpl3-row">
            <span class="mar-tpl3-tile" :class="x.pic && 'has-pic'">
              <img v-if="x.pic" :src="x.pic" alt="" loading="lazy" draggable="false" />
              <component :is="INPUT_ICONS[x.kind]" v-else :size="16" />
            </span>
            <span class="mar-tpl3-text">
              <span class="mar-tpl3-name">{{ x.label }}</span>
              <span class="mar-tpl3-detail" :title="x.detail">{{ x.detail }}</span>
            </span>
            <span v-if="x.optional" class="mar-tpl3-tag">Optional</span>
          </li>
        </ul>
      </section>
    </div>

    <footer class="mar-tpl3-foot">
      <div
        v-if="issue"
        class="mar-tpl-status mar-tpl3-issue"
        :data-tone="issue.tone"
        role="status"
        data-tpl-status
      >
        <component :is="CHECK_ICONS[issue.tone]" :size="14" class="mar-tpl-status-icon" />
        <span class="mar-tpl-status-text">{{ issue.text }}</span>
        <button
          v-if="issue.fix"
          type="button"
          class="mar-tpl-fix"
          data-tpl-fix
          @click="emit('fix')"
        >
          {{ issue.fix }}
        </button>
      </div>
      <slot name="picker" />
      <button
        type="button"
        class="mad-btn is-primary mar-tpl-go mar-tpl3-go"
        data-tpl-primary
        :disabled="primaryDisabled"
        :style="{ '--p': progress }"
        @click="emit('open')"
      >
        <span>{{ primaryLabel }}</span>
      </button>
    </footer>
  </aside>
</template>
