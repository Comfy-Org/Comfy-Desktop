<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, Download, ImagePlus, RefreshCw, Workflow } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import MarItem from '../pages/MarItem.vue'
import type { MenuLine } from '../pages/menu'
import MiniGraph from '../userStates/MiniGraph.vue'
import AssetDetail from '../assets/AssetDetail.vue'
import { saveFile } from '../assets/saveFile'
import {
  GRAPH_NODES,
  GRAPH_MODEL,
  openResultWorkflow,
  pickVariant,
  regenerateResult,
  resultAsset,
  resultAssets,
  saveResult,
  type HomeAgentResult
} from './homeAgent'

/**
 * Milestone 12 · the result, as Mar's library card (pages/MarItem, grid,
 * not selectable), larger than on her pages. It ends the agent's reply.
 *  - Asset ("create …"): the picture; MarItem's own "Generating · NN%"
 *    chip while it runs; ⋯ holds Save to Assets and Open workflow, as on
 *    Assets; Regenerate (with its cost on Cloud) and Download under it,
 *    variants as a strip between. A click opens Mar's AssetDetail viewer.
 *  - Workflow ("build …", Alex's demo): her Workflows card, a graph cover
 *    (MiniGraph); a click, or ⋯ › Open in ComfyUI, is the way in. No
 *    Regenerate or Download: those are an asset's.
 * `compact`: ComfyUI's Agent panel.
 */
const { result: r, compact = false } = defineProps<{
  result: HomeAgentResult
  compact?: boolean
}>()

const viewing = ref(false)
const asset = computed(() => (r.variants.length ? resultAsset(r) : undefined))
const shown = computed(() => r.variants[r.pick])
const saved = computed(() => r.saved.includes(r.pick))
const busy = computed(() => r.progress !== null)
const isWorkflow = computed(() => r.kind === 'workflow')

const meta = computed(() =>
  isWorkflow.value
    ? `${GRAPH_NODES} nodes · ${GRAPH_MODEL} · made on ${r.madeOn}`
    : `Made on ${r.madeOn} · just now`
)
const statusLabel = computed(() =>
  r.progress === null
    ? undefined
    : `${isWorkflow.value ? 'Testing' : 'Generating'} · ${r.progress}%`
)
const ratio = computed(() =>
  isWorkflow.value ? '16 / 10' : r.size ? `${r.size[0]} / ${r.size[1]}` : '4 / 3'
)
const lines = computed<MenuLine[]>(() =>
  isWorkflow.value
    ? [{ label: 'Open in ComfyUI', icon: ArrowUpRight, run: openResultWorkflow }]
    : [
        {
          label: saved.value ? 'Saved to Assets' : 'Save to Assets',
          icon: ImagePlus,
          disabled: saved.value || busy.value,
          run: () => saveResult(r)
        },
        { label: 'Open workflow', icon: Workflow, run: openResultWorkflow }
      ]
)

function open(): void {
  if (isWorkflow.value) return openResultWorkflow()
  if (asset.value) viewing.value = true
}
function download(): void {
  if (asset.value && shown.value) saveFile(shown.value, asset.value.name)
}
function openWorkflow(): void {
  viewing.value = false
  openResultWorkflow()
}
</script>

<template>
  <div class="ha-result" :class="compact && 'is-compact'">
    <MarItem
      :name="r.title"
      :thumb="isWorkflow ? undefined : shown"
      :cover="isWorkflow || shown ? undefined : { name: `${r.title}.png`, type: 'image' }"
      :meta="meta"
      :status="busy ? 'running' : undefined"
      :status-label="statusLabel"
      :ratio="ratio"
      :selectable="false"
      :lines="lines"
      @open="open"
    >
      <template v-if="isWorkflow" #media><MiniGraph /></template>
    </MarItem>

    <template v-if="!isWorkflow">
      <!-- Variants: the same workflow, new seeds. A click shows one large. -->
      <div v-if="r.variants.length > 1" class="ha-result-strip" aria-label="Variants">
        <button
          v-for="(v, i) in r.variants"
          :key="i"
          type="button"
          :aria-pressed="i === r.pick"
          :aria-label="`Variant ${i + 1}`"
          :class="i === r.pick && 'is-on'"
          @click="pickVariant(r, i)"
        >
          <img :src="v" alt="" />
        </button>
      </div>
      <div class="ha-result-actions">
        <Button
          variant="secondary"
          size="sm"
          :disabled="busy"
          :title="r.cloud ? 'Same workflow, new seed · about 6 credits' : 'Same workflow, new seed'"
          @click="regenerateResult(r)"
        >
          <RefreshCw :size="13" />Regenerate<span v-if="r.cloud" class="ha-result-cost"
            >~6 credits</span
          >
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Download"
          title="Download"
          :disabled="busy || !shown"
          @click="download"
        >
          <Download :size="14" />
        </Button>
      </div>
    </template>
  </div>

  <!-- Mar's asset viewer; its Open workflow leads into ComfyUI. -->
  <AssetDetail
    v-if="viewing && asset"
    :asset="asset"
    :list="resultAssets(r)"
    :build="r.madeOn"
    :saveable="!saved"
    :on-workflow="openWorkflow"
    @go="
      (a) =>
        pickVariant(
          r,
          resultAssets(r).findIndex((x) => x.id === a.id)
        )
    "
    @save="saveResult(r)"
    @close="viewing = false"
  />
</template>

<style scoped>
.ha-result {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
/* Larger than on the Assets page: the card is the reply's end. */
.ha-result :deep(.mar-item) {
  max-width: 34rem;
}
.ha-result :deep(.mar-item .mar-item-name) {
  font-size: var(--text-body, 14px);
}
.ha-result-strip {
  display: flex;
  gap: 6px;
}
.ha-result-strip button {
  width: 52px;
  height: 40px;
  overflow: hidden;
  border-radius: 8px;
  opacity: 0.6;
  outline: none;
  transition: opacity 150ms ease;
}
.ha-result-strip button:hover,
.ha-result-strip button.is-on {
  opacity: 1;
}
.ha-result-strip button.is-on {
  box-shadow: 0 0 0 2px var(--color-base-foreground);
}
.ha-result-strip button:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.ha-result-strip img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ha-result-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.ha-result-cost {
  margin-left: 2px;
  color: var(--color-subtle-foreground);
}
.is-compact :deep(.mar-item) {
  max-width: none;
}
.is-compact .ha-result-strip button {
  width: 44px;
  height: 34px;
}
</style>
