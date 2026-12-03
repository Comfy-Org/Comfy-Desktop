<script setup lang="ts">
import { computed } from 'vue'
import AppStrip from '../../home/AppStrip.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import WorkflowCard from '../../WorkflowCard.vue'
import ScrollRow from '../../../ui/ScrollRow.vue'
import { can } from '../../../milestones'
import { recentsCover } from '../../cover'
import { seeAllRow, type ResultRow } from '../resultRows'

const { rows, active, query, slideId } = defineProps<{
  rows: ResultRow[]
  active: string
  query: string
  slideId: (id: string) => string
}>()
const emit = defineEmits<{ hover: [id: string] }>()

const RECENT_COLUMNS = 5
const coverKind = computed(() => (can.value.onboarding ? recentsCover.id : undefined))
</script>

<template>
  <section v-for="row in rows" :key="row.id" class="v15-section result-row">
    <template v-if="row.recents">
      <HomeSectionHeader
        :title="row.name"
        link-tip="All workflows"
        add-label="New workflow"
        add="never"
        see-all="See all"
        @open="seeAllRow(row.id, query)"
      />
      <ScrollRow :columns="RECENT_COLUMNS" class="result-recents">
        <div
          v-for="r in row.recents"
          :id="slideId(r.id)"
          :key="r.id"
          class="result-recent"
          :class="active === r.id && 'is-active'"
          @pointerenter="emit('hover', r.id)"
        >
          <WorkflowCard
            :src="r.src"
            :title="r.title"
            :meta="r.meta"
            :right="r.right"
            :cover-kind="coverKind"
            @open="r.open()"
          />
          <kbd v-if="active === r.id" class="result-recent-key" aria-hidden="true">↵</kbd>
        </div>
      </ScrollRow>
    </template>
    <AppStrip
      v-else
      :items="row.items"
      all-label=""
      :title="row.name"
      :heading="row.name"
      corner
      see-all="See all"
      :active
      :slide-id="slideId"
      enter-key
      @heading="seeAllRow(row.id, query)"
      @hover="emit('hover', $event)"
    />
  </section>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .result-row {
  width: 100%;
  animation: v15-fade 200ms ease both;
}
:root .proto-ui.proto-ui.proto-ui .result-recents {
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .result-recent {
  position: relative;
  border-radius: 14px;
}
:root .proto-ui.proto-ui.proto-ui .result-recent.is-active::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 2px color-mix(in oklch, var(--color-base-foreground) 40%, transparent);
  content: '';
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .result-recent-key {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  width: 26px;
  height: 26px;
  place-items: center;
  border-radius: 8px;
  background: rgb(14 14 16 / 0.28);
  backdrop-filter: blur(14px) saturate(1.5);
  color: #fff;
  font: inherit;
  font-size: var(--text-xs);
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .result-row {
    animation: none;
  }
}
</style>
