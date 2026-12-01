<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { onClickOutside } from '@vueuse/core'
import { BookOpen, Check, ChevronDown, CircleCheck, Download, Package, X } from 'lucide-vue-next'
import { DialogClose, DialogDescription, DialogTitle } from 'reka-ui'
import LocationIcon from '../../ui/LocationIcon.vue'
import { hostActions, toast } from '../../useProto'
import type { Template } from '../../mock'
import type { ModelReq } from '../../fit'
import { markDownloaded } from '../templateOpen/installed'
import { fmtGb, type Target, type TplInfo } from './templateData'
import { bestMainChoice, mainChoices, mainSize, mainStatus, type MainChoice } from './mainTargets'

export interface SavedMeta {
  where: 'cloud' | 'local'
  place: string
  edited: string
  rows: [string, string][]
}

const props = defineProps<{
  template: Template
  info: TplInfo
  about: string
  needs: ModelReq[]
  total: number
  targets: Target[]
  minComfy: string
  prefer?: string
  saved?: SavedMeta
}>()

const DOWNLOAD_MS = 3200
const OPEN_MS = 600

const choices = computed(() => mainChoices(props.template, props.targets))
const pickedKey = ref<string>()
const selected = computed<MainChoice | undefined>(
  () =>
    choices.value.find((c) => c.key === pickedKey.value && !c.disabled) ??
    bestMainChoice(choices.value)
)
const shown = computed(() => selected.value ?? choices.value[0])
const partnerOnly = computed(() => props.template.runs === 'cloud')
const models = computed(() => props.needs)

const pending = ref(false)
const downloading = ref(false)
const progress = ref(0)
const menuOpen = ref(false)
const needsOpen = ref(false)
const aboutOpen = ref(false)
const aboutOverflows = ref(false)
const aboutText = ref<HTMLElement>()
const pickBox = ref<HTMLElement>()
onClickOutside(pickBox, () => (menuOpen.value = false))
let timer: ReturnType<typeof setInterval> | undefined

function preferredKey(): string | undefined {
  const own = choices.value.find((c) => c.target.inst.id === props.prefer && !c.disabled)
  return own?.key
}

function reset(): void {
  stopTimer()
  pickedKey.value = preferredKey()
  menuOpen.value = false
  needsOpen.value = false
  aboutOpen.value = false
  void nextTick(() => {
    const el = aboutText.value
    aboutOverflows.value = Boolean(el && el.scrollHeight > el.clientHeight + 1)
  })
}
watch(() => props.template.id, reset, { immediate: true })
onBeforeUnmount(stopTimer)

function stopTimer(): void {
  clearInterval(timer)
  timer = undefined
  pending.value = false
  downloading.value = false
  progress.value = 0
}

const status = (c: MainChoice): string => mainStatus(c, props.minComfy)
const size = (c: MainChoice): string => mainSize(props.template, c)

const needsSummary = computed(() => {
  if (partnerOnly.value) return 'Partner API on Comfy Cloud'
  const n = models.value.length
  if (!n) return 'Nothing to download'
  return `${n} ${n === 1 ? 'model' : 'models'} · ${fmtGb(props.total)}`
})
const needsNothing = computed(() => !partnerOnly.value && models.value.length === 0)
const needsState = computed<'installed' | 'downloads' | 'cloud' | undefined>(() => {
  const c = selected.value
  if (!c || models.value.length === 0) return undefined
  if (c.where === 'cloud') return 'cloud'
  if (c.state === 'missing') return 'downloads'
  return c.state === 'ready' ? 'installed' : undefined
})
const NEEDS_STATE = {
  installed: 'Installed',
  downloads: 'Downloads first',
  cloud: 'On Comfy Cloud'
}
const modelMissing = computed(
  () => selected.value?.where === 'local' && selected.value.state === 'missing'
)

const action = computed<{ label: string; disabled: boolean }>(() => {
  const c = selected.value
  if (!c) return { label: 'View on Comfy Hub', disabled: false }
  if (c.where === 'cloud') {
    if (c.state === 'signed-out') return { label: 'Log in to Comfy Cloud', disabled: false }
    return { label: 'Run on Comfy Cloud', disabled: c.state === 'offline' }
  }
  if (c.state === 'missing') return { label: 'Download and launch', disabled: false }
  const name = c.target.inst.name
  return { label: c.running ? `Open in ${name}` : `Launch ${name}`, disabled: false }
})

const note = computed(() => {
  const c = selected.value
  if (!c) return 'Add a build to open this workflow, or view it on Comfy Hub.'
  if (c.state === 'signed-out') return 'New accounts get free credits.'
  if (c.state === 'offline') return 'Comfy Cloud needs a connection.'
  if (c.state === 'missing')
    return `Downloads ${fmtGb(props.total)} once, then launches ${c.target.inst.name}.`
  return ''
})

