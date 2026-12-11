<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronRight } from 'lucide-vue-next'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import AltRecentCard from './AltRecentCard.vue'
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

type Shelf = 'workflows' | 'apps' | 'recents'

const { greeting, sections, recent, coverKind } = defineProps<AltProps>()
const has = (id: string): boolean => sections.includes(id)
const { templates, apps } = altContent()

const shelves = computed(() => (['workflows', 'apps', 'recents'] as Shelf[]).filter(has))
const picked = ref<Shelf>()
const active = computed<Shelf | undefined>(() =>
  picked.value && shelves.value.includes(picked.value) ? picked.value : shelves.value[0]
)
let timer: ReturnType<typeof setTimeout> | undefined
function preview(id: Shelf): void {
  clearTimeout(timer)
  timer = setTimeout(() => (picked.value = id), 90)
}
function pick(id: Shelf): void {
  clearTimeout(timer)
  picked.value = id
}
function cancel(): void {
  clearTimeout(timer)
}

const title = (id: Shelf): string =>
  id === 'workflows' ? templatesTitle.value : id === 'apps' ? 'Apps' : 'Recently used'
const count = (id: Shelf): string =>
  id === 'workflows'
    ? `${templates.length} picked for you`
    : id === 'apps'
      ? `${apps.length} ready to run`
      : `${recent.length} opened this week`
const peek = (id: Shelf): { id: string; src: string }[] =>
  (id === 'workflows' ? templates : apps).slice(0, 3).map((x) => ({ id: x.id, src: x.src }))

const stage = ref<HTMLElement>()
const { w, h } = useBox(stage)
const items = computed(() => (active.value === 'apps' ? apps : templates))
const fit = computed(() => {
  const area = Math.max(1, w.value * h.value)
  const options = [2, 3, 4]
    .map((rows) => {
      const most = Math.ceil(items.value.length / rows)
      const f = fitSquares(w.value, h.value, rows, { min: 120, max: 340, most })
      const used = (f.n * f.size + (f.n - 1) * ALT_GAP) * (rows * f.size + (rows - 1) * ALT_GAP)
      const fits = rows * f.size + (rows - 1) * ALT_GAP <= h.value + 1
      return { rows, ...f, score: fits ? used / area : 0 }
    })
    .sort((a, b) => b.score - a.score)
  return options[0] ?? { rows: 2, n: 3, size: 200 }
})
const style = computed(() => ({
  '--sp-tile': px(fit.value.size),
  '--sp-cols': String(fit.value.n),
  '--sp-gap': px(ALT_GAP)
}))
const shown = computed(() => items.value.slice(0, fit.value.n * fit.value.rows))
const see = (): void => {
  if (active.value === 'apps') seeApps()
  else if (active.value === 'recents') go('workflows')
  else seeTemplates()
}
</script>

<template>
  <div class="hsp">
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div class="hsp-body">
      <nav class="hsp-index" aria-label="Home sections">
        <button
          v-for="id in shelves"
          :key="id"
          type="button"
          class="hsp-entry"
          :class="active === id && 'is-on'"
          :aria-pressed="active === id"
          :data-home-section="id"
          @pointerenter="preview(id)"
          @pointerleave="cancel"
          @focus="pick(id)"
          @click="pick(id)"
        >
          <span class="hsp-peek" aria-hidden="true">
            <template v-if="id === 'recents'">
              <FitThumb
                v-for="r in recent.slice(0, 3)"
                :key="r.id"
                :item="r"
                :cover-kind="coverKind"
                class="hsp-peek-one"
              />
            </template>
            <template v-else>
              <img
                v-for="p in peek(id)"
                :key="p.id"
                :src="p.src"
                alt=""
                class="hsp-peek-one"
                draggable="false"
              />
            </template>
          </span>
          <span class="hsp-entry-text">
            <span class="hsp-entry-title">{{ title(id) }}</span>
            <span class="hsp-entry-count">{{ count(id) }}</span>
          </span>
          <ChevronRight :size="16" class="hsp-entry-go" aria-hidden="true" />
        </button>
        <MarBuildsRow
          v-if="has('builds')"
          class="hsp-builds"
          look="stack"
          data-home-section="builds"
        />
      </nav>
      <section class="hsp-stage" :aria-label="active && title(active)">
        <HomeSectionHeader
          v-if="active"
          :title="title(active)"
          :link-tip="active === 'recents' ? ownWorkflowsName : `All ${title(active).toLowerCase()}`"
          add-label=""
          @open="see"
        />
        <div ref="stage" class="hsp-room" :style>
          <Transition name="hsp-swap" mode="out-in">
            <div v-if="active === 'recents'" key="recents" class="hsp-recents">
              <AltRecentCard
                v-for="r in recent.slice(0, 8)"
                :key="r.id"
                :item="r"
                :cover-kind="coverKind"
              />
            </div>
            <div v-else :key="active" class="hsp-grid">
              <AltTile v-for="x in shown" :key="x.id" :item="x" />
            </div>
          </Transition>
        </div>
      </section>
    </div>
  </div>
