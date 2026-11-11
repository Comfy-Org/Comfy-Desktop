<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  AppWindow,
  ArrowUpRight,
  Download,
  ImagePlus,
  RefreshCw,
  SlidersHorizontal,
  Workflow
} from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import MarItem from '../pages/MarItem.vue'
import type { MenuLine } from '../pages/menu'
import HomeAgentGraphThumb from './HomeAgentGraphThumb.vue'
import AssetDetail from '../assets/AssetDetail.vue'
import { saveFile } from '../assets/saveFile'
import {
  continueInComfy,
  graphModel,
  graphNodes,
  homeAgent,
  promoting,
  recipe,
  makeAppFromResult,
  openResultWorkflow,
  pickVariant,
  regenerateResult,
  resultAsset,
  resultAssets,
  saveResult,
  showResultWorkflow,
  type HomeAgentResult
} from './homeAgent'

/**
 * Milestone 12 · the result, as Mar's library card (pages/MarItem, grid,
 * not selectable), larger than on her pages. It ends the agent's reply.
 *  - Asset ("create …"): the picture; MarItem's own "Generating · NN%"
 *    chip while it runs; ⋯ holds Save to Assets and Open workflow, as on
 *    Assets; one row under it: the variants (from two on) left, Regenerate
 *    (its cost on Cloud) and Download right. A click opens Mar's AssetDetail viewer.
 *  - Workflow ("build …", Alex's demo): her Workflows card, this chat's
 *    graph as its cover (HomeAgentGraphThumb); under it, Open in ComfyUI
 *    and Make an app in the asset's row. A click, or ⋯ › Open in ComfyUI,
 *    is a way in too. No Regenerate or Download: those are an asset's.
 * `compact`: ComfyUI's Agent panel.
 */
const {
  result: r,
  compact = false,
  onWorkflow,
  cost = 6,
  promote = false,
  tweak = true
} = defineProps<{
  result: HomeAgentResult
  compact?: boolean
  /** Open workflow, when it isn't this chat's (the palette's quick run). */
  onWorkflow?: () => void
  /** Regenerate's Cloud credits: the agent's workflow ~6; an app's own. */
  cost?: number
  /** B2 (no preview, promote ComfyUI): the recipe line, Tweak in ComfyUI
   *  and the nudge after the 3rd Regenerate, on the latest result. */
  promote?: boolean
  /** B2: Tweak in ComfyUI on the row (off where a nudge already asks). */
  tweak?: boolean
}>()
// B2, once a chat: after the 3rd Regenerate on one result, a quiet line.
const regenNudge = ref(false)
watch(
  () => r.variants.length,
  (n) => {
    if (!promote || compact || n < 4 || homeAgent.nudged.includes('regen')) return
    homeAgent.nudged.push('regen')
    regenNudge.value = true
  }
)
const toWorkflow = (): void => (onWorkflow ? onWorkflow() : showResultWorkflow())

const viewing = ref(false)
const asset = computed(() => (r.variants.length ? resultAsset(r) : undefined))
const shown = computed(() => r.variants[r.pick])
const saved = computed(() => r.saved.includes(r.pick))
const busy = computed(() => r.progress !== null)
const isWorkflow = computed(() => r.kind === 'workflow')
// A regenerate in flight (the first picture is the card's own chip).
const pending = computed(() => busy.value && r.variants.length > 0)
const showStrip = computed(() => r.variants.length + (pending.value ? 1 : 0) > 1)

// Arrow keys move along the strip (roving tabindex) and pick as they go.
const strip = ref<HTMLElement>()
function onStripKey(e: KeyboardEvent): void {
  const last = r.variants.length - 1
  const to =
    e.key === 'ArrowRight'
      ? Math.min(last, r.pick + 1)
      : e.key === 'ArrowLeft'
        ? Math.max(0, r.pick - 1)
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? last
            : -1
  if (to < 0) return
  e.preventDefault()
  pickVariant(r, to)
  void nextTick(() => strip.value?.querySelectorAll<HTMLElement>('button')[to]?.focus())
}
// More variants than room (the panel): a soft fade on the cut edge.
const edge = ref({ start: false, end: false })
function measure(): void {
  const el = strip.value
  if (!el) return
  edge.value = {
    start: el.scrollLeft > 1,
    end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1
  }
}
// A new variant lands picked: keep it in view when the strip scrolls.
watch(
  () => [r.pick, r.variants.length, pending.value],
  () =>
    void nextTick(() => {
      strip.value
        ?.querySelector(pending.value ? '.is-pending' : '.is-on')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      measure()
    })
)
watch(showStrip, () => void nextTick(measure))

