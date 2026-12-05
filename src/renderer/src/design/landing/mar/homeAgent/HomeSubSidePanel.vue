<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { AppWindow, Download, MessageSquare, Pencil, X } from 'lucide-vue-next'
import { ComfyWorkflow } from '../icons/comfyIcons'
import MarItemMenu from '../pages/MarItemMenu.vue'
import type { MenuLine } from '../pages/menu'
import Button from '../../ui/Button.vue'
import Input from '../../ui/Input.vue'
import { saveFile } from '../assets/saveFile'
import { toast } from '../../useProto'
import { comfyArrow, pictureFor } from './homeAgent'
import { whenBuildReady } from './homeAsk'
import HomeSubStatus from './HomeSubStatus.vue'
import {
  madeMedia,
  openSubWorkflow,
  selectedSub,
  selectSubChat,
  showInChat,
  subagents,
  subBuild,
  togglePanel,
  type SubAgent
} from './subagents'

/**
 * The run's side panel (Alex 12-04, after the Claude app's Outputs and
 * Changes): one panel for the orchestrator and its workflow chats, closed
 * by default. Workflows: a row per workflow chat (needs-you first, then
 * newest) that opens it, with Open ↗ (ComfyUI) and ⋯ (Make an app,
 * Rename). Generated: what the run made, newest first, each opening a
 * lightbox (Show in chat, Open workflow, Download). In a workflow chat, its
 * own row and pictures are pinned at the top.
 */
const { floating = false } = defineProps<{
  /** Over the canvas (or chat) when the columns can't all fit. */
  floating?: boolean
}>()
const now = ref(Date.now())
const tick = setInterval(() => (now.value = Date.now()), 30_000)
/** Esc closes the lightbox first, then the panel. */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return
  if (viewing.value) viewing.value = undefined
  else togglePanel(false)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  clearInterval(tick)
  window.removeEventListener('keydown', onKey)
})

