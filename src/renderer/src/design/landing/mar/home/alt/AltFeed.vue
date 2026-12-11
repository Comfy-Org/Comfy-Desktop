<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import FitThumb from '../FitThumb.vue'
import SeeAllButton from '../../SeeAllButton.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { go } from '../../../useProto'
import type { ArcItem } from '../../userStates/arcItems'
import type { FitRecent } from '../homeLayout'
import {
  altContent,
  bestGrid,
  px,
  seeApps,
  seeTemplates,
  templatesTitle,
  useBox,
  ALT_GAP,
  type AltProps
} from './altFit'

type Filter = 'all' | 'workflows' | 'apps' | 'recents'
type Entry = { key: string; arc?: ArcItem; rec?: FitRecent }

const { greeting, sections, recent, coverKind } = defineProps<AltProps>()
const has = (id: string): boolean => sections.includes(id)
const { templates, apps } = altContent()

const filters = computed(() => {
  const list: { id: Filter; label: string }[] = [{ id: 'all', label: 'All' }]
  if (has('workflows')) list.push({ id: 'workflows', label: templatesTitle.value })
  if (has('apps')) list.push({ id: 'apps', label: 'Apps' })
  if (has('recents') && recent.length) list.push({ id: 'recents', label: 'Recently used' })
  return list
})
const picked = ref<Filter>('all')
const filter = computed<Filter>(() =>
  filters.value.some((f) => f.id === picked.value) ? picked.value : 'all'
)

const PATTERN = ['t', 't', 'a', 't', 'r', 't', 'a', 't', 't', 'r'] as const
const mixed = computed<Entry[]>(() => {
  const t = has('workflows') ? templates.map((arc) => ({ key: arc.id, arc })) : []
  const a = has('apps') ? apps.map((arc) => ({ key: arc.id, arc })) : []
  const r = has('recents') ? recent.map((rec) => ({ key: `r-${rec.id}`, rec })) : []
  const pools = { t, a, r }
  const out: Entry[] = []
  const total = t.length + a.length + r.length
  for (let i = 0; out.length < total; i++) {
    const kind = PATTERN[i % PATTERN.length] ?? 't'
    const next = pools[kind].shift() ?? t.shift() ?? a.shift() ?? r.shift()
    if (next) out.push(next)
  }
  return out
})
const entries = computed<Entry[]>(() => {
  if (filter.value === 'workflows') return templates.map((arc) => ({ key: arc.id, arc }))
  if (filter.value === 'apps') return apps.map((arc) => ({ key: arc.id, arc }))
  if (filter.value === 'recents') return recent.map((rec) => ({ key: `r-${rec.id}`, rec }))
  return mixed.value
})

const field = ref<HTMLElement>()
const { w, h } = useBox(field)
const grid = computed(() =>
  bestGrid(w.value, h.value, entries.value.length, {
    min: 120,
    max: w.value >= 1600 ? 300 : 236,
    most: 5
  })
)
const shown = computed(() => entries.value.slice(0, grid.value.n * grid.value.rows))
const style = computed(() => ({
  '--fd-tile': px(grid.value.size),
  '--fd-cols': String(grid.value.n),
  '--fd-gap': px(ALT_GAP)
}))
const tag = (x: ArcItem): string => (x.kind === 'app' ? 'App' : 'Template')
const seeAll = (): void =>
  filter.value === 'apps'
    ? seeApps()
    : filter.value === 'recents'
      ? go('workflows')
      : seeTemplates()
const seeLabel = computed(() =>
  filter.value === 'apps'
    ? 'All apps'
    : filter.value === 'recents'
      ? 'All workflows'
      : `All ${templatesTitle.value.toLowerCase()}`
)
</script>