const meta = computed(() =>
  isWorkflow.value
    ? `${graphNodes.value} nodes · ${graphModel.value} · made on ${r.madeOn}`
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
        { label: 'Open workflow', icon: Workflow, run: toWorkflow }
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
  toWorkflow()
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
      <!-- The same graph as beside it (route D) and in ComfyUI's tab. -->
      <template v-if="isWorkflow" #media><HomeAgentGraphThumb /></template>
    </MarItem>

    <!-- Workflow: the same row as the asset's, Open in ComfyUI first (as
         a click on the card), then Mar's agent milestone's Make an app. -->
    <div v-if="isWorkflow" class="ha-result-row">
      <div class="ha-result-actions">
        <!-- B2 calls it as its header does. -->
        <Button
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="promoting && !compact ? continueInComfy() : openResultWorkflow()"
        >
          <ArrowUpRight :size="13" />{{
            promoting && !compact ? 'Continue in ComfyUI' : 'Open in ComfyUI'
          }}
        </Button>
        <Button
          variant="primary"
          size="sm"
          :disabled="busy || homeAgent.busy"
          @click="makeAppFromResult()"
        >
          <AppWindow :size="13" />Make an app
        </Button>
      </div>
    </div>

    <!-- B2: the workflow behind it, as a recipe (not a live graph); a
         click continues in ComfyUI. -->
    <button
      v-if="promote && !isWorkflow && !compact && !busy"
      type="button"
      class="ha-recipe"
      title="Continue in ComfyUI"
      @click="continueInComfy()"
    >
      <template v-for="(p, i) in recipe.parts" :key="i">
        <span v-if="i" class="ha-recipe-arrow" aria-hidden="true">→</span>
        <span class="ha-recipe-node">{{ p }}</span>
      </template>
      <span class="ha-recipe-count">· {{ recipe.count }} nodes</span>
    </button>

    <!-- One row under the card: variants left, Regenerate and Download
         right. The strip only once there's a second variant (or one is on
         its way); a single result keeps just the actions. -->
    <div v-if="!isWorkflow" class="ha-result-row">
      <div
        v-if="showStrip"
        ref="strip"
        class="ha-result-strip"
        role="group"
        aria-label="Variants"
        :class="[edge.start && 'is-cut-start', edge.end && 'is-cut-end']"
        @keydown="onStripKey"
        @scroll="measure"
      >
        <button
          v-for="(v, i) in r.variants"
          :key="i"
          type="button"
          class="ha-result-thumb"
          :class="i === r.pick && 'is-on'"
          :tabindex="i === r.pick ? 0 : -1"
          :aria-pressed="i === r.pick"
          :aria-label="`Variant ${i + 1}`"
          @click="pickVariant(r, i)"
        >
          <img :src="v" alt="" />
        </button>
        <!-- The variant on its way: fills in, and is picked, when it lands. -->
        <span
          v-if="pending"
          class="ha-result-thumb is-pending"
          role="img"
          :aria-label="`Variant ${r.variants.length + 1}, generating`"
        />
      </div>
      <div class="ha-result-actions">
        <Button
          variant="secondary"
          size="sm"
          :disabled="busy"
          :title="
            r.cloud ? `Same workflow, new seed · about ${cost} credits` : 'Same workflow, new seed'
          "
          @click="regenerateResult(r)"
        >
          <RefreshCw :size="13" :class="pending && 'ha-spin'" />{{
            pending ? 'Regenerating' : 'Regenerate'
          }}<span v-if="r.cloud && !pending" class="ha-result-cost"
            >~{{ cost }} credit{{ cost === 1 ? '' : 's' }}</span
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
        <!-- B2: after Regenerate (the lead) and Download. -->
        <Button
          v-if="promote && tweak && !compact"
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="continueInComfy()"
        >
          <SlidersHorizontal :size="13" />Tweak in ComfyUI
        </Button>
      </div>
    </div>
    <p v-if="regenNudge && !isWorkflow" class="ha-result-nudge">
      Want more control?
      <Button variant="link" size="sm" class="px-0" @click="continueInComfy()"
        >Try settings in ComfyUI</Button
      >
    </p>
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
.ha-result-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  max-width: 34rem;
}
/* Variants: small, so they read as takes on this result, not more results. */
.ha-result-strip {
  display: flex;
  min-width: 0;
  gap: 8px;
  padding: 4px; /* room for the selected ring */
  margin: -4px;
  overflow-x: auto;
  scrollbar-width: none;
}
.ha-result-strip.is-cut-start {
  mask-image: linear-gradient(to right, transparent, #000 24px);
}
.ha-result-strip.is-cut-end {
  mask-image: linear-gradient(to left, transparent, #000 24px);
}
.ha-result-strip.is-cut-start.is-cut-end {
  mask-image: linear-gradient(to right, transparent, #000 24px calc(100% - 24px), transparent);
}
/* Mar's prefix: the shell's button reset otherwise wins (size, radius). */
:root .proto-ui.proto-ui.proto-ui .ha-result-thumb,
.ha-result-thumb {
  flex: none;
  width: 64px;
  height: 40px;
  padding: 0;
  border: 0;
  overflow: hidden;
  /* A step under the card's picture (--radius-card). */
  border-radius: calc(var(--radius-control) - 2px);
  opacity: 0.6;
  outline: none;
  transition:
    opacity 150ms ease,
    box-shadow 150ms ease;
}
.ha-result-thumb:hover,
.ha-result-thumb:focus-visible,
.ha-result-thumb.is-on {
  opacity: 1;
}
/* Selected: a ring off the image, the gap in the page colour. */
.ha-result-thumb.is-on {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-base-foreground);
}
.ha-result-thumb:focus-visible {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-border-focus);
}
.ha-result-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
/* On its way: Mar's skeleton sheen (pages/MarPage .mar-sk). */
.ha-result-thumb.is-pending {
  opacity: 1;
  background: linear-gradient(
      100deg,
      transparent 30%,
      color-mix(in oklch, var(--color-base-foreground) 6%, transparent) 50%,
      transparent 70%
    )
    color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  background-size: 250% 100%;
  animation: ha-shimmer 1.4s linear infinite;
}
@keyframes ha-shimmer {
  to {
    background-position: -150% 0;
  }
}
.ha-spin {
  animation: ha-spin 1s linear infinite;
}
@keyframes ha-spin {
  to {
    rotate: 360deg;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ha-result-thumb.is-pending,
  .ha-spin {
    animation: none;
  }
}
.ha-result-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.ha-recipe {
  display: flex;
  max-width: 34rem;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  padding: 2px 0;
  color: var(--color-subtle-foreground);
  font-size: 12px;
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .ha-recipe {
  padding: 2px 0;
  border: 0;
  background: none;
}
.ha-recipe-node {
  padding: 2px 8px;
  border-radius: var(--radius-min);
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-muted-foreground);
}
.ha-recipe:hover .ha-recipe-node {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
}
.ha-recipe-arrow,
.ha-recipe-count {
  color: var(--color-subtle-foreground);
}
.ha-result-nudge {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-ui);
}
.ha-result-cost {
  margin-left: 2px;
  color: var(--color-subtle-foreground);
}
.is-compact .ha-result-row {
  max-width: none;
}
/* The panel is narrow: the cost stays in Regenerate's tooltip. */
.is-compact .ha-recipe {
  display: flex;
  max-width: 34rem;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  padding: 2px 0;
  color: var(--color-subtle-foreground);
  font-size: 12px;
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .ha-recipe {
  padding: 2px 0;
  border: 0;
  background: none;
}
.ha-recipe-node {
  padding: 2px 8px;
  border-radius: var(--radius-min);
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-muted-foreground);
}
.ha-recipe:hover .ha-recipe-node {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
}
.ha-recipe-arrow,
.ha-recipe-count {
  color: var(--color-subtle-foreground);
}
.ha-result-nudge {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-ui);
}
.ha-result-cost {
  display: none;
}
.is-compact :deep(.mar-item) {
  max-width: none;
}
</style>
