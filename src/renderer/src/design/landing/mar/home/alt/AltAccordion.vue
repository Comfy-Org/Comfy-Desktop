<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import AltPeek from './AltPeek.vue'
import AltRecentCard from './AltRecentCard.vue'
import FitThumb from '../FitThumb.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { ownWorkflowsName } from '../../shell/sidebarSections'
import { go } from '../../../useProto'
import {
  ALT_GAP,
  altContent,
  bestGrid,
  px,
  seeApps,
  seeTemplates,
  templatesTitle,
  useBox,
  type AltProps
} from './altFit'

type Fold = 'workflows' | 'apps' | 'recents'

const { greeting, sections, recent, coverKind } = defineProps<AltProps>()
const has = (id: string): boolean => sections.includes(id)
const { templates, apps } = altContent()

const folds = computed(() => (['workflows', 'apps', 'recents'] as Fold[]).filter(has))
const picked = ref<Fold>()
const open = computed<Fold | undefined>(() =>
  picked.value && folds.value.includes(picked.value) ? picked.value : folds.value[0]
)

const title = (id: Fold): string =>
  id === 'workflows' ? templatesTitle.value : id === 'apps' ? 'Apps' : 'Recently used'
const count = (id: Fold): string =>
  id === 'workflows'
    ? `${templates.length} templates`
    : id === 'apps'
      ? `${apps.length} apps`
      : `${recent.length} workflows`
const see = (id: Fold): void =>
  id === 'workflows' ? seeTemplates() : id === 'apps' ? seeApps() : go('workflows')

const body = ref<HTMLElement>()
const { w, h } = useBox(body)
const items = computed(() => (open.value === 'apps' ? apps : templates))
const grid = computed(() =>
  bestGrid(w.value, h.value, items.value.length, { min: 112, max: 320, most: 3 })
)
const shownTiles = computed(() => items.value.slice(0, grid.value.n * grid.value.rows))

const CARD_TEXT = 56
const cards = computed(() => {
  const cols = Math.max(2, Math.min(6, Math.round(w.value / 280)))
  const cw = (w.value - (cols - 1) * ALT_GAP) / cols
  const ch = (cw * 10) / 16 + CARD_TEXT
  const rows = Math.max(1, Math.floor((h.value + ALT_GAP) / (ch + ALT_GAP)))
  return { cols, list: recent.slice(0, cols * rows) }
})
const style = computed(() => ({
  '--acc-tile': px(grid.value.size),
  '--acc-cols': String(open.value === 'recents' ? cards.value.cols : grid.value.n),
  '--acc-gap': px(ALT_GAP)
}))
</script>

<template>
  <div class="acc">
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div class="acc-stack" :style>
      <section
        v-for="id in folds"
        :key="id"
        class="acc-fold"
        :class="open === id && 'is-open'"
        :data-home-section="id"
      >
        <template v-if="open === id">
          <HomeSectionHeader
            :title="title(id)"
            :link-tip="id === 'recents' ? ownWorkflowsName : `All ${title(id).toLowerCase()}`"
            :add-label="id === 'recents' ? 'New workflow' : ''"
            @open="see(id)"
          />
          <div :id="`acc-${id}`" ref="body" class="acc-body">
            <div v-if="id === 'recents'" class="acc-grid is-cards">
              <AltRecentCard
                v-for="r in cards.list"
                :key="r.id"
                :item="r"
                :cover-kind="coverKind"
              />
            </div>
            <div v-else class="acc-grid">
              <AltTile v-for="x in shownTiles" :key="x.id" :item="x" />
            </div>
          </div>
        </template>
        <button
          v-else
          type="button"
          class="acc-bar"
          :aria-expanded="false"
          :aria-controls="`acc-${id}`"
          @click="picked = id"
        >
          <span class="acc-bar-text">
            <span class="acc-bar-title">{{ title(id) }}</span>
            <span class="acc-bar-count">{{ count(id) }}</span>
          </span>
          <span class="acc-peek">
            <template v-if="id === 'recents'">
              <FitThumb
                v-for="r in recent.slice(0, 12)"
                :key="r.id"
                :item="r"
                :cover-kind="coverKind"
                class="acc-peek-thumb"
              />
            </template>
            <template v-else>
              <AltPeek
                v-for="x in (id === 'apps' ? apps : templates).slice(0, 12)"
                :key="x.id"
                :src="x.src"
                class="acc-peek-thumb"
              />
            </template>
          </span>
          <span class="acc-bar-chev" aria-hidden="true"><ChevronDown :size="16" /></span>
        </button>
      </section>
      <MarBuildsRow
        v-if="has('builds')"
        class="acc-fold acc-builds alt-even"
        look="chips"
        data-home-section="builds"
      />
    </div>
  </div>
