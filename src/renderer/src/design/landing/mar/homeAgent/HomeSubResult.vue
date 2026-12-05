<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Workflow } from 'lucide-vue-next'
import MarItem from '../pages/MarItem.vue'
import type { MenuLine } from '../pages/menu'
import WorkflowCover from '../brand/WorkflowCover.vue'
import AssetDetail from '../assets/AssetDetail.vue'
import type { MarAsset } from '../pages/assetsStore'
import { ComfyWorkflow } from '../icons/comfyIcons'
import Button from '../../ui/Button.vue'
import { comfyArrow, pictureFor, workflowCard } from './homeAgent'
import { whenBuildReady } from './homeAsk'
import {
  openSubWorkflow,
  selectSubChat,
  subBuild,
  madeMedia,
  subCanvas,
  subagents,
  undoSub,
  type SubAgent
} from './subagents'

/**
 * A workflow chat's result (Alex 12-04: "still show the workflow card";
 * "same for media cards too"): what it made, as the single chat's cards
 * (Mar's MarItem), then its workflow (Prototype menu › Workflow card: Row
 * or Card). In its own thread they end the reply, with Open in ComfyUI and
 * Undo. In the orchestrator's chat (`lead`), they show where it finished,
 * compact, and open that workflow chat.
 */
const { sub, lead = false } = defineProps<{ sub: SubAgent; lead?: boolean }>()

const src = computed(() => sub.output?.src ?? pictureFor(sub.brief))
const video = computed(() => sub.output?.video ?? /\b(video|clip|animat\w*)\b/i.test(sub.brief))
const media = computed(() => sub.output?.meta ?? (video.value ? 'Video · 5 s' : 'just now'))
const nodes = computed(() => subCanvas(sub.workflow)?.nodes.length ?? 3)
const flowMeta = computed(() => `${nodes.value} nodes · ${video.value ? 'Video' : 'Image'}`)
const asRow = computed(() => lead || workflowCard.style === 'row')

function openInComfy(): void {
  whenBuildReady('Open in ComfyUI', () => openSubWorkflow(sub.workflow), {
    build: subBuild.value,
    kind: 'action',
    keepStart: true
  })
}
const flowLines = computed<MenuLine[]>(() => [
  { label: 'Open in ComfyUI', icon: comfyArrow.value, run: openInComfy }
])

const mediaLines = computed<MenuLine[]>(() => [
  { label: 'Open workflow', icon: Workflow, run: openInComfy }
])

const viewing = ref(false)
const asset = computed<MarAsset>(() => ({
  id: `sub-${sub.id}`,
  name: `${sub.task}${video.value ? '.mp4' : '.png'}`,
  type: video.value ? 'video' : 'image',
  source: subBuild.value.kind === 'cloud' ? 'cloud' : 'local',
  src: src.value,
  size: '2.4 MB',
  sizeMb: 2.4,
  age: 0,
  when: 'Just now',
  envId: subBuild.value.id
}))
/** Lightbox › Show in chat: this result scrolls into view and flashes. */
const root = ref<HTMLElement>()
const flashing = ref(false)
watch(
  () => subagents.flash,
  async (id) => {
    if (lead || id !== sub.id) return
    await nextTick()
    root.value?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    flashing.value = true
    setTimeout(() => {
      flashing.value = false
      if (subagents.flash === sub.id) subagents.flash = ''
    }, 1600)
  },
  { immediate: true }
)
function openMedia(): void {
  if (lead) return selectSubChat(sub.id)
  viewing.value = true
}
</script>

<template>
  <div
    ref="root"
    class="hsr"
    :class="[lead && 'is-lead', asRow && 'is-row', flashing && 'is-flash']"
    data-testid="sub-result"
  >
    <template v-if="sub.undone">
      <p class="m-0 text-sm text-muted-foreground">{{ sub.task }} · undone</p>
    </template>
    <template v-else>
      <div class="hsr-cards">
        <div v-if="madeMedia(sub)" class="hsr-media">
          <MarItem
            layout="grid"
            :name="sub.task"
            :thumb="src"
            :meta="media"
            :ratio="lead ? '1 / 1' : video ? '16 / 9' : '4 / 5'"
            :selectable="false"
            :lines="mediaLines"
            data-testid="sub-media-card"
            @open="openMedia"
          />
        </div>
        <div class="hsr-flow">
          <MarItem
            :layout="asRow ? 'list' : 'grid'"
            :icon="asRow ? ComfyWorkflow : undefined"
            :name="`${sub.task} workflow`"
            :meta="flowMeta"
            ratio="16 / 10"
            :selectable="false"
            :lines="flowLines"
            data-testid="sub-workflow-card"
            @open="lead ? selectSubChat(sub.id) : openInComfy()"
          >
            <template v-if="!asRow" #media><WorkflowCover :name="sub.task" /></template>
          </MarItem>
        </div>
      </div>
      <div class="hsr-actions">
        <Button variant="secondary" size="sm" @click="openInComfy()">
          Open in ComfyUI<component :is="comfyArrow" :size="13" />
        </Button>
        <Button v-if="!lead" variant="ghost" size="sm" @click="undoSub(sub.id)">Undo</Button>
      </div>
    </template>
  </div>

  <AssetDetail
    v-if="viewing"
    :asset="asset"
    :list="[asset]"
    :build="subBuild.name"
    :on-workflow="
      () => {
        viewing = false
        openInComfy()
      }
    "
    @close="viewing = false"
  />
</template>

<style scoped>
.hsr {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hsr-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hsr-media {
  width: 12rem;
}
.hsr-flow {
  max-width: 24rem;
}
.is-lead .hsr-cards {
  flex-direction: row;
  align-items: flex-start;
}
.is-lead .hsr-media {
  width: 7rem;
}
.is-row .hsr-flow :deep(.mar-item-col.is-status) {
  display: none;
}
.is-lead .hsr-flow {
  min-width: 0;
  flex: 1;
}
.hsr :deep(.mar-item .mar-item-name) {
  font-size: var(--text-body, 14px);
}
.is-row .hsr-flow :deep(.mar-item.is-list) {
  width: 100%;
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
}
.is-row .hsr-flow :deep(.mar-item.is-list:hover),
.is-row .hsr-flow :deep(.mar-item.is-list.is-menu) {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
.hsr.is-flash {
  border-radius: 14px;
  box-shadow: 0 0 0 6px color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  transition:
    box-shadow 300ms ease,
    background 300ms ease;
}
.hsr-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