const progressLabel = computed(
  () => `Downloading ${fmtGb(props.total * progress.value)} of ${fmtGb(props.total)}`
)

const detailRows = computed(() => {
  if (props.saved) return props.saved.rows
  const i = props.info
  const rows: [string, string | undefined][] = [
    ['Author', 'ComfyUI'],
    ['Model', i.model],
    ['Uses', i.uses],
    ['License', i.license],
    ['ComfyUI', props.minComfy ? `${props.minComfy}+` : undefined]
  ]
  return rows.filter((r): r is [string, string] => Boolean(r[1]))
})
const tutorialHost = computed(() => {
  const href = props.saved ? undefined : props.info.tutorial
  if (!href) return ''
  try {
    return new URL(href).hostname
  } catch {
    return 'Tutorial'
  }
})

function pick(c: MainChoice): void {
  if (c.disabled) return
  pickedKey.value = c.key
  menuOpen.value = false
}

function after(ms: number, done: () => void, onTick?: (p: number) => void): void {
  const t0 = Date.now()
  timer = setInterval(() => {
    const p = Math.min(1, (Date.now() - t0) / ms)
    onTick?.(p)
    if (p < 1) return
    clearInterval(timer)
    timer = undefined
    done()
  }, 40)
}

function launch(c: MainChoice): void {
  const inst = c.target.inst
  const title = props.template.title
  pending.value = true
  if (c.state === 'missing') {
    downloading.value = true
    after(
      DOWNLOAD_MS,
      () => {
        markDownloaded(props.template.id, inst.id)
        stopTimer()
        hostActions.launch(inst, title)
      },
      (p) => (progress.value = p)
    )
    return
  }
  after(OPEN_MS, () => {
    stopTimer()
    hostActions.launch(inst, title)
  })
}

function run(): void {
  if (pending.value || action.value.disabled) return
  const c = selected.value
  if (!c) {
    toast('Opens on Comfy Hub')
    return
  }
  if (c.state === 'signed-out') {
    hostActions.signIn()
    return
  }
  launch(c)
}

function cancelDownload(): void {
  stopTimer()
}

defineExpose({ run })
</script>