</template>

<style>
.acc {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(14px, 2.4vh, 24px);
}
.acc-stack {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
  gap: 10px;
}
.acc-fold {
  display: flex;
  min-width: 0;
  flex: none;
  flex-direction: column;
}
.acc-fold.is-open {
  min-height: 0;
  flex: 1 1 0;
  padding-bottom: 6px;
}
.acc-body {
  min-height: 0;
  flex: 1 1 0;
  animation: acc-in 360ms cubic-bezier(0.22, 1, 0.36, 1);
}
@keyframes acc-in {
  from {
    opacity: 0;
    translate: 0 8px;
  }
}
.acc-grid {
  display: grid;
  grid-template-columns: repeat(var(--acc-cols), var(--acc-tile));
  gap: var(--acc-gap);
}
.acc-grid.is-cards {
  grid-template-columns: repeat(var(--acc-cols), minmax(0, 1fr));
}
:root .proto-ui.proto-ui.proto-ui .acc-bar {
  display: grid;
  width: 100%;
  height: 64px;
  grid-template-columns: minmax(150px, 220px) minmax(0, 1fr) 32px;
  align-items: center;
  gap: 16px;
  padding: 0 12px 0 20px;
  border-radius: var(--radius-panel);
  background: var(--color-card-background);
  text-align: left;
  outline: none;
  transition: background-color 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .acc-bar:hover {
  background: var(--color-card-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .acc-bar:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
.acc-bar-text {
  display: grid;
  min-width: 0;
}
.acc-bar-title,
.acc-bar-count {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.acc-bar-title {
  color: var(--color-base-foreground);
  font-size: var(--text-base);
  font-weight: 500;
  line-height: 20px;
}
.acc-bar-count {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
.acc-peek {
  display: flex;
  height: 44px;
  justify-content: flex-end;
  gap: 6px;
  overflow: hidden;
  mask-image: linear-gradient(to left, #000 calc(100% - 64px), transparent);
}
:root .proto-ui.proto-ui.proto-ui .acc-peek-thumb {
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 8px;
  opacity: 0.86;
  transition:
    opacity 200ms ease,
    translate 260ms cubic-bezier(0.22, 1, 0.36, 1);
}
.acc-bar:hover .acc-peek-thumb {
  opacity: 1;
  translate: -4px 0;
}
.acc-bar-chev {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 9px;
  color: var(--color-muted-foreground);
  transition: background-color 150ms ease;
}
.acc-bar:hover .acc-bar-chev {
  background: var(--color-secondary-background);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .ha .acc-builds.mbr-row {
  padding: 12px 12px 12px 20px;
  border-radius: var(--radius-panel);
  background: var(--color-card-background);
}
:root .proto-ui.proto-ui.proto-ui .ha .acc-builds .hsh {
  margin-bottom: 8px;
}
@media (prefers-reduced-motion: reduce) {
  .acc-body {
    animation: none;
  }
  :root .proto-ui.proto-ui.proto-ui .acc-peek-thumb {
    transition: none;
  }
}
</style>