const STATUS: Record<SubAgent['status'], string> = {
  working: 'Working',
  needs: 'Needs you',
  done: 'Done',
  failed: 'Failed'
}
function ago(t: number): string {
  const m = Math.floor((now.value - t) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`
}
const when = (s: SubAgent): number => s.finishedAt ?? s.startedAt
const ORDER: Record<SubAgent['status'], number> = { needs: 0, failed: 1, working: 2, done: 3 }
const rows = computed(() =>
  [...subagents.subs].sort((a, b) =>
    a.status === 'needs' || b.status === 'needs'
      ? ORDER[a.status] - ORDER[b.status]
      : when(b) - when(a)
  )
)
const current = computed(() => selectedSub.value)
const others = computed(() => rows.value.filter((s) => s.id !== current.value?.id))
/** This workflow first (in a workflow chat), then the rest if any. */
const blocks = computed(() =>
  current.value ? (others.value.length ? ['this', 'rest'] : ['this']) : ['rest']
)

interface Made {
  sub: SubAgent
  src: string
  video: boolean
  at: number
}
const made = (s: SubAgent): Made | undefined =>
  s.status === 'done' && !s.undone && madeMedia(s)
    ? {
        sub: s,
        src: s.output?.src ?? pictureFor(s.brief),
        video: s.output?.video ?? /\b(video|clip|animat\w*)\b/i.test(s.brief),
        at: s.finishedAt ?? s.startedAt
      }
    : undefined
const generated = computed(() =>
  subagents.subs
    .map(made)
    .filter((m): m is Made => !!m)
    .sort((a, b) => b.at - a.at)
)
const pinned = computed(() => generated.value.filter((m) => m.sub.id === current.value?.id))
const rest = computed(() => generated.value.filter((m) => m.sub.id !== current.value?.id))
/** More than about 8: grouped by workflow, with small labels. */
const groups = computed(() => {
  if (rest.value.length <= 8) return [{ label: '', items: rest.value }]
  const by = new Map<string, Made[]>()
  rest.value.forEach((m) => by.set(m.sub.task, [...(by.get(m.sub.task) ?? []), m]))
  return [...by].map(([label, items]) => ({ label, items }))
})

function openInComfy(s: SubAgent): void {
  whenBuildReady('Open in ComfyUI', () => openSubWorkflow(s.workflow), {
    build: subBuild.value,
    kind: 'action',
    keepStart: true
  })
}
const renaming = ref('')
const draft = ref('')
const field = ref<InstanceType<typeof Input>[]>()
async function startRename(s: SubAgent): Promise<void> {
  renaming.value = s.id
  draft.value = s.task
  await nextTick()
  field.value?.[0]?.focus()
  field.value?.[0]?.select()
}
function saveRename(s: SubAgent): void {
  if (renaming.value !== s.id) return
  if (draft.value.trim()) s.task = draft.value.trim()
  renaming.value = ''
}
const lines = (s: SubAgent): MenuLine[] => [
  {
    label: 'Make an app',
    icon: AppWindow,
    run: () => toast(`Make an app from ${s.task} opens the app builder`)
  },
  { label: 'Rename', icon: Pencil, run: () => void startRename(s) }
]

const viewing = ref<Made>()
function download(m: Made): void {
  saveFile(m.src, `${m.sub.task}${m.video ? '.mp4' : '.png'}`)
}
function show(m: Made): void {
  viewing.value = undefined
  showInChat(m.sub.id)
}
</script>

<template>
  <aside
    class="hsp-side"
    :class="floating && 'is-floating'"
    aria-label="Workflows and generated"
    data-testid="side-panel"
  >
    <header class="hsp-side-head">
      <span class="font-medium text-base-foreground">{{ subagents.title }}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Close panel" @click="togglePanel(false)">
        <X :size="15" />
      </Button>
    </header>
    <div class="hsp-side-scroll">
      <template v-for="block in blocks" :key="block">
        <section class="hsp-sec">
          <h2 class="hsp-sec-title">
            {{ block === 'this' ? 'This workflow' : current ? 'Other workflows' : 'Workflows' }}
          </h2>
          <div
            v-for="s in block === 'this' ? [current!] : current ? others : rows"
            :key="s.id"
            class="hsp-row"
            :class="block === 'this' && 'is-pinned'"
            role="button"
            tabindex="0"
            :data-row="s.id"
            @click="renaming !== s.id && selectSubChat(s.id)"
            @keydown.enter.self="selectSubChat(s.id)"
          >
            <span class="hsp-tile" :style="{ '--h': String(s.hue) }">
              <ComfyWorkflow :size="15" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <Input
                v-if="renaming === s.id"
                ref="field"
                v-model="draft"
                size="sm"
                aria-label="Rename workflow"
                @click.stop
                @keydown.enter.prevent="saveRename(s)"
                @keydown.esc.prevent="renaming = ''"
                @blur="saveRename(s)"
              />
              <span v-else class="hsp-row-title">{{ s.task }}</span>
              <span class="hsp-row-sub">
                <HomeSubStatus :status="s.status" :hue="s.hue" />{{ STATUS[s.status] }} ·
                {{ ago(when(s)) }}
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              class="hsp-open"
              :aria-label="`Open ${s.task} in ComfyUI`"
              @click.stop="openInComfy(s)"
            >
              Open<component :is="comfyArrow" :size="12" />
            </Button>
            <span @click.stop>
              <MarItemMenu :lines="lines(s)" :label="s.task" align="end" />
            </span>
          </div>
          <div v-if="block === 'this' && pinned.length" class="hsp-grid is-pinned">
            <button
              v-for="m in pinned"
              :key="m.sub.id"
              type="button"
              class="hsp-thumb"
              :aria-label="`${m.sub.task}, open`"
              @click="viewing = m"
            >
              <img :src="m.src" alt="" />
              <span v-if="m.video" class="hsp-badge">Video</span>
            </button>
          </div>
        </section>
      </template>

      <section v-if="rest.length || !pinned.length" class="hsp-sec">
        <h2 class="hsp-sec-title">{{ pinned.length ? 'Other generated' : 'Generated' }}</h2>
        <p v-if="!rest.length && !pinned.length" class="m-0 px-2 text-sm text-subtle-foreground">
          Pictures and videos from this chat show up here.
        </p>
        <template v-for="g in groups" :key="g.label">
          <p v-if="g.label" class="hsp-group">{{ g.label }}</p>
          <div class="hsp-grid" data-testid="side-generated">
            <button
              v-for="m in g.items"
              :key="m.sub.id"
              type="button"
              class="hsp-thumb"
              :aria-label="`${m.sub.task}, open`"
              @click="viewing = m"
            >
              <img :src="m.src" alt="" />
              <span v-if="m.video" class="hsp-badge">Video</span>
            </button>
          </div>
        </template>
      </section>
    </div>

    <div
      v-if="viewing"
      class="hsp-lightbox"
      role="dialog"
      :aria-label="viewing.sub.task"
      data-testid="lightbox"
      @click.self="viewing = undefined"
      @keydown.esc="viewing = undefined"
    >
      <div class="hsp-lightbox-card">
        <img :src="viewing.src" alt="" class="hsp-lightbox-img" />
        <div class="hsp-lightbox-bar">
          <span class="min-w-0 flex-1 truncate">
            <span class="font-medium text-base-foreground">{{ viewing.sub.task }}</span>
            <span class="text-subtle-foreground">
              · {{ viewing.video ? 'Video' : 'Image' }} · {{ ago(viewing.at) }}</span
            >
          </span>
          <Button variant="secondary" size="sm" @click="show(viewing)">
            <MessageSquare :size="13" />Show in chat
          </Button>
          <Button variant="secondary" size="sm" @click="openInComfy(viewing.sub)">
            Open workflow<component :is="comfyArrow" :size="13" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Download" @click="download(viewing)">
            <Download :size="14" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Close" @click="viewing = undefined">
            <X :size="15" />
          </Button>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.hsp-side {
  display: flex;
  width: 340px;
  flex: none;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-radius: var(--radius-panel, 16px);
  background: color-mix(in oklch, var(--color-base-foreground) 4%, transparent);
  animation: hsp-in 180ms ease-out;
}
.hsp-side.is-floating {
  position: absolute;
  top: 10px;
  right: var(--mar-page-x, 44px);
  bottom: 16px;
  z-index: 20;
  background: var(--color-card-background);
  box-shadow:
    0 0 0 1px var(--color-border-default),
    var(--shadow-popover, 0 18px 48px -20px rgb(0 0 0 / 0.5));
}
@keyframes hsp-in {
  from {
    opacity: 0;
    transform: translateX(16px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .hsp-side {
    animation: none;
  }
}
.hsp-side-head {
  display: flex;
  height: 44px;
  flex: none;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 0 16px;
  font-size: var(--text-sm);
}
.hsp-side-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 16px;
}
.hsp-sec {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 8px;
}
.hsp-sec-title {
  margin: 0;
  padding: 6px 8px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
}
.hsp-row {
  display: flex;
  height: 50px;
  align-items: center;
  gap: 10px;
  padding: 0 4px 0 8px;
  border-radius: var(--radius-control, 8px);
  cursor: default;
  outline: none;
  font-size: var(--text-sm);
}
.hsp-row:hover,
.hsp-row:focus-visible {
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
}
.hsp-row.is-pinned {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
.hsp-tile {
  display: inline-flex;
  width: 32px;
  height: 32px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: color-mix(in oklch, oklch(0.68 0.13 var(--h)) 18%, transparent);
  color: oklch(0.68 0.13 var(--h));
}
.hsp-row-title {
  overflow: hidden;
  color: var(--color-base-foreground);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hsp-row-sub {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
.hsp-row-sub :deep(svg) {
  width: 11px;
  height: 11px;
}
.hsp-open {
  flex: none;
  color: var(--color-muted-foreground);
}
.hsp-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 4px 8px 0;
}
.hsp-grid.is-pinned {
  padding-bottom: 6px;
}
.hsp-group {
  margin: 8px 8px 0;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .hsp-thumb {
  position: relative;
  aspect-ratio: 1;
  padding: 0;
  overflow: hidden;
  border-radius: 8px;
}
.hsp-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.hsp-thumb:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.hsp-badge {
  position: absolute;
  bottom: 4px;
  left: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgb(0 0 0 / 0.55);
  color: white;
  font-size: 10px;
}
.hsp-lightbox {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 48px;
  background: rgb(0 0 0 / 0.7);
}
.hsp-lightbox-card {
  display: flex;
  max-width: min(960px, 100%);
  max-height: 100%;
  flex-direction: column;
  gap: 10px;
}
.hsp-lightbox-img {
  min-height: 0;
  max-height: calc(100vh - 160px);
  border-radius: 12px;
  object-fit: contain;
}
.hsp-lightbox-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 8px 8px 14px;
  border-radius: 12px;
  background: var(--color-card-background);
  font-size: var(--text-sm);
}
</style>
