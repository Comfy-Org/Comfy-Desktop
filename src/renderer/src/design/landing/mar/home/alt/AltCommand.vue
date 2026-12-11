<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AltTile from './AltTile.vue'
import HomeFitRecents from '../HomeFitRecents.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { ownWorkflowsName } from '../../shell/sidebarSections'
import { go } from '../../../useProto'
import {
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

const room = ref<HTMLElement>()
const panel = ref<HTMLElement>()
const { w, h } = useBox(room)
const { h: panelH } = useBox(panel)
const PANEL_MAX = 1000
const PAD = 16
const GAP = 12
const rows = computed(() => Number(has('workflows')) + Number(has('apps')))
const hasWork = computed(() => has('recents') || has('builds'))
const overhead = ref(420)
const fit = computed(() =>
  fitSquares(
    Math.min(w.value, PANEL_MAX) - PAD * 2 - 2,
    h.value - overhead.value,
    Math.max(1, rows.value),
    { min: 72, max: 184, most: has('apps') ? apps.length : Infinity }
  )
)
watch(panelH, () => {
  const ph = panel.value?.offsetHeight ?? 0
  if (!ph) return
  const next = ph - rows.value * fit.value.size
  if (Math.abs(next - overhead.value) > 1) overhead.value = next
})
const style = computed(() => ({
  '--cmd-tile': px(fit.value.size),
  '--cmd-cols': String(fit.value.n),
  '--cmd-w': px(fit.value.n * fit.value.size + (fit.value.n - 1) * GAP + PAD * 2 + 2)
}))
</script>

<template>
  <div class="cmd">
    <div class="cmd-top">
      <h1 class="cmd-hello mar-greeting">{{ greeting }}</h1>
      <div v-if="has('search')" class="cmd-search mar-smart-slot" data-home-section="search">
        <slot name="search" />
      </div>
    </div>
    <div ref="room" class="cmd-room">
      <div ref="panel" class="cmd-panel" :style>
        <section v-if="has('workflows')" class="cmd-group" data-home-section="workflows">
          <HomeSectionHeader
            :title="templatesTitle"
            :link-tip="`All ${templatesTitle.toLowerCase()}`"
            add-label=""
            @open="seeTemplates"
          />
          <div class="cmd-tiles">
            <AltTile v-for="x in templates.slice(0, fit.n)" :key="x.id" :item="x" />
          </div>
        </section>
        <section v-if="has('apps')" class="cmd-group" data-home-section="apps">
          <HomeSectionHeader title="Apps" link-tip="All apps" add-label="" @open="seeApps" />
          <div class="cmd-tiles">
            <AltTile v-for="x in apps.slice(0, fit.n)" :key="x.id" :item="x" />
          </div>
        </section>
        <div v-if="hasWork" class="cmd-work">
          <section v-if="has('recents')" class="cmd-group" data-home-section="recents">
            <HomeSectionHeader
              title="Recently used"
              :link-tip="ownWorkflowsName"
              add-label="New workflow"
              @open="go('workflows')"
            />
            <HomeFitRecents :items="recent" look="stack" :max="3" :cover-kind="coverKind" />
          </section>
          <MarBuildsRow
            v-if="has('builds')"
            class="cmd-builds"
            look="stack"
            data-home-section="builds"
          />
        </div>
        <footer class="cmd-foot" aria-hidden="true">
          <span class="cmd-foot-brand">Home</span>
          <span class="cmd-foot-keys">
            <span>Search</span><kbd>Ctrl</kbd><kbd>/</kbd> <span class="cmd-foot-sep" />
            <span>Open</span><kbd>↵</kbd>
          </span>
        </footer>
      </div>
    </div>
  </div>
</template>

<style>
.cmd {
  display: flex;
  min-height: 0;
  flex-direction: column;
  align-items: center;
}
.cmd-top {
  display: grid;
  width: min(100%, 1000px);
  flex: none;
  justify-items: center;
  gap: clamp(10px, 1.8vh, 18px);
  padding: clamp(16px, 4.2vh, 56px) 0 clamp(14px, 2.4vh, 24px);
}
:root .proto-ui.proto-ui.proto-ui .cmd-hello {
  max-width: 100%;
  margin: 0;
  padding: 0;
  overflow: hidden;
  font-size: clamp(22px, 1vw + 12px, 30px);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.02em;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .cmd .cmd-search.mar-smart-slot {
  width: min(100%, 720px);
  max-width: none;
  margin: 0;
}
.cmd-room {
  display: flex;
  width: 100%;
  min-height: 0;
  flex: 1 1 0;
  justify-content: center;
  overflow: hidden;
  padding-bottom: clamp(12px, 2.4vh, 28px);
}
.cmd-panel {
  display: flex;
  width: min(100%, max(var(--cmd-w), 760px));
  height: max-content;
  flex-direction: column;
  gap: 18px;
  padding: 16px 16px 0;
  border: 1px solid var(--color-border-default);
  border-radius: 20px;
  background: color-mix(in oklab, var(--color-card-background) 55%, transparent);
  box-shadow: var(--shadow-elev);
}
.cmd-group {
  min-width: 0;
}
:root .proto-ui.proto-ui.proto-ui .cmd .hsh {
  height: 24px;
  margin-bottom: 10px;
  padding-left: 4px;
}
.cmd-tiles {
  display: grid;
  justify-content: center;
  grid-template-columns: repeat(var(--cmd-cols), var(--cmd-tile));
  gap: 12px;
}
.cmd-work {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 20px;
}
:root .proto-ui.proto-ui.proto-ui .cmd .hf-rec-list.is-stack .hf-rec-item {
  height: 52px;
}
:root .proto-ui.proto-ui.proto-ui .cmd-builds.mbr-row :is(.mbr-tile, .mbr-new) {
  height: 48px;
}
:root .proto-ui.proto-ui.proto-ui .cmd-builds.mbr-row .mbr-grid.mbr-grid {
  gap: 4px;
}
.cmd-foot {
  display: flex;
  height: 40px;
  align-items: center;
  justify-content: space-between;
  margin: 0 -16px;
  padding: 0 16px;
  border-top: 1px solid var(--color-border-default);
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
.cmd-foot-brand {
  color: var(--color-muted-foreground);
  font-weight: 500;
}
.cmd-foot-keys {
  display: flex;
  align-items: center;
  gap: 6px;
}
.cmd-foot-keys kbd {
  display: inline-grid;
  min-width: 20px;
  height: 20px;
  place-items: center;
  padding: 0 5px;
  border-radius: 5px;
  background: color-mix(in oklch, var(--color-base-foreground) 9%, transparent);
  color: var(--color-muted-foreground);
  font: inherit;
  font-size: 11px;
}
.cmd-foot-sep {
  width: 1px;
  height: 14px;
  margin: 0 6px;
  background: var(--color-border-default);
}
@media (max-height: 780px) {
  :root .proto-ui.proto-ui.proto-ui .cmd-hello,
  .cmd-foot {
    display: none;
  }
  .cmd-panel {
    padding-bottom: 16px;
  }
  :root .proto-ui.proto-ui.proto-ui .cmd .hf-rec-list.is-stack .hf-rec-item {
    height: 44px;
  }
  :root .proto-ui.proto-ui.proto-ui .cmd-builds.mbr-row :is(.mbr-tile, .mbr-new) {
    height: 42px;
  }
  :root .proto-ui.proto-ui.proto-ui .cmd-builds.mbr-row .mbr-device svg {
    width: 32px;
  }
}
</style>