<template>
  <aside class="mad-side mar-tpl-main" aria-label="Workflow details" data-tpl-main>
    <div class="mad-body">
      <header class="mar-tpl-main-head">
        <div class="mar-tpl-main-head-text">
          <DialogTitle class="mar-tpl-main-title">{{ template.title }}</DialogTitle>
          <DialogDescription v-if="saved" class="mar-tpl-by">
            <LocationIcon :kind="saved.where" :size="12" />{{ saved.place }}<i />Edited
            {{ saved.edited }}
          </DialogDescription>
          <DialogDescription v-else class="mar-tpl-by">
            <span class="mar-tpl-main-avatar" aria-hidden="true">C</span>ComfyUI<i />{{
              info.useCase
            }}
          </DialogDescription>
        </div>
        <DialogClose class="mad-icon mar-tpl-main-close" aria-label="Close" data-tpl-main-close
          ><X :size="16"
        /></DialogClose>
      </header>

      <section v-if="about" class="mar-tpl-main-sec mar-tpl-main-about">
        <p ref="aboutText" :class="!aboutOpen && 'is-clamped'" data-tpl-main-about>
          {{ about }}
        </p>
        <button
          v-if="aboutOverflows || aboutOpen"
          type="button"
          class="mar-tpl-more"
          :aria-expanded="aboutOpen"
          @click="aboutOpen = !aboutOpen"
        >
          {{ aboutOpen ? 'Less' : 'More' }}
        </button>
      </section>

      <section class="mar-tpl-main-sec" data-tpl-main-open-in>
        <h3 class="mad-label">Open in</h3>
        <div v-if="choices.length" ref="pickBox" class="mad-pick mar-tpl-main-pick">
          <button
            type="button"
            class="mar-tpl-on"
            :aria-label="`Open in ${shown?.target.inst.name}. Change build`"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            :disabled="pending"
            data-tpl-main-target
            @click="menuOpen = !menuOpen"
          >
            <span class="mar-tpl-glyph">
              <LocationIcon :kind="shown?.where === 'cloud' ? 'cloud' : 'local'" :size="18" />
              <i v-if="shown?.running" />
            </span>
            <span class="mar-tpl-row-text">
              <span class="mar-tpl-row-name">{{ shown?.target.inst.name }}</span>
              <span class="mar-tpl-row-status" data-tpl-main-status>{{
                shown ? status(shown) : ''
              }}</span>
            </span>
            <span v-if="shown && size(shown)" class="mar-tpl-cost">{{ size(shown) }}</span>
            <ChevronDown :size="14" class="mar-tpl-main-chev" />
          </button>
          <div v-if="menuOpen" class="mad-menu mar-tpl-builds is-down" role="menu">
            <button
              v-for="c in choices"
              :key="c.key"
              type="button"
              role="menuitemradio"
              :aria-checked="c.key === selected?.key"
              :class="c.key === selected?.key && 'is-on'"
              :disabled="c.disabled"
              @click="pick(c)"
            >
              <LocationIcon :kind="c.where === 'cloud' ? 'cloud' : 'local'" :size="15" />
              <span class="mar-tpl-row-text">
                <span class="mar-tpl-row-name">{{ c.target.inst.name }}</span>
                <span class="mar-tpl-row-status">{{ status(c) }}</span>
              </span>
              <span class="mar-tpl-cost">{{ size(c) }}</span>
            </button>
          </div>
        </div>
        <p v-else class="mar-tpl-main-hint" data-tpl-main-no-target>
          Add a compatible local build to open this workflow on your computer.
        </p>
        <p v-if="partnerOnly" class="mar-tpl-main-hint mar-tpl-main-partner">
          <CircleCheck :size="13" />Uses a partner model that only runs on Comfy Cloud.
        </p>
      </section>

      <section class="mar-tpl-main-sec" data-tpl-main-needs>
        <h3 class="mad-label">What it needs</h3>
        <div class="mar-tpl-main-needs">
          <button
            type="button"
            class="mar-tpl-main-needs-row"
            :disabled="models.length === 0"
            :aria-expanded="needsOpen"
            @click="needsOpen = !needsOpen"
          >
            <span class="mar-tpl-total" :class="needsNothing && 'is-muted'">{{
              needsSummary
            }}</span>
            <span v-if="needsState" class="mar-tpl-state" :data-m="needsState">{{
              NEEDS_STATE[needsState]
            }}</span>
            <ChevronDown
              v-if="models.length"
              :size="14"
              class="mar-tpl-fold"
              :class="needsOpen && 'is-open'"
            />
          </button>
          <ul v-if="needsOpen && models.length" class="mar-tpl-main-models">
            <li v-for="m in models" :key="m.name">
              <Package :size="14" />
              <span class="mar-tpl-main-file" :title="m.name">{{ m.name }}</span>
              <span class="mar-tpl-main-size">{{ m.size }}</span>
              <Download v-if="modelMissing" :size="13" aria-label="Downloads first" />
              <Check v-else :size="13" />
            </li>
          </ul>
        </div>
      </section>

      <section class="mar-tpl-main-sec" data-tpl-main-details>
        <h3 class="mad-label">Details</h3>
        <dl class="mar-tpl-main-rows">
          <div v-for="[k, v] in detailRows" :key="k">
            <dt>{{ k }}</dt>
            <dd :title="v">{{ v }}</dd>
          </div>
          <div v-if="tutorialHost">
            <dt>Tutorial</dt>
            <dd>
              <a class="mar-tpl-tutorial" :href="info.tutorial" target="_blank" rel="noreferrer"
                ><BookOpen :size="12" />{{ tutorialHost }}</a
              >
            </dd>
          </div>
        </dl>
      </section>
    </div>

    <footer class="mad-actions mar-tpl-main-foot">
      <p v-if="note && !downloading" class="mar-tpl-main-note" data-tpl-main-note>{{ note }}</p>
      <div v-if="downloading" class="mar-tpl-main-progress-wrap">
        <div
          class="mar-tpl-main-progress"
          role="progressbar"
          :aria-valuenow="Math.round(progress * 100)"
          aria-valuemin="0"
          aria-valuemax="100"
          data-tpl-main-progress
        >
          <span class="mar-tpl-main-progress-fill" :style="{ width: `${progress * 100}%` }" />
          <span class="mar-tpl-main-progress-label">{{ progressLabel }}</span>
        </div>
        <button
          type="button"
          class="mar-tpl-main-cancel"
          aria-label="Cancel download"
          title="Cancel download"
          data-tpl-main-cancel
          @click="cancelDownload"
        >
          <X :size="15" />
        </button>
      </div>
      <button
        v-else
        type="button"
        class="mad-btn is-primary mar-tpl-go"
        data-tpl-primary
        :disabled="action.disabled || pending"
        @click="run"
      >
        <span>{{ pending ? 'Opening…' : action.label }}</span>
        <kbd v-if="!pending && !action.disabled">↵</kbd>
      </button>
    </footer>
  </aside>
</template>
