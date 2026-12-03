<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { DialogRoot } from 'reka-ui'
import type { ProtoInstance, Template } from '../../../mock'
import { hostActions, toast } from '../../../useProto'
import TplM3Panel, { type M3Issue } from '../../templateModal/TplM3Panel.vue'
import MarBuildSelect from '../../builds/MarBuildSelect.vue'
import TplTargetRow from '../../templateModal/TplTargetRow.vue'
import {
  aboutFor,
  fmtGb,
  infoFor,
  mediaFor,
  needsFor,
  totalGb,
  type Target
} from '../../templateModal/templateData'
import { needsDownload, targetsFor } from '../../templateModal/runReadiness'
import { inputRowsFor, modelRowsFor } from '../../templateModal/tplRequirements'
import {
  M3_OPENS,
  M3_QUIET,
  m3BlockedFor,
  m3DefaultTarget,
  m3HintFor,
  m3MarkFor,
  m3NoteFor,
  m3StoppedIssueOf
} from '../../templateModal/tplM3State'
import {
  downloadFor,
  modelDownloadFor,
  resume as resumeDownload,
  retry as retryDownload,
  startModelDownload
} from '../../downloads/templateDownloads'
import { isDownloaded } from '../../templateOpen/installed'
import { openWithExample } from '../../templateOpen/openTemplate'
import { offline as connectionOffline } from '../../offline/connection'
import { openedWithMissing } from '../missingModels'

const { template, inst } = defineProps<{ template: Template; inst: ProtoInstance }>()
const emit = defineEmits<{ open: [t: Template]; close: [] }>()

const targets = computed(() => targetsFor(template, { prefer: null }))
const usable = (id: string | undefined): Target | undefined =>
  targets.value.find((x) => x.inst.id === id && !x.disabled)
const selectedId = ref((usable(inst.id) ?? m3DefaultTarget(targets.value))?.inst.id)
const selected = computed(() => targets.value.find((x) => x.inst.id === selectedId.value))
const shown = computed(() => selected.value ?? targets.value[0])
const targetOfInst = (i: ProtoInstance): Target | undefined =>
  targets.value.find((x) => x.inst.id === i.id)

const info = computed(() => infoFor(template))
const about = computed(() => aboutFor(template)[0] ?? '')
const needs = computed(() => needsFor(template))
const total = computed(() => fmtGb(totalGb(template)))
const inputs = computed(() => inputRowsFor(template, mediaFor(template)))

const download = computed(() => {
  const d = downloadFor(template.id)
  return d && d.status !== 'cancelled' && d.instId === selected.value?.inst.id ? d : undefined
})
const models = computed(() => {
  const i = selected.value?.inst
  const at = i ? { templateId: template.id, instId: i.id } : undefined
  return modelRowsFor(needs.value, m3MarkFor(selected.value), download.value, at)
})
const note = computed(() => m3NoteFor(models.value, download.value))

const offline = computed(() => connectionOffline.value)
const offlineLocal = computed(() =>
  offline.value ? targets.value.find((x) => x.inst.kind === 'local' && !x.disabled) : undefined
)
const offlineStuck = computed(
  () => offline.value && shown.value?.inst.kind === 'cloud' && !offlineLocal.value
)
watch(
  [offline, () => shown.value?.inst.kind, offlineLocal],
  () => {
    const local = offlineLocal.value
    if (offline.value && shown.value?.inst.kind === 'cloud' && local)
      selectedId.value = local.inst.id
  },
  { immediate: true }
)

const cloudTarget = computed(() => {
  const c = targets.value.find((x) => x.inst.kind === 'cloud' && !x.inst.deployment)
  return c && !c.disabled && c.state !== 'blocked' ? c : undefined
})
const BLOCKING: Target['state'][] = ['blocked', 'platform', 'disk', 'offline']
const WARNING: Target['state'][] = ['memory', 'credits', 'plan', 'repair', 'media', 'login']
const SHORT_MAX = 110
const firstSentence = (text: string): string => text.split(/(?<=\.) /)[0] ?? ''
const issue = computed<M3Issue | undefined>(() => {
  const stopped = m3StoppedIssueOf(download.value)
  if (stopped) return stopped
  const s = shown.value
  if (!s || M3_QUIET.includes(s.state)) return undefined
  const text =
    s.state === 'memory' ? `${s.status}. ${s.note}` : s.note || `${s.status.replace(' · ', ', ')}.`
  if (!text.trim()) return undefined
  const block = s.disabled || BLOCKING.includes(s.state)
  const withCloud =
    (block || s.state === 'memory') && cloudTarget.value && cloudTarget.value !== s
      ? cloudTarget.value
      : undefined
  return {
    tone: block
      ? 'block'
      : s.state === 'login'
        ? 'info'
        : WARNING.includes(s.state)
          ? 'warn'
          : 'info',
    text,
    short:
      s.state === 'memory'
        ? `${s.status.replace(/^Only /, '')} · may run out`
        : text.length <= SHORT_MAX
          ? text
          : firstSentence(text),
    fix: withCloud ? 'Use Comfy Cloud' : undefined,
    fixShort: withCloud ? 'Use Cloud' : undefined
  }
})
const label = computed(() => {
  const s = shown.value
  if (!s) return 'Open'
  return M3_OPENS.includes(s.state) ? 'Open' : s.action || 'Open'
})

