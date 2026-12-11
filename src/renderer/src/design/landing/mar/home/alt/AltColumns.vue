<script setup lang="ts">
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import FitThumb from '../FitThumb.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { ownWorkflowsName } from '../../shell/sidebarSections'
import { go } from '../../../useProto'
import { altContent, seeApps, seeTemplates, templatesTitle, type AltProps } from './altFit'

const { greeting, sections, recent, coverKind } = defineProps<AltProps>()
const has = (id: string): boolean => sections.includes(id)
const { templates, apps } = altContent()
const line = (meta: string, when: string): string => [meta, when].filter(Boolean).join(' · ')
</script>

<template>
  <div class="cl">
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div class="cl-board">
      <section v-if="has('workflows')" class="cl-col is-templates" data-home-section="workflows">
        <HomeSectionHeader
          :title="templatesTitle"
          :link-tip="`All ${templatesTitle.toLowerCase()}`"
          add-label=""
          @open="seeTemplates"
        />
        <div class="cl-scroll" tabindex="-1">
          <div class="cl-grid">
            <AltTile v-for="x in templates" :key="x.id" :item="x" />
          </div>
        </div>
      </section>
      <section v-if="has('apps')" class="cl-col is-apps" data-home-section="apps">
        <HomeSectionHeader title="Apps" link-tip="All apps" add-label="" @open="seeApps" />
        <div class="cl-scroll" tabindex="-1">
          <div class="cl-grid">
            <AltTile v-for="x in apps" :key="x.id" :item="x" />
          </div>
        </div>
      </section>
      <section v-if="has('recents') || has('builds')" class="cl-col is-work">
        <template v-if="has('recents')">
          <HomeSectionHeader
            title="Recently used"
            :link-tip="ownWorkflowsName"
            add-label="New workflow"
            data-home-section="recents"
            @open="go('workflows')"
          />
          <div class="cl-scroll" tabindex="-1">
            <button
              v-for="r in recent"
              :key="r.id"
              type="button"
              class="cl-rec"
              :aria-label="`Open ${r.title}, ${line(r.meta, r.when)}`"
              @click="r.open()"
            >
              <FitThumb :item="r" :cover-kind="coverKind" class="cl-rec-thumb" />
              <span class="cl-rec-text">
                <span class="cl-rec-name">{{ r.title }}</span>
                <span class="cl-rec-meta">{{ line(r.meta, r.when) }}</span>
              </span>
            </button>
          </div>
        </template>
        <MarBuildsRow
          v-if="has('builds')"
          class="cl-builds"
          look="stack"
          data-home-section="builds"
        />
      </section>
    </div>
  </div>
</template>

<style>
.cl {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(14px, 2.4vh, 24px);
}
.cl-board {
  display: grid;
  min-height: 0;
  flex: 1 1 0;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  grid-template-columns: minmax(0, 2.1fr) minmax(0, 1.35fr);
  gap: 12px;
}
.cl-col {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  padding: 14px 12px 12px;
  border: 1px solid color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  border-radius: var(--radius-panel);
  background: color-mix(in oklab, var(--color-card-background) 55%, transparent);
}
.cl-col.is-work {
  min-width: 280px;
}
:root .proto-ui.proto-ui.proto-ui .ha .cl-col > .hsh {
  flex: none;
  padding: 0 4px;
}
.cl-scroll {
  min-height: 0;
  flex: 1 1 0;
  margin: 0 -6px;
  padding: 0 6px 24px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: var(--color-border-default) transparent;
  scrollbar-width: thin;
  mask-image: linear-gradient(to bottom, #000 calc(100% - 40px), transparent);
  outline: none;
}
.cl-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 10px;
}
.cl-col.is-apps .cl-grid {
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
}
:root .proto-ui.proto-ui.proto-ui .cl-rec {
  display: grid;
  width: 100%;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 6px;
  border-radius: 12px;
  text-align: left;
  outline: none;
  transition: background-color 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .cl-rec:hover {
  background: var(--color-card-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .cl-rec:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .cl-rec-thumb {
  width: 64px;
  aspect-ratio: 16 / 10;
  border-radius: 8px;
}
.cl-rec-text {
  display: grid;
  min-width: 0;
}
.cl-rec-name,
.cl-rec-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cl-rec-name {
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 18px;
}
.cl-rec-meta {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
:root .proto-ui.proto-ui.proto-ui .ha .cl-builds.mbr-row {
  flex: none;
  padding: 12px 4px 0;
  border-top: 1px solid var(--color-border-default);
}
@container ha (max-width: 980px) {
  .cl-board {
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  }
  .cl-grid {
    grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  }
}
</style>
