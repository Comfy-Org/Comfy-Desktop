<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { onClickOutside } from '@vueuse/core'
import { BookOpen, Check, ChevronDown, CircleCheck, Download, Package, X } from 'lucide-vue-next'
import { DialogClose, DialogDescription, DialogRoot, DialogTitle } from 'reka-ui'
import ComfyCLogo from '../../../../components/icons/ComfyCLogo.vue'
import Button from '../../ui/Button.vue'
import DialogContent from '../../ui/DialogContent.vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import { hostActions, toast } from '../../useProto'
import type { Template } from '../../mock'
import type { ModelReq } from '../../fit'
import { startDownload } from '../downloads/templateDownloads'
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

const OPEN_MS = 700
const CONFIRM_DOWNLOAD_ABOVE_GB = 1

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
const downloadsHere = computed(
  () => selected.value?.where === 'local' && selected.value.state === 'missing'
)

const pending = ref(false)
const confirming = ref(false)
const menuOpen = ref(false)
const needsOpen = ref(false)
const aboutOpen = ref(false)
const aboutOverflows = ref(false)
const aboutText = ref<HTMLElement>()
const pickBox = ref<HTMLElement>()
onClickOutside(pickBox, () => (menuOpen.value = false))
let timer: ReturnType<typeof setTimeout> | undefined

function preferredKey(): string | undefined {
  return choices.value.find((c) => c.target.inst.id === props.prefer && !c.disabled)?.key
}

function reset(): void {
  stopTimer()
  pickedKey.value = preferredKey()
  menuOpen.value = false
  needsOpen.value = false
  aboutOpen.value = false
  confirming.value = false
  void nextTick(() => {
    const el = aboutText.value
    aboutOverflows.value = Boolean(el && el.scrollHeight > el.clientHeight + 1)
  })
}
watch(() => props.template.id, reset, { immediate: true })
onBeforeUnmount(stopTimer)

function stopTimer(): void {
  clearTimeout(timer)
  timer = undefined
  pending.value = false
}

const status = (c: MainChoice): string => mainStatus(c, props.minComfy)
const size = (c: MainChoice): string => mainSize(props.template, c)

const needsSummary = computed(() => {
  if (partnerOnly.value) return 'Partner API on Comfy Cloud'
  const n = models.value.length
  if (!n) return 'Nothing to download'
  const count = `${n} ${n === 1 ? 'model' : 'models'}`
  const c = selected.value
  if (downloadsHere.value && c) return `${count} · ${c.missing} to download`
  if (c?.where === 'cloud') return `${count} · on Comfy Cloud`
  if (c?.state === 'ready') return `${count} · all installed`
  return count
})
const needsSize = computed(() => (models.value.length ? fmtGb(props.total) : ''))
const needsNothing = computed(() => !partnerOnly.value && models.value.length === 0)
const needsExpanded = computed(() => needsOpen.value && models.value.length > 0)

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
    return `Downloads ${fmtGb(props.total)} and opens it in ${c.target.inst.name}. Models can finish after it opens.`
  return ''
})

const confirmTitle = computed(() => `Download ${fmtGb(props.total)}?`)
const confirmBody = computed(() => {
  const c = selected.value
  if (!c) return ''
  const name = c.target.inst.name
  return c.missing === 1
    ? `${name} needs 1 model it doesn’t have yet. It downloads once, then ${name} launches.`
    : `${name} needs ${c.missing} models it doesn’t have yet. They download once, then ${name} launches.`
})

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

function launch(c: MainChoice): void {
  const inst = c.target.inst
  pending.value = true
  timer = setTimeout(() => {
    stopTimer()
    if (c.state === 'missing') startDownload(props.template, inst, { opens: false })
    hostActions.launch(inst, props.template.title)
  }, OPEN_MS)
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

function runFromKey(): void {
  if (pending.value || confirming.value || action.value.disabled) return
  if (downloadsHere.value && props.total > CONFIRM_DOWNLOAD_ABOVE_GB) confirming.value = true
  else run()
}

function confirmDownload(): void {
  confirming.value = false
  run()
}

defineExpose({ run, runFromKey })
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
            <span class="mar-tpl-main-avatar" aria-hidden="true" data-tpl-main-avatar
              ><ComfyCLogo :size="10" /></span
            >ComfyUI<i />{{ info.useCase }}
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
            <span />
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
        <div class="mar-tpl-main-needs" :class="needsExpanded && 'is-open'">
          <button
            type="button"
            class="mar-tpl-main-needs-row"
            :disabled="models.length === 0"
            :aria-expanded="needsOpen"
            data-tpl-main-needs-toggle
            @click="needsOpen = !needsOpen"
          >
            <span class="mar-tpl-total" :class="needsNothing && 'is-muted'">{{
              needsSummary
            }}</span>
            <span v-if="needsSize" class="mar-tpl-main-size" data-tpl-main-needs-size>{{
              needsSize
            }}</span>
            <ChevronDown
              v-if="models.length"
              :size="14"
              class="mar-tpl-fold"
              :class="needsOpen && 'is-open'"
            />
          </button>
          <ul v-if="needsExpanded" class="mar-tpl-main-models">
            <li v-for="m in models" :key="m.name">
              <Package :size="14" />
              <span class="mar-tpl-main-file" :title="m.name">{{ m.name }}</span>
              <span class="mar-tpl-main-size">{{ m.size }}</span>
              <Download v-if="downloadsHere" :size="13" aria-label="Needs download" />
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
      <p v-if="note" class="mar-tpl-main-note" data-tpl-main-note>{{ note }}</p>
      <button
        type="button"
        class="mad-btn is-primary mar-tpl-go"
        data-tpl-primary
        :disabled="action.disabled || pending"
        :title="pending || action.disabled ? undefined : `${action.label} (Enter)`"
        :aria-keyshortcuts="pending || action.disabled ? undefined : 'Enter'"
        @click="run"
      >
        <span>{{ pending ? 'Opening…' : action.label }}</span>
      </button>
    </footer>

    <DialogRoot v-model:open="confirming">
      <DialogContent
        size="sm"
        :closable="false"
        class="z-[70] overflow-visible px-5 pt-5 pb-4"
        data-tpl-main-confirm
      >
        <DialogTitle class="text-heading font-semibold">{{ confirmTitle }}</DialogTitle>
        <DialogDescription class="mt-4 text-ui leading-relaxed text-muted-foreground">
          {{ confirmBody }}
        </DialogDescription>
        <div class="mt-8 flex justify-end">
          <Button variant="primary" data-tpl-main-confirm-go @click="confirmDownload"
            >Download and launch</Button
          >
        </div>
        <DialogClose
          aria-label="Close"
          class="mar-tpl-main-confirm-x absolute top-0 -right-12 inline-flex size-9 items-center justify-center rounded-full"
          ><X :size="18"
        /></DialogClose>
      </DialogContent>
    </DialogRoot>
  </aside>
</template>
