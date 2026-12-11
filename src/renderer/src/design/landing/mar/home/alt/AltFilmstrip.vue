<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight } from 'lucide-vue-next'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import AltPeek from './AltPeek.vue'
import FitThumb from '../FitThumb.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { ownWorkflowsName } from '../../shell/sidebarSections'
import { go } from '../../../useProto'
import type { ArcItem } from '../../userStates/arcItems'
import {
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

const strip = ref<HTMLElement>()
const { w: stripW } = useBox(strip)
const main = ref<HTMLElement>()
const { w, h } = useBox(main)

const THUMB_GAP = 8
const SEG_GAP = 28
const target = computed(() => (h.value < 460 ? 56 : h.value < 640 ? 64 : 76))
const appsShown = computed(() => (has('apps') ? apps : []))
const tplShown = computed(() => {
  if (!has('workflows')) return []
  const step = target.value + THUMB_GAP
  const taken = appsShown.value.length ? appsShown.value.length * step + SEG_GAP : 0
  return templates.slice(0, Math.max(3, Math.floor((stripW.value - 12 - taken + THUMB_GAP) / step)))
})
const reel = computed(() => [...tplShown.value, ...appsShown.value])
const thumb = computed(() => {
  const segs = Number(tplShown.value.length > 0) + Number(appsShown.value.length > 0)
  const n = reel.value.length
  if (!n || !stripW.value) return target.value
  const room = stripW.value - 12 - (segs - 1) * SEG_GAP - (n - segs) * THUMB_GAP
  return Math.floor(Math.min(target.value * 1.25, room / n))
})

const picked = ref<ArcItem>()
const focus = computed(() =>
  picked.value && reel.value.includes(picked.value) ? picked.value : reel.value[0]
)

const PANEL_MIN = 300
const PANEL_MAX = 520
const GAP = 24
const stage = computed(() => Math.max(200, Math.min(h.value, w.value - PANEL_MIN - GAP)))
const panel = computed(() => Math.min(PANEL_MAX, Math.max(PANEL_MIN, w.value - stage.value - GAP)))
const style = computed(() => ({
  '--fs-stage': px(stage.value),
  '--fs-panel': px(panel.value),
  '--fs-thumb': px(thumb.value),
  '--fs-gap': px(THUMB_GAP),
  '--fs-seg': px(SEG_GAP)
}))

const list = ref<HTMLElement>()
const { h: listH } = useBox(list)
const ROW = 48
const rows = computed(() =>
  recent.slice(0, Math.max(1, Math.min(6, Math.floor((listH.value + 4) / ROW))))
)
const tall = computed(() => h.value >= 620)
const kind = (x: ArcItem): string => (x.kind === 'app' ? 'App' : 'Template')
</script>

<template>
  <div class="fs" :style>
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div ref="main" class="fs-main">
      <div v-if="focus" class="fs-stage">
        <Transition name="fs-swap">
          <AltTile :key="focus.id" :item="focus" quiet class="fs-stage-tile" />
        </Transition>
      </div>
      <aside class="fs-panel">
        <div v-if="focus" class="fs-info" aria-live="polite">
          <span class="fs-kind">{{ kind(focus) }}</span>
          <h2 class="fs-title">{{ focus.label }}</h2>
          <p class="fs-does">{{ focus.does }}</p>
          <button type="button" class="fs-open" @click="focus.open()">
            Open {{ kind(focus).toLowerCase() }}<ArrowRight :size="15" aria-hidden="true" />
          </button>
        </div>
        <section v-if="has('recents')" class="fs-rec" data-home-section="recents">
          <HomeSectionHeader
            title="Recently used"
            :link-tip="ownWorkflowsName"
            add-label="New workflow"
            @open="go('workflows')"
          />
          <div ref="list" class="fs-rec-list">
            <button
              v-for="r in rows"
              :key="r.id"
              type="button"
              class="fs-rec-row"
              :aria-label="`Open ${r.title}, ${r.when}`"
              @click="r.open()"
            >
              <FitThumb :item="r" :cover-kind="coverKind" class="fs-rec-thumb" />
              <span class="fs-rec-name">{{ r.title }}</span>
              <span class="fs-rec-when">{{ r.when }}</span>
            </button>
          </div>
        </section>
        <MarBuildsRow
          v-if="has('builds')"
          class="fs-builds"
          :class="!tall && 'alt-even alt-tight'"
          :look="tall ? 'stack' : 'chips'"
          data-home-section="builds"
        />
      </aside>
    </div>
    <div ref="strip" class="fs-strip">
      <section v-if="tplShown.length" class="fs-seg" data-home-section="workflows">
        <HomeSectionHeader
          :title="templatesTitle"
          :link-tip="`All ${templatesTitle.toLowerCase()}`"
          add-label=""
          @open="seeTemplates"
        />
        <div class="fs-reel">
          <button
            v-for="x in tplShown"
            :key="x.id"
            type="button"
            class="fs-frame"
            :class="focus === x && 'is-on'"
            :aria-label="`Open ${x.label}: ${x.does}`"
            :aria-current="focus === x"
            @pointerenter="picked = x"
            @focus="picked = x"
            @click="x.open()"
          >
            <AltPeek :src="x.src" />
          </button>
        </div>
      </section>
      <section v-if="appsShown.length" class="fs-seg" data-home-section="apps">
        <HomeSectionHeader title="Apps" link-tip="All apps" add-label="" @open="seeApps" />
        <div class="fs-reel">
          <button
            v-for="x in appsShown"
            :key="x.id"
            type="button"
            class="fs-frame"
            :class="focus === x && 'is-on'"
            :aria-label="`Open ${x.label}: ${x.does}`"
            :aria-current="focus === x"
            @pointerenter="picked = x"
            @focus="picked = x"
            @click="x.open()"
          >
            <AltPeek :src="x.src" />
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style>
.fs {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(14px, 2.4vh, 24px);
}
.fs-main {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  justify-content: center;
  gap: 24px;
}
.fs-stage {
  position: relative;
  width: var(--fs-stage);
  height: var(--fs-stage);
  flex: none;
}
:root .proto-ui.proto-ui.proto-ui .fs-stage-tile {
  position: absolute;
  inset: 0;
  border-radius: 20px;
}
.fs-swap-enter-active,
.fs-swap-leave-active {
  transition: opacity 260ms ease;
}
.fs-swap-enter-from,
.fs-swap-leave-to {
  opacity: 0;
}
.fs-panel {
  display: flex;
  overflow: hidden;
  width: var(--fs-panel);
  min-height: 0;
  flex: none;
  flex-direction: column;
  gap: 22px;
}
.fs-info {
  display: grid;
  justify-items: start;
  gap: 8px;
}
.fs-kind {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--color-secondary-background);
  color: var(--color-muted-foreground);
  font-size: 11px;
  font-weight: 500;
  line-height: 14px;
}
.fs-title {
  max-width: 100%;
  overflow: hidden;
  color: var(--color-base-foreground);
  font-size: clamp(22px, 2.2vw, 30px);
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.15;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fs-does {
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  line-height: 20px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
:root .proto-ui.proto-ui.proto-ui .fs-open {
  display: inline-flex;
  height: 36px;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  padding: 0 16px;
  border-radius: 999px;
  background: var(--color-base-foreground);
  color: var(--color-content-background);
  font-size: var(--text-sm);
  font-weight: 500;
  outline: none;
  transition: opacity 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .fs-open:hover {
  opacity: 0.88;
}
:root .proto-ui.proto-ui.proto-ui .fs-open:focus-visible {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-border-focus);
}
.fs-rec {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
}
.fs-rec-list {
  display: grid;
  min-height: 92px;
  flex: 1 1 0;
  align-content: start;
  gap: 4px;
  overflow: hidden;
}
:root .proto-ui.proto-ui.proto-ui .fs-rec-row {
  display: grid;
  height: 44px;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 0 10px 0 5px;
  border-radius: 10px;
  text-align: left;
  outline: none;
  transition: background-color 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .fs-rec-row:hover {
  background: var(--color-card-background);
}
:root .proto-ui.proto-ui.proto-ui .fs-rec-row:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .fs-rec-thumb {
  width: 34px;
  height: 34px;
  border-radius: 8px;
}
.fs-rec-name {
  overflow: hidden;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fs-rec-when {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .ha .fs-builds.mbr-row {
  flex: none;
}
.fs-strip {
  display: flex;
  flex: none;
  gap: var(--fs-seg);
  margin: clamp(10px, 2vh, 20px) -6px 0;
  padding: 4px 6px 2px;
  overflow: hidden;
}
.fs-seg {
  min-width: 0;
}
:root .proto-ui.proto-ui.proto-ui .ha .fs-seg .hsh {
  margin-bottom: 8px;
}
.fs-reel {
  display: flex;
  gap: var(--fs-gap);
}
:root .proto-ui.proto-ui.proto-ui .fs-frame {
  position: relative;
  width: var(--fs-thumb);
  height: var(--fs-thumb);
  flex: none;
  padding: 0;
  border-radius: 10px;
  outline: none;
  opacity: 0.62;
  transition:
    opacity 200ms ease,
    translate 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
:root .proto-ui.proto-ui.proto-ui .fs-frame > .apk {
  width: 100%;
  height: 100%;
  border-radius: inherit;
}
:root .proto-ui.proto-ui.proto-ui .fs-frame:hover {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .fs-frame.is-on {
  opacity: 1;
  translate: 0 -4px;
}
:root .proto-ui.proto-ui.proto-ui .fs-frame.is-on::after,
:root .proto-ui.proto-ui.proto-ui .fs-frame:focus-visible::after {
  position: absolute;
  inset: -3px;
  border: 2px solid var(--color-base-foreground);
  border-radius: 13px;
  content: '';
}
:root .proto-ui.proto-ui.proto-ui .fs-frame:focus-visible::after {
  border-color: var(--color-border-focus);
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .fs-frame {
    transition: none;
  }
  :root .proto-ui.proto-ui.proto-ui .fs-frame.is-on {
    translate: none;
  }
}
</style>
