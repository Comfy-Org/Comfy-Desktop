<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Download, LoaderCircle, Plus, RefreshCw } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import AssetDetail from '../assets/AssetDetail.vue'
import { saveFile } from '../assets/saveFile'
import {
  openResultWorkflow,
  pickVariant,
  regenerateResult,
  resultAsset,
  resultAssets,
  saveResult,
  type HomeAgentResult
} from './homeAgent'

/**
 * Milestone 12 · a result as an asset (Alex 11-10): the picture itself, its
 * variants from Regenerate as a strip under it, a quiet "Made on …", and
 * the asset's actions: Regenerate (same workflow, new seed; its cost on
 * Cloud), Download, Save to Assets. A click opens Mar's asset viewer
 * (assets/AssetDetail: zoom, Generation details, Download, Open workflow),
 * whose Open workflow is the way into ComfyUI from a result. Used in the
 * full-screen chat and, `compact`, in ComfyUI's Agent panel.
 */
const { result: r, compact = false } = defineProps<{
  result: HomeAgentResult
  compact?: boolean
}>()

const viewing = ref(false)
const shown = computed(() => r.variants[r.pick]!)
const asset = computed(() => resultAsset(r))
const saved = computed(() => r.saved.includes(r.pick))

function download(): void {
  saveFile(shown.value, asset.value.name)
}
function openWorkflow(): void {
  viewing.value = false
  openResultWorkflow()
}
</script>

<template>
  <figure class="ha-asset" :class="compact && 'is-compact'">
    <button
      type="button"
      class="ha-asset-main"
      :style="r.size ? { aspectRatio: `${r.size[0]} / ${r.size[1]}` } : undefined"
      :aria-label="`Open ${asset.name}`"
      @click="viewing = true"
    >
      <img :src="shown" :alt="r.title" />
      <span v-if="r.regenerating" class="ha-asset-busy" role="status">
        <LoaderCircle :size="16" class="animate-spin" />Regenerating…
      </span>
    </button>

    <!-- Variants: the same workflow, new seeds. A click shows one large. -->
    <div v-if="r.variants.length > 1" class="ha-asset-strip" aria-label="Variants">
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

    <figcaption>
      <span class="ha-asset-made">Made on {{ r.madeOn }}</span>
      <span class="ha-asset-actions">
        <Button
          variant="secondary"
          size="sm"
          :disabled="r.regenerating"
          :title="r.cloud ? 'Same workflow, new seed · about 6 credits' : 'Same workflow, new seed'"
          @click="regenerateResult(r)"
        >
          <RefreshCw :size="13" />Regenerate<span v-if="r.cloud" class="ha-asset-cost"
            >~6 credits</span
          >
        </Button>
        <Button
          variant="ghost"
          :size="compact ? 'icon-sm' : 'sm'"
          aria-label="Download"
          @click="download"
        >
          <Download :size="13" /><template v-if="!compact">Download</template>
        </Button>
        <Button
          variant="ghost"
          :size="compact ? 'icon-sm' : 'sm'"
          :aria-label="saved ? 'Saved to Assets' : 'Save to Assets'"
          :disabled="saved"
          @click="saveResult(r)"
        >
          <component :is="saved ? Check : Plus" :size="13" /><template v-if="!compact">{{
            saved ? 'Saved' : 'Save to Assets'
          }}</template>
        </Button>
      </span>
    </figcaption>
  </figure>

  <!-- Mar's asset viewer; its Open workflow leads into ComfyUI. -->
  <AssetDetail
    v-if="viewing"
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
.ha-asset {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  animation: ha-asset-in 320ms cubic-bezier(0.16, 1, 0.3, 1);
}
.ha-asset-main {
  position: relative;
  display: block;
  overflow: hidden;
  border-radius: 14px;
  aspect-ratio: 4 / 3;
  max-height: 380px;
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  outline: none;
  cursor: zoom-in;
}
.ha-asset-main:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.ha-asset-main img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 500ms cubic-bezier(0.16, 1, 0.3, 1);
}
.ha-asset-main:hover img {
  transform: scale(1.02);
}
.ha-asset-busy {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgb(0 0 0 / 0.45);
  backdrop-filter: blur(6px);
  color: white;
  font-size: var(--text-ui);
}
.ha-asset-strip {
  display: flex;
  gap: 6px;
}
.ha-asset-strip button {
  width: 52px;
  height: 40px;
  overflow: hidden;
  border-radius: 8px;
  opacity: 0.6;
  outline: none;
  transition: opacity 150ms ease;
}
.ha-asset-strip button:hover,
.ha-asset-strip button.is-on {
  opacity: 1;
}
.ha-asset-strip button.is-on {
  box-shadow: 0 0 0 2px var(--color-base-foreground);
}
.ha-asset-strip button:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.ha-asset-strip img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ha-asset figcaption {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.ha-asset-made {
  color: var(--color-subtle-foreground);
  font-size: var(--text-ui);
}
.ha-asset-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.ha-asset-cost {
  margin-left: 2px;
  color: var(--color-subtle-foreground);
}
/* ComfyUI's Agent panel: narrower, the picture full width. */
.is-compact .ha-asset-main {
  border-radius: var(--mar-tab-radius, 10px);
}
.is-compact .ha-asset-strip button {
  width: 44px;
  height: 34px;
}
.is-compact .ha-asset-made {
  font-size: 12px;
}
@keyframes ha-asset-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ha-asset,
  .ha-asset-main img {
    animation: none;
    transition: none;
  }
}
</style>
