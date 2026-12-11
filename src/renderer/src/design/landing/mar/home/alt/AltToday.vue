<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight } from 'lucide-vue-next'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import HomeFitRecents from '../HomeFitRecents.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { ownWorkflowsName } from '../../shell/sidebarSections'
import { go } from '../../../useProto'
import {
  ALT_GAP,
  altContent,
  px,
  seeApps,
  seeTemplates,
  templatesTitle,
  useBox,
  type AltProps
} from './altFit'

const { greeting, sections, recent, coverKind } = defineProps<AltProps>()
const has = (id: string): boolean => sections.includes(id)

const { templates, apps } = altContent()
const feature = computed(() => (has('workflows') ? templates[0] : apps[0]))
const today = new Date().toLocaleDateString('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric'
})

const stage = ref<HTMLElement>()
const { w, h } = useBox(stage)
const HEAD = 34
const SPLIT = 28
const bands = computed(() => Number(has('workflows')) + Number(has('apps')))
const solved = computed(() => {
  const b = Math.max(1, bands.value)
  const room = (b - 1) * ALT_GAP + b * HEAD
  const tallest = (h.value - room) / b
  const cap = w.value >= 1600 ? 340 : 264
  for (let n = 2; n < 12; n++) {
    const m = (w.value - room - SPLIT - (n - 1) * ALT_GAP) / (b + n)
    if (m <= Math.min(tallest, cap)) return { n, m: Math.floor(m), side: Math.floor(b * m + room) }
  }
  return { n: 2, m: 120, side: 360 }
})
const side = computed(() => solved.value.side)
const mosaic = computed(() => ({ n: solved.value.n, size: solved.value.m }))
const moreTemplates = computed(() =>
  has('workflows') ? templates.slice(1, 1 + mosaic.value.n) : []
)
const moreApps = computed(() =>
  has('apps') ? apps.slice(has('workflows') ? 0 : 1).slice(0, mosaic.value.n) : []
)
const style = computed(() => ({
  '--tdy-side': px(side.value),
  '--tdy-tile': px(mosaic.value.size),
  '--tdy-cols': String(mosaic.value.n)
}))
const featureKind = computed(() => (feature.value?.kind === 'app' ? 'App' : 'Template'))
</script>

<template>
  <div class="tdy">
    <AltHead :greeting :kicker="today" :search="has('search')"><slot name="search" /></AltHead>
    <div ref="stage" class="tdy-stage" :style>
      <button
        v-if="feature"
        type="button"
        class="tdy-feature"
        :data-home-section="has('workflows') ? 'workflows' : 'apps'"
        :aria-label="`Open ${feature.label}: ${feature.does}`"
        @click="feature.open()"
      >
        <img :src="feature.src" alt="" draggable="false" />
        <span class="tdy-feature-shade" aria-hidden="true" />
        <span class="tdy-feature-kicker">{{ featureKind }} of the week</span>
        <span class="tdy-feature-words">
          <span class="tdy-feature-title">{{ feature.label }}</span>
          <span class="tdy-feature-does">{{ feature.does }}</span>
          <span class="tdy-feature-go"
            >Open {{ featureKind.toLowerCase() }}<ArrowRight :size="14" aria-hidden="true"
          /></span>
        </span>
      </button>
      <div class="tdy-mosaic">
        <section v-if="moreTemplates.length" class="tdy-band">
          <HomeSectionHeader
            :title="templatesTitle"
            :link-tip="`All ${templatesTitle.toLowerCase()}`"
            add-label=""
            @open="seeTemplates"
          />
          <div class="tdy-row">
            <AltTile v-for="x in moreTemplates" :key="x.id" :item="x" />
          </div>
        </section>
        <section v-if="moreApps.length" class="tdy-band" data-home-section="apps">
          <HomeSectionHeader title="Apps" link-tip="All apps" add-label="" @open="seeApps" />
          <div class="tdy-row">
            <AltTile v-for="x in moreApps" :key="x.id" :item="x" />
          </div>
        </section>
      </div>
    </div>
    <div v-if="has('recents') || has('builds')" class="tdy-work">
      <section v-if="has('recents')" class="tdy-rec" data-home-section="recents">
        <HomeSectionHeader
          title="Recently used"
          :link-tip="ownWorkflowsName"
          add-label="New workflow"
          @open="go('workflows')"
        />
        <HomeFitRecents :items="recent" look="mini" :cover-kind="coverKind" />
      </section>
      <MarBuildsRow
        v-if="has('builds')"
        class="tdy-builds alt-even"
        look="chips"
        data-home-section="builds"
      />
    </div>
  </div>