</template>

<style>
.hsp {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(16px, 2.6vh, 28px);
}
.hsp-body {
  display: grid;
  min-height: 0;
  flex: 1 1 0;
  grid-template-columns: clamp(248px, 25%, 340px) minmax(0, 1fr);
  column-gap: clamp(20px, 2.4vw, 36px);
}
.hsp-index {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 4px;
}
:root .proto-ui.proto-ui.proto-ui .hsp-entry {
  display: grid;
  width: 100%;
  min-height: 72px;
  grid-template-columns: 64px minmax(0, 1fr) 16px;
  align-items: center;
  gap: 14px;
  padding: 10px 12px 10px 10px;
  border-radius: 14px;
  color: var(--color-muted-foreground);
  text-align: left;
  outline: none;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsp-entry:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 4%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hsp-entry.is-on {
  background: var(--color-card-background);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsp-entry:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
.hsp-peek {
  position: relative;
  display: block;
  width: 64px;
  height: 52px;
}
:root .proto-ui.proto-ui.proto-ui .hsp-peek-one {
  position: absolute;
  top: 6px;
  width: 40px;
  height: 40px;
  border-radius: 9px;
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 4px 10px rgb(0 0 0 / 0.35);
  object-fit: cover;
  transition:
    translate 260ms cubic-bezier(0.22, 1, 0.36, 1),
    rotate 260ms cubic-bezier(0.22, 1, 0.36, 1);
}
.hsp-peek-one:nth-child(1) {
  left: 0;
  z-index: 3;
  rotate: -6deg;
}
.hsp-peek-one:nth-child(2) {
  left: 12px;
  z-index: 2;
}
.hsp-peek-one:nth-child(3) {
  left: 24px;
  z-index: 1;
  rotate: 6deg;
}
.hsp-entry:is(:hover, .is-on) .hsp-peek-one:nth-child(1) {
  translate: -2px -2px;
  rotate: -10deg;
}
.hsp-entry:is(:hover, .is-on) .hsp-peek-one:nth-child(3) {
  translate: 4px 0;
  rotate: 10deg;
}
.hsp-entry-text {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.hsp-entry-title,
.hsp-entry-count {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hsp-entry-title {
  font-size: var(--text-base);
  font-weight: 500;
  line-height: 20px;
}
.hsp-entry-count {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
.hsp-entry-go {
  opacity: 0;
  transition:
    opacity 160ms ease,
    translate 160ms ease;
}
.hsp-entry:is(:hover, .is-on) .hsp-entry-go {
  opacity: 1;
}
.hsp-entry.is-on .hsp-entry-go {
  translate: 2px 0;
}
:root .proto-ui.proto-ui.proto-ui .ha .hsp-index > .hsp-builds.mbr-row {
  margin-top: auto;
  padding: 16px 0 0 4px;
}
:root .proto-ui.proto-ui.proto-ui .hsp-builds.mbr-row :is(.mbr-tile, .mbr-new) {
  height: 52px;
}
:root .proto-ui.proto-ui.proto-ui .hsp-builds.mbr-row .mbr-grid.mbr-grid {
  gap: 6px;
}
.hsp-stage {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  padding-top: 8px;
}
.hsp-room {
  min-height: 0;
  flex: 1 1 0;
  overflow: hidden;
}
.hsp-grid {
  display: grid;
  grid-template-columns: repeat(var(--sp-cols), var(--sp-tile));
  gap: var(--sp-gap);
}
.hsp-recents {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--sp-gap);
}
.hsp-swap-enter-active,
.hsp-swap-leave-active {
  transition:
    opacity 140ms ease,
    translate 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.hsp-swap-enter-from {
  opacity: 0;
  translate: 0 6px;
}
.hsp-swap-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .hsp-peek-one,
  .hsp-swap-enter-active,
  .hsp-swap-leave-active {
    transition: none;
  }
}
</style>