<template>
  <div class="fd" :style>
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div class="fd-bar">
      <div class="fd-chips" role="group" aria-label="Show">
        <button
          v-for="f in filters"
          :key="f.id"
          type="button"
          class="fd-chip"
          :class="filter === f.id && 'is-on'"
          :aria-pressed="filter === f.id"
          @click="picked = f.id"
        >
          {{ f.label }}
        </button>
      </div>
      <SeeAllButton :label="seeLabel" @click="seeAll" />
    </div>
    <div ref="field" class="fd-field" data-home-section="workflows">
      <Transition name="fd-swap" mode="out-in">
        <div :key="filter" class="fd-grid">
          <template v-for="e in shown" :key="e.key">
            <AltTile v-if="e.arc" :item="e.arc" :tag="tag(e.arc)" />
            <button
              v-else-if="e.rec"
              type="button"
              class="fd-rec"
              :aria-label="`Open ${e.rec.title}, ${e.rec.when}`"
              @click="e.rec.open()"
            >
              <FitThumb :item="e.rec" :cover-kind="coverKind" class="fd-rec-thumb" />
              <span class="at-tag">Recent · {{ e.rec.when }}</span>
              <span class="at-cta" aria-hidden="true"
                ><ArrowUpRight :size="16" :stroke-width="2.25"
              /></span>
              <span class="fd-rec-name">{{ e.rec.title }}</span>
            </button>
          </template>
        </div>
      </Transition>
    </div>
    <MarBuildsRow
      v-if="has('builds')"
      class="fd-builds alt-even"
      look="chips"
      data-home-section="builds"
    />
  </div>
</template>

<style>
.fd {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(14px, 2.4vh, 24px);
}
.fd-bar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}
.fd-chips {
  display: flex;
  min-width: 0;
  gap: 6px;
  overflow: hidden;
}
:root .proto-ui.proto-ui.proto-ui .fd-chip {
  height: 32px;
  flex: none;
  padding: 0 14px;
  border-radius: 999px;
  background: var(--color-secondary-background);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  white-space: nowrap;
  outline: none;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .fd-chip:hover {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .fd-chip.is-on {
  background: var(--color-base-foreground);
  color: var(--color-content-background);
}
:root .proto-ui.proto-ui.proto-ui .fd-chip:focus-visible {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-border-focus);
}
.fd-field {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
  justify-content: center;
}
.fd-grid {
  display: grid;
  grid-template-columns: repeat(var(--fd-cols), var(--fd-tile));
  justify-content: space-between;
  gap: var(--fd-gap);
}
.fd-swap-enter-active,
.fd-swap-leave-active {
  transition:
    opacity 180ms ease,
    translate 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
.fd-swap-enter-from {
  opacity: 0;
  translate: 0 6px;
}
.fd-swap-leave-to {
  opacity: 0;
}
:root .proto-ui.proto-ui.proto-ui .fd-rec {
  position: relative;
  display: block;
  aspect-ratio: 1;
  overflow: hidden;
  padding: 0;
  border-radius: var(--radius-card);
  background: var(--color-card-background);
  outline: none;
  isolation: isolate;
}
:root .proto-ui.proto-ui.proto-ui .fd-rec-thumb {
  position: absolute;
  inset: 0;
}
.fd-rec::before {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: linear-gradient(to top, rgb(0 0 0 / 0.7), transparent 50%);
  content: '';
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .fd-rec:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
.fd-rec > :is(.at-tag, .at-cta) {
  z-index: 2;
}
.fd-rec:is(:hover, :focus-visible) > .at-cta {
  opacity: 1;
  scale: 1;
}
.fd-rec-name {
  position: absolute;
  right: 14px;
  bottom: 12px;
  left: 14px;
  z-index: 2;
  overflow: hidden;
  color: #fff;
  font-size: var(--text-sm);
  font-weight: 500;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .ha .fd-builds.mbr-row {
  flex: none;
  margin-top: 18px;
}
@media (prefers-reduced-motion: reduce) {
  .fd-swap-enter-active,
  .fd-swap-leave-active {
    transition: none;
  }
}
</style>
