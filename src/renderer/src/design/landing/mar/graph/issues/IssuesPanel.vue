<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Check,
  CircleAlert,
  Download,
  FolderOpen,
  LocateFixed,
  Pause,
  Play,
  RotateCw,
  Search,
  X
} from 'lucide-vue-next'
import ModelImportDialog from '../../build/ModelImportDialog.vue'
import { manualModels } from '../missingModels'
import {
  ISSUES_COPY as COPY,
  isResolved,
  openModels,
  sizeOf,
  type CanvasIssues,
  type ModelIssueRow
} from './canvasIssues'

const { issues, focus = '' } = defineProps<{ issues: CanvasIssues; focus?: string }>()
const emit = defineEmits<{
  close: []
  locate: [nodeId: string]
  download: []
  pause: []
  resume: []
  cancel: []
  retry: []
}>()

const open = computed(() => openModels(issues.models))
const idle = computed(() => open.value.filter((r) => r.status === 'idle'))
const count = computed(() => open.value.length + issues.errors.length)
const blocking = computed(() => issues.errors.length > 0)
const hero = computed(() => {
  if (!count.value) return { title: COPY.heroNone, hint: COPY.heroNoneHint }
  if (blocking.value && !open.value.length)
    return { title: COPY.heroBlocking, hint: 'Fix these, then run again.' }
  const size = sizeOf(idle.value)
  const manual = open.value.filter((r) => r.status === 'manual').length
  const parts = []
  if (idle.value.length) parts.push(`Download ${size}`)
  if (manual) parts.push(`add ${manual === 1 ? 'one model' : `${manual} models`} yourself`)
  if (blocking.value) parts.push('fix the run errors')
  const hint = parts.length
    ? `${parts.join(', ').replace(/^./, (c) => c.toUpperCase())} to run this workflow.`
    : 'Run unlocks when the download is done.'
  return { title: COPY.heroSetup, hint }
})

function splitName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' }
}
const live = (r: ModelIssueRow): boolean =>
  r.status === 'downloading' || r.status === 'paused' || r.status === 'queued'

const finding = ref('')
const findOpen = computed({
  get: () => Boolean(finding.value),
  set: (v: boolean) => {
    if (!v) finding.value = ''
  }
})
const filePick = ref<HTMLInputElement>()
const picking = ref('')
function haveIt(name: string): void {
  picking.value = name
  filePick.value?.click()
}
function onFile(): void {
  if (picking.value) manualModels.imported.add(picking.value)
  picking.value = ''
  if (filePick.value) filePick.value.value = ''
}
</script>

