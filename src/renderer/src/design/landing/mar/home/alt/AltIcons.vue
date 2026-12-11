<script setup lang="ts">
import { computed, ref } from 'vue'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import AltPeek from './AltPeek.vue'
import HomeFitRecents from '../HomeFitRecents.vue'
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

const { greeting, sections, recent, coverKind } = defineProps<AltProps>()
const has = (id: string): boolean => sections.includes(id)
const { templates, apps } = altContent()

const band = ref<HTMLElement>()
const { w, h } = useBox(band)

const grid = computed(() =>
  bestGrid(w.value, h.value, templates.length, { min: 140, max: 420, most: 3 })
)
const shown = computed(() => templates.slice(0, grid.value.n * grid.value.rows))
const gridH = computed(() => grid.value.rows * grid.value.size + (grid.value.rows - 1) * ALT_GAP)
const ICON_CHROME = 40 + 2 * 24 + 24
const style = computed(() => ({
  '--ic-grid-h': px(gridH.value),
  '--ic-icon-max': px(Math.max(48, (gridH.value - ICON_CHROME) / 2)),
  '--ic-tile': px(grid.value.size),
  '--ic-cols': String(grid.value.n),
  '--ic-gap': px(ALT_GAP)
}))
</script>

<template>
  <div class="ic" :style>
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div class="ic-top">
      <section v-if="has('workflows')" class="ic-templates" data-home-section="workflows">
        <HomeSectionHeader
          :title="templatesTitle"
          :link-tip="`All ${templatesTitle.toLowerCase()}`"
          add-label=""
          @open="seeTemplates"
        />
        <div ref="band" class="ic-band">
          <div class="ic-grid">
            <AltTile v-for="x in shown" :key="x.id" :item="x" />
          </div>
        </div>
      </section>
      <section v-if="has('apps')" class="ic-apps" data-home-section="apps">
        <HomeSectionHeader title="Apps" link-tip="All apps" add-label="" @open="seeApps" />
        <div class="ic-springboard">
          <button
            v-for="x in apps"
            :key="x.id"
            type="button"
            class="ic-app"
            :aria-label="`Open ${x.label}: ${x.does}`"
            @click="x.open()"
          >
            <AltPeek :src="x.src" class="ic-squircle" />
            <span class="ic-label">{{ x.label }}</span>
            <span class="ic-does">{{ x.does }}</span>
          </button>
        </div>
      </section>
    </div>
    <div v-if="has('recents') || has('builds')" class="ic-work">
      <section v-if="has('recents')" class="ic-rec" data-home-section="recents">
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
        class="ic-builds alt-even alt-tight"
        look="chips"
        data-home-section="builds"
      />
    </div>
  </div>
</template>

<style>
.ic {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(14px, 2.4vh, 24px);
}
.ic-top {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  gap: clamp(20px, 2.4cqi, 40px);
}
.ic-templates {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
}
.ic-band {
  display: flex;
  min-height: 0;
  flex: 1 1 0;
  flex-direction: column;
}
.ic-grid {
  display: grid;
  grid-template-columns: repeat(var(--ic-cols), var(--ic-tile));
  justify-content: space-between;
  gap: var(--ic-gap);
}
.ic-apps {
  display: flex;
  width: clamp(300px, 30cqi, 520px);
  min-height: 0;
  flex: none;
  flex-direction: column;
}
.ic-springboard {
  --ic-icon: min(calc((100cqi - 32px) / 3 - 18px), var(--ic-icon-max), 120px);
  display: grid;
  height: var(--ic-grid-h);
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-content: space-evenly;
  justify-items: center;
  row-gap: 24px;
  container-type: inline-size;
  padding: 20px 16px;
  border: 1px solid color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  border-radius: 28px;
  background: color-mix(in oklab, var(--color-card-background) 60%, transparent);
  backdrop-filter: blur(var(--blur-glass));
}
:root .proto-ui.proto-ui.proto-ui .ic-app {
  display: grid;
  width: 100%;
  max-width: calc(var(--ic-icon) + 48px);
  justify-items: center;
  gap: 8px;
  padding: 4px 0;
  border-radius: 14px;
  outline: none;
}
:root .proto-ui.proto-ui.proto-ui .ic-squircle {
  width: var(--ic-icon);
  height: var(--ic-icon);
  border-radius: 23%;
  box-shadow:
    inset 0 0 0 1px rgb(255 255 255 / 0.1),
    0 6px 18px -8px rgb(0 0 0 / 0.6);
  transition:
    translate 260ms cubic-bezier(0.22, 1, 0.36, 1),
    scale 260ms cubic-bezier(0.22, 1, 0.36, 1);
}
:root .proto-ui.proto-ui.proto-ui .ic-app:is(:hover, :focus-visible) .ic-squircle {
  translate: 0 -3px;
  scale: 1.05;
}
:root .proto-ui.proto-ui.proto-ui .ic-app:focus-visible .ic-squircle {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-border-focus);
}
.ic-label,
.ic-does {
  max-width: 100%;
  overflow: hidden;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ic-label {
  color: var(--color-base-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 16px;
}
.ic-does {
  height: 0;
  margin-top: -8px;
  color: var(--color-subtle-foreground);
  font-size: 11px;
  line-height: 14px;
  opacity: 0;
  transition: opacity 200ms ease;
}
.ic-app:is(:hover, :focus-visible) .ic-does {
  opacity: 1;
}
.ic-work {
  display: grid;
  flex: none;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 28px;
  padding-top: clamp(14px, 2.4vh, 26px);
}
.ic-rec {
  --hf-mini-w: calc((100% - 10px) / 2);
  min-width: 0;
}
@container ha (min-width: 1500px) {
  .ic-rec {
    --hf-mini-w: calc((100% - 20px) / 3);
  }
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .ic-squircle {
    transition: none;
  }
  :root .proto-ui.proto-ui.proto-ui .ic-app:is(:hover, :focus-visible) .ic-squircle {
    translate: none;
    scale: none;
  }
}
</style>