function pick(i: ProtoInstance): void {
  const x = targetOfInst(i)
  if (x && !x.disabled) selectedId.value = x.inst.id
}
function hint(i: ProtoInstance): string {
  return m3HintFor(targetOfInst(i))
}
function blocked(i: ProtoInstance): string | undefined {
  return m3BlockedFor(targetOfInst(i), offline.value && i.kind === 'cloud')
}

function openOn(s: Target): void {
  emit('close')
  openWithExample(template, s.inst)
}
function open(): void {
  const s = selected.value
  if (!s || s.disabled || offlineStuck.value) return
  if (s.state === 'plan') {
    toast('Plans open in your browser')
    return
  }
  if (s.state === 'login') {
    hostActions.signIn(() => openOn(s))
    return
  }
  const local = s.inst.kind === 'local'
  if (local && (needsDownload(s) || s.state === 'gated') && !isDownloaded(template.id, s.inst.id))
    openedWithMissing(template)
  if (s.inst.id === inst.id) emit('open', template)
  else openOn(s)
}
function fix(): void {
  const d = download.value
  if (d && (d.status === 'failed' || d.status === 'paused')) retryDownload(d.id)
  else if (cloudTarget.value) selectedId.value = cloudTarget.value.inst.id
}
function downloadNow(model: string): void {
  const s = selected.value
  const file = needs.value.find((m) => m.name === model)
  if (offline.value || !s || !file || s.inst.kind !== 'local') return
  startModelDownload(template, s.inst, file)
}
function downloadAll(): void {
  for (const m of models.value) if (m.mark === 'missing') downloadNow(m.name)
}
function retryModel(model: string): void {
  const d = modelDownloadFor(template.id, model) ?? download.value
  if (d) retryDownload(d.id)
}
function resumeModel(model: string): void {
  const d = modelDownloadFor(template.id, model) ?? download.value
  if (d) resumeDownload(d.id)
}
function onOpenChange(v: boolean): void {
  if (!v) emit('close')
}
</script>

<template>
  <DialogRoot :open="true" :modal="false" @update:open="onOpenChange">
    <TplM3Panel
      :template="template"
      :info="info"
      :about="about"
      :models="models"
      :total="total"
      :inputs="inputs"
      :models-note="note"
      :partner="template.runs === 'cloud'"
      :issue="issue"
      :primary-label="label"
      :primary-disabled="offlineStuck || !selected || selected.disabled"
      :progress="0"
      :build="shown?.inst"
      :offline="offline"
      :open-tooltip="offlineStuck ? 'Needs a connection' : undefined"
      data-comfy-tpl-side
      @open="open"
      @download="downloadNow"
      @download-all="downloadAll"
      @retry="retryModel"
      @resume="resumeModel"
      @fix="fix"
    >
      <template #picker="{ row, status }">
        <MarBuildSelect
          v-if="shown"
          :selected-id="shown.inst.id"
          :hint="hint"
          :blocked="blocked"
          side="top"
          :align="row ? 'start' : 'end'"
          :width-of="row ? '.mar-tpl3-target' : undefined"
          @pick="pick"
        >
          <template #trigger="{ open: menuOpen }">
            <TplTargetRow v-if="row" :inst="shown.inst" :status="status" :open="menuOpen" />
            <button
              v-else
              type="button"
              class="mar-split-more"
              :aria-label="`Opens in ${shown.inst.name}. Change build`"
              data-tpl-check="build"
              data-tpl-m3-picker
            >
              <ChevronDown :size="14" />
            </button>
          </template>
        </MarBuildSelect>
      </template>
    </TplM3Panel>
  </DialogRoot>
</template>