<template>
  <aside
    class="rp mg-issues"
    :aria-label="COPY.panelTitle"
    data-issues-panel
    @pointerdown.stop
    @wheel.stop
  >
    <header class="rp-head">
      <h2 class="rp-title">{{ COPY.panelTitle }}</h2>
      <span class="rp-tools" />
      <button
        type="button"
        class="rp-icon rp-close"
        aria-label="Close issues"
        title="Close"
        @click="emit('close')"
      >
        <X :size="15" />
      </button>
    </header>
    <div class="rp-body mg-issues-body">
      <div class="mg-issues-hero" :class="blocking ? 'is-error' : count ? 'is-missing' : 'is-ok'">
        <span class="mg-issues-count tabular-nums">
          <Check v-if="!count" :size="22" />
          <template v-else>{{ count }}</template>
        </span>
        <span class="mg-issues-hero-text">
          <span class="mg-issues-hero-title">{{ hero.title }}</span>
          <span class="mg-issues-hero-hint">{{ hero.hint }}</span>
        </span>
      </div>

      <section v-if="open.length" class="mg-issues-sec" data-issues-models>
        <header class="mg-issues-sec-head">
          <h3 class="mg-issues-sec-title">
            {{ COPY.missingModelsSection }}
            <span class="mg-issues-sec-n">{{ open.length }}</span>
          </h3>
          <button
            v-if="idle.length > 1"
            type="button"
            class="mg-issue-btn is-primary"
            @click="emit('download')"
          >
            <Download :size="13" />{{ COPY.downloadAll(sizeOf(idle)) }}
          </button>
        </header>
        <ul class="mg-issues-rows">
          <li
            v-for="r in issues.models"
            :key="r.name"
            class="mg-issues-row"
            :class="[r.nodeId === focus && 'is-focus', isResolved(r) && 'is-resolved']"
            :data-issue-model="r.name"
            :data-status="r.status"
          >
            <div class="mg-issues-row-main">
              <span class="mg-issues-what">
                <span class="mg-issues-name" :title="r.name"
                  ><span>{{ splitName(r.name).stem }}</span
                  ><span class="mg-issues-ext">{{ splitName(r.name).ext }}</span></span
                >
                <span class="mg-issues-meta">
                  {{ r.folder }} · {{ r.size }} · {{ COPY.usedBy }}
                  <button
                    type="button"
                    class="mg-issues-node"
                    :title="`Show ${r.nodeTitle} on the canvas`"
                    @click="emit('locate', r.nodeId)"
                  >
                    {{ r.nodeTitle }}
                  </button>
                </span>
              </span>
              <span class="mg-issues-act">
                <button
                  v-if="r.status === 'idle'"
                  type="button"
                  class="mg-issue-btn"
                  :data-issue-download="r.name"
                  @click="emit('download')"
                >
                  <Download :size="13" />{{ COPY.download }}
                </button>
                <template v-else-if="r.status === 'downloading' || r.status === 'queued'">
                  <button
                    type="button"
                    class="mg-issue-btn is-icon"
                    :aria-label="`${COPY.pause} ${r.name}`"
                    :title="COPY.pause"
                    @click="emit('pause')"
                  >
                    <Pause :size="14" />
                  </button>
                  <button
                    type="button"
                    class="mg-issue-btn is-icon"
                    :aria-label="`${COPY.cancel} ${r.name}`"
                    :title="COPY.cancel"
                    @click="emit('cancel')"
                  >
                    <X :size="14" />
                  </button>
                </template>
                <template v-else-if="r.status === 'paused'">
                  <button
                    type="button"
                    class="mg-issue-btn is-icon"
                    :aria-label="`${COPY.resume} ${r.name}`"
                    :title="COPY.resume"
                    @click="emit('resume')"
                  >
                    <Play :size="14" />
                  </button>
                  <button
                    type="button"
                    class="mg-issue-btn is-icon"
                    :aria-label="`${COPY.cancel} ${r.name}`"
                    :title="COPY.cancel"
                    @click="emit('cancel')"
                  >
                    <X :size="14" />
                  </button>
                </template>
                <button
                  v-else-if="r.status === 'failed'"
                  type="button"
                  class="mg-issue-btn"
                  @click="emit('retry')"
                >
                  <RotateCw :size="13" />{{ COPY.retry }}
                </button>
                <span v-else-if="isResolved(r)" class="mg-issues-ok"
                  ><Check :size="14" />{{
                    r.status === 'imported' ? COPY.imported : COPY.downloaded
                  }}</span
                >
                <button
                  v-if="r.nodeId && !isResolved(r)"
                  type="button"
                  class="mg-issue-btn is-icon"
                  :aria-label="`Show ${r.nodeTitle} on the canvas`"
                  :title="`Show ${r.nodeTitle} on the canvas`"
                  @click="emit('locate', r.nodeId)"
                >
                  <LocateFixed :size="14" />
                </button>
              </span>
            </div>
            <div v-if="live(r)" class="mg-issues-progress">
              <span class="mg-issues-bar"
                ><i :style="{ transform: `scaleX(${r.progress})` }"
              /></span>
              <span class="mg-issues-pct tabular-nums">{{
                r.status === 'queued'
                  ? 'Waiting'
                  : r.status === 'paused'
                    ? `Paused · ${Math.round(r.progress * 100)}%`
                    : `${Math.round(r.progress * 100)}%`
              }}</span>
            </div>
            <div v-if="r.status === 'manual'" class="mg-issues-manual">
              <span class="mg-issues-why"><CircleAlert :size="12" />{{ COPY.notOnKnownSite }}</span>
              <span class="mg-issues-tools">
                <button type="button" class="mg-issue-btn" @click="finding = r.name">
                  <Search :size="13" />{{ COPY.findIt }}
                </button>
                <button type="button" class="mg-issue-btn" @click="haveIt(r.name)">
                  <FolderOpen :size="13" />{{ COPY.haveIt }}
                </button>
              </span>
            </div>
          </li>
        </ul>
        <input
          ref="filePick"
          type="file"
          accept=".safetensors,.ckpt,.pth,.pt,.gguf"
          class="hidden"
          @change="onFile"
        />
      </section>

      <section v-if="issues.errors.length" class="mg-issues-sec" data-issues-errors>
        <header class="mg-issues-sec-head">
          <h3 class="mg-issues-sec-title">
            {{ COPY.runErrorsSection }}
            <span class="mg-issues-sec-n is-error">{{ issues.errors.length }}</span>
          </h3>
        </header>
        <ul class="mg-issues-rows">
          <li
            v-for="e in issues.errors"
            :key="e.nodeId"
            class="mg-issues-row is-error"
            :class="e.nodeId === focus && 'is-focus'"
          >
            <div class="mg-issues-row-main">
              <span class="mg-issues-what">
                <button
                  type="button"
                  class="mg-issues-node is-title"
                  @click="emit('locate', e.nodeId)"
                >
                  {{ e.nodeTitle }}
                </button>
                <span class="mg-issues-meta">{{ e.message }}</span>
              </span>
              <span class="mg-issues-act">
                <button
                  type="button"
                  class="mg-issue-btn is-icon"
                  :aria-label="`Show ${e.nodeTitle} on the canvas`"
                  :title="`Show ${e.nodeTitle} on the canvas`"
                  @click="emit('locate', e.nodeId)"
                >
                  <LocateFixed :size="14" />
                </button>
              </span>
            </div>
          </li>
        </ul>
      </section>
    </div>
    <footer v-if="count" class="mg-issues-foot">
      {{ COPY.footer(open.length > 0, issues.errors.length > 0) }}
    </footer>
    <ModelImportDialog
      v-model="findOpen"
      :search="finding"
      @added="(manualModels.imported.add(finding), (finding = ''))"
    />
  </aside>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .rp.mg-issues {
  top: calc(var(--mg-top) + 72px);
  right: 16px;
  bottom: 72px;
  left: auto;
  width: 340px;
}
:root .proto-ui.proto-ui.proto-ui .mg.is-current > .rp.mg-issues {
  top: calc(var(--mg-top) + 38px + 64px);
}
.mg-issues-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px 12px 12px;
}
.mg-issues-hero {
  --ih-accent: var(--color-status-warning, #f5b14c);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: var(--mar-tab-item-radius, 8px);
  background: color-mix(in oklch, var(--ih-accent) 10%, transparent);
}
.mg-issues-hero.is-error {
  --ih-accent: var(--color-status-danger, #e5484d);
}
.mg-issues-hero.is-ok {
  --ih-accent: var(--color-status-success, #3fb950);
}
.mg-issues-count {
  display: inline-flex;
  min-width: 32px;
  justify-content: center;
  color: var(--ih-accent);
  font-size: var(--text-3xl);
  font-weight: 800;
  line-height: 1;
}
.mg-issues-hero-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  padding-left: 12px;
  border-left: 1px solid var(--rp-line);
}
.mg-issues-hero-title {
  font-size: var(--text-sm);
  font-weight: 600;
}
.mg-issues-hero-hint {
  color: var(--rp-meta);
  font-size: var(--text-xs);
  line-height: 16px;
}
.mg-issues-sec {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 12px;
}
.mg-issues-sec-head {
  display: flex;
  min-height: 28px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.mg-issues-sec-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--rp-label);
  font-size: var(--text-xs);
  font-weight: 600;
}
.mg-issues-sec-n {
  display: inline-flex;
  min-width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 9px;
  background: color-mix(in oklch, var(--color-status-warning, #f5b14c) 20%, transparent);
  color: var(--color-status-warning, #f5b14c);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.mg-issues-sec-n.is-error {
  background: color-mix(in oklch, var(--color-status-danger, #e5484d) 20%, transparent);
  color: var(--color-status-danger, #e5484d);
}
.mg-issues-rows {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.mg-issues-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border-radius: var(--mar-tab-item-radius, 8px);
  transition: background 0.2s ease;
}
.mg-issues-row.is-focus {
  background: var(--rp-chip-on);
}
.mg-issues-row-main {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.mg-issues-what {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 3px;
}
.mg-issues-name {
  overflow: hidden;
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mg-issues-ext {
  color: var(--rp-meta);
}
.mg-issues-row.is-resolved .mg-issues-name {
  color: var(--rp-meta);
}
.mg-issues-meta {
  color: var(--rp-meta);
  font-size: var(--text-xs);
  line-height: 16px;
}
:root .proto-ui.proto-ui.proto-ui .mg-issues-node {
  display: inline;
  padding: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--rp-text);
  font-size: inherit;
  text-decoration: underline;
  text-decoration-color: color-mix(in oklch, var(--color-base-foreground) 30%, transparent);
  text-underline-offset: 2px;
}
:root .proto-ui.proto-ui.proto-ui .mg-issues-node:hover {
  text-decoration-color: currentColor;
}
:root .proto-ui.proto-ui.proto-ui .mg-issues-node.is-title {
  align-self: flex-start;
  font-size: var(--text-sm);
  text-decoration: none;
}
:root .proto-ui.proto-ui.proto-ui .mg-issues-node.is-title:hover {
  text-decoration: underline;
}
.mg-issues-act {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}
.mg-issues-ok {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-status-success, #3fb950);
  font-size: var(--text-xs);
}
.mg-issues-progress {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mg-issues-bar {
  display: block;
  height: 4px;
  flex: 1;
  overflow: hidden;
  border-radius: 2px;
  background: color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
}
.mg-issues-bar i {
  display: block;
  height: 100%;
  background: var(--color-base-foreground);
  transform-origin: left;
  transition: transform 0.2s linear;
}
.mg-issues-pct {
  min-width: 36px;
  color: var(--rp-meta);
  font-size: var(--text-xs);
  text-align: right;
}
.mg-issues-manual {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.mg-issues-why {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-status-warning, #f5b14c);
  font-size: var(--text-xs);
}
.mg-issues-tools {
  display: inline-flex;
  gap: 4px;
}
.mg-issues-foot {
  padding: 12px 16px;
  border-top: 1px solid var(--rp-line);
  color: var(--rp-meta);
  font-size: var(--text-xs);
  line-height: 16px;
}
@media (prefers-reduced-motion: reduce) {
  .mg-issues-row,
  .mg-issues-bar i {
    transition: none;
  }
}
</style>
