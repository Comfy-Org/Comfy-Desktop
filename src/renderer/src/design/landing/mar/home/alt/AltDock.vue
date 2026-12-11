<script setup lang="ts">
import { computed, ref } from 'vue'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import FitThumb from '../FitThumb.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { ownWorkflowsName } from '../../shell/sidebarSections'
import { go } from '../../../useProto'
import {
  ALT_GAP,
  altContent,
  fitSquares,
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

const HEAD = 34
const gallery = ref<HTMLElement>()
const { w, h } = useBox(gallery)
const bands = computed(() => Number(has('workflows')) + Number(has('apps')))
const room = computed(() => h.value - bands.value * HEAD - Math.max(0, bands.value - 1) * 20)
const BIG = 0.57
const tplFit = computed(() =>
  fitSquares(w.value, bands.value > 1 ? room.value * BIG : room.value, 1, { min: 140, max: 420 })
)
const appFit = computed(() =>
  fitSquares(w.value, bands.value > 1 ? room.value * (1 - BIG) : room.value, 1, {
    min: 112,
    max: 320
  })
)
const style = computed(() => ({
  '--hdk-tpl': px(tplFit.value.size),
  '--hdk-app': px(appFit.value.size),
  '--hdk-gap': px(ALT_GAP)
}))

const wrap = ref<HTMLElement>()
const { w: wrapW } = useBox(wrap)
const PILL = 168
const BUILDS_W = 480
const DOCK_PAD = 32 + 2 + 37
const pills = computed(() => {
  const taken = has('builds') ? BUILDS_W : 0
  const room = wrapW.value - taken - DOCK_PAD
  return recent.slice(0, Math.max(1, Math.min(5, Math.floor((room + 8) / (PILL + 8)))))
})
const line = (when: string, meta: string): string => [meta, when].filter(Boolean).join(' · ')
</script>

<template>
  <div class="hdk">
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div ref="gallery" class="hdk-gallery" :style>
      <section v-if="has('workflows')" class="hdk-band" data-home-section="workflows">
        <HomeSectionHeader
          :title="templatesTitle"
          :link-tip="`All ${templatesTitle.toLowerCase()}`"
          add-label=""
          @open="seeTemplates"
        />
        <div class="hdk-row">
          <AltTile v-for="x in templates" :key="x.id" :item="x" class="hdk-tile is-big" />
        </div>
      </section>
      <section v-if="has('apps')" class="hdk-band" data-home-section="apps">
        <HomeSectionHeader title="Apps" link-tip="All apps" add-label="" @open="seeApps" />
        <div class="hdk-row">
          <AltTile v-for="x in apps" :key="x.id" :item="x" class="hdk-tile" />
        </div>
      </section>
    </div>
    <div v-if="has('recents') || has('builds')" ref="wrap" class="hdk-dock-wrap">
      <div class="hdk-dock">
        <section v-if="has('recents')" class="hdk-group hdk-rec" data-home-section="recents">
          <HomeSectionHeader
            title="Recently used"
            :link-tip="ownWorkflowsName"
            add-label="New workflow"
            @open="go('workflows')"
          />
          <div class="hdk-pills">
            <button
              v-for="r in pills"
              :key="r.id"
              type="button"
              class="hdk-pill"
              :aria-label="`Open ${r.title}, ${line(r.when, r.meta)}`"
              @click="r.open()"
            >
              <FitThumb :item="r" :cover-kind="coverKind" class="hdk-pill-thumb" />
              <span class="hdk-pill-text">
                <span class="hdk-pill-name">{{ r.title }}</span>
                <span class="hdk-pill-meta">{{ r.when }}</span>
              </span>
            </button>
          </div>
        </section>
        <span v-if="has('recents') && has('builds')" class="hdk-rule" aria-hidden="true" />
        <MarBuildsRow
          v-if="has('builds')"
          class="hdk-group hdk-builds alt-even alt-tight"
          look="chips"
          data-home-section="builds"
        />
      </div>
    </div>
  </div>
</template>

<style>
.hdk {
  display: flex;
  min-height: 0;
  flex-direction: column;
}
.hdk-gallery {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
  justify-content: center;
  gap: 20px;
  overflow: hidden;
}
.hdk-band {
  min-width: 0;
}
.hdk-row {
  display: flex;
  gap: var(--hdk-gap);
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
  mask-image: linear-gradient(to right, #000 calc(100% - 48px), transparent);
}
.hdk-row::-webkit-scrollbar {
  display: none;
}
:root .proto-ui.proto-ui.proto-ui .hdk-tile {
  width: var(--hdk-app);
  flex: none;
  scroll-snap-align: start;
}
:root .proto-ui.proto-ui.proto-ui .hdk-tile.is-big {
  width: var(--hdk-tpl);
}
.hdk-dock-wrap {
  display: flex;
  flex: none;
  justify-content: center;
  padding: clamp(16px, 2.6vh, 28px) 0 clamp(14px, 2.4vh, 24px);
}
.hdk-dock {
  display: grid;
  max-width: 100%;
  grid-auto-columns: auto;
  grid-auto-flow: column;
  align-items: stretch;
  gap: 18px;
  padding: 12px 16px 14px;
  border: 1px solid color-mix(in oklch, var(--color-base-foreground) 9%, transparent);
  border-radius: 22px;
  background: color-mix(in oklab, var(--color-card-background) 72%, transparent);
  box-shadow: var(--shadow-popover);
  backdrop-filter: blur(var(--blur-glass)) saturate(1.4);
}
:root .proto-ui.proto-ui.proto-ui .ha .hdk-builds.mbr-row {
  width: 480px;
}
:root .proto-ui.proto-ui.proto-ui .hdk-dock .hsh {
  height: 20px;
  margin-bottom: 8px;
  padding-left: 4px;
}
.hdk-group {
  min-width: 0;
}
.hdk-rule {
  width: 1px;
  align-self: stretch;
  min-height: 72px;
  background: var(--color-border-default);
}
.hdk-pills {
  display: flex;
  gap: 8px;
  overflow: hidden;
}
:root .proto-ui.proto-ui.proto-ui .hdk-pill {
  display: grid;
  width: 168px;
  height: 44px;
  flex: none;
  grid-template-columns: 34px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  padding: 0 12px 0 5px;
  border-radius: 12px;
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  text-align: left;
  outline: none;
  transition:
    background-color 150ms ease,
    translate 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
:root .proto-ui.proto-ui.proto-ui .hdk-pill:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  translate: 0 -2px;
}
:root .proto-ui.proto-ui.proto-ui .hdk-pill:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .hdk-pill-thumb {
  width: 34px;
  height: 34px;
  border-radius: 8px;
}
.hdk-pill-text {
  display: grid;
  min-width: 0;
}
.hdk-pill-name,
.hdk-pill-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hdk-pill-name {
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 18px;
}
.hdk-pill-meta {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 15px;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .hdk-pill {
    transition: none;
  }
  :root .proto-ui.proto-ui.proto-ui .hdk-pill:hover {
    translate: none;
  }
}
</style>