</template>

<style>
.tdy {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(16px, 2.6vh, 28px);
}
.tdy-stage {
  display: grid;
  min-height: 0;
  flex: 1 1 0;
  grid-template-columns: var(--tdy-side) minmax(0, 1fr);
  align-content: center;
  align-items: start;
  column-gap: 28px;
  overflow: hidden;
}
:root .proto-ui.proto-ui.proto-ui .tdy-feature {
  position: relative;
  display: block;
  width: var(--tdy-side);
  height: var(--tdy-side);
  overflow: hidden;
  padding: 0;
  border-radius: 16px;
  background: var(--color-card-background);
  text-align: left;
  outline: none;
  isolation: isolate;
}
:root .proto-ui.proto-ui.proto-ui .tdy-feature:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.tdy-feature > img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: scale 700ms cubic-bezier(0.22, 1, 0.36, 1);
}
.tdy-feature:is(:hover, :focus-visible) > img {
  scale: 1.03;
}
.tdy-feature-shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(to top, rgb(0 0 0 / 0.82), rgb(0 0 0 / 0.35) 34%, transparent 58%),
    linear-gradient(to bottom, rgb(0 0 0 / 0.45), transparent 24%);
}
.tdy-feature-kicker {
  position: absolute;
  top: 18px;
  left: 20px;
  color: rgb(255 255 255 / 0.82);
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 16px;
  letter-spacing: 0.09em;
  text-transform: uppercase;
}
.tdy-feature-words {
  position: absolute;
  right: 20px;
  bottom: 20px;
  left: 20px;
  display: grid;
  gap: 6px;
  color: #fff;
}
.tdy-feature-title,
.tdy-feature-does {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tdy-feature-title {
  font-size: clamp(22px, 1.4vw + 8px, 36px);
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: -0.02em;
}
.tdy-feature-does {
  color: rgb(255 255 255 / 0.76);
  font-size: var(--text-sm);
  line-height: 20px;
}
.tdy-feature-go {
  display: inline-flex;
  width: max-content;
  height: 32px;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding: 0 14px;
  border-radius: 999px;
  background: rgb(255 255 255 / 0.92);
  color: #111;
  font-size: var(--text-sm);
  font-weight: 500;
  transition: background-color 160ms ease;
}
.tdy-feature-go > svg {
  transition: translate 200ms ease;
}
.tdy-feature:is(:hover, :focus-visible) .tdy-feature-go {
  background: #fff;
}
.tdy-feature:is(:hover, :focus-visible) .tdy-feature-go > svg {
  translate: 2px 0;
}
.tdy-mosaic {
  display: flex;
  height: var(--tdy-side);
  min-width: 0;
  flex-direction: column;
  justify-content: space-between;
}
.tdy-row {
  display: grid;
  grid-template-columns: repeat(var(--tdy-cols), var(--tdy-tile));
  gap: 12px;
}
.tdy-work {
  display: grid;
  flex: none;
  grid-template-columns: minmax(0, 1fr);
  gap: clamp(14px, 2vh, 22px);
  padding-top: clamp(16px, 2.6vh, 28px);
}
.tdy-rec {
  min-width: 0;
}
@container ha (min-width: 1180px) {
  .tdy-work {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 28px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .tdy-feature > img,
  .tdy-feature-go > svg {
    transition: none;
  }
}
</style>
