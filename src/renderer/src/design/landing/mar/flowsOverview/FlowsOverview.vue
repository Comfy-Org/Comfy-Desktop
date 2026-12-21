<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { ArrowUpRight, Maximize2, X } from 'lucide-vue-next'
import FlowsLightbox from './FlowsLightbox.vue'
import { OVERVIEW_GROUPS, flowFigmaUrl, flowLabel, flowsIn, type OverviewFlow } from './flows'
import { closeOverview, overview, showFlow } from './overviewState'
import { trapTab } from './trap'
import './overview.css'

const FILE_NODE = '121:2'

const root = ref<HTMLElement>()

onMounted(() =>
  nextTick(() => root.value?.querySelector<HTMLElement>('[data-flow-thumb]')?.focus())
)

function onKey(e: KeyboardEvent): void {
  if (overview.shown) return
  trapTab(root.value, e)
  if (e.key !== 'Escape') return
  e.preventDefault()
  e.stopPropagation()
  closeOverview()
}

function backTo(id: string): void {
  void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-flow-thumb="${id}"]`)?.focus())
}

const open = (f: OverviewFlow): void => showFlow(f.id)
</script>

<template>
  <div class="tour-scrim flov-scrim" data-flows-overview-scrim @click.self="closeOverview">
    <section
      ref="root"
      class="flov-panel tour-surface"
      role="dialog"
      aria-modal="true"
      aria-labelledby="flov-title"
      aria-describedby="flov-sub"
      data-flows-overview
      @keydown="onKey"
    >
      <header class="tour-pop-head flov-head">
        <div class="min-w-0">
          <h2 id="flov-title" class="tour-pop-title">Flows</h2>
          <p id="flov-sub" class="tour-pop-sub">Every flow, as in Figma</p>
        </div>
        <a
          class="tour-icon-btn"
          :href="flowFigmaUrl(FILE_NODE)"
          target="_blank"
          rel="noopener"
          aria-label="Open the Figma file"
          title="Figma file"
          data-flows-overview-file
          ><ArrowUpRight :size="14"
        /></a>
        <button
          type="button"
          class="tour-icon-btn"
          aria-label="Close Flows"
          data-flows-overview-close
          @click="closeOverview"
        >
          <X :size="14" />
        </button>
      </header>
      <div class="flov-body">
        <section
          v-for="g in OVERVIEW_GROUPS"
          :key="g.id"
          class="flov-group"
          :aria-labelledby="`flov-group-${g.id}`"
          :data-flows-group="g.id"
        >
          <h3 :id="`flov-group-${g.id}`" class="tour-label">{{ g.title }}</h3>
          <ul class="flov-grid" :class="{ 'is-wide': g.id === 'edge' }" role="list">
            <li
              v-for="f in flowsIn(g.id)"
              :key="f.id"
              class="flov-card"
              :class="{ 'has-areas': !!f.areas }"
              :data-flow="f.id"
            >
              <button
                type="button"
                class="flov-thumb"
                :aria-label="`View ${flowLabel(f)} larger`"
                :data-flow-thumb="f.id"
                @click="open(f)"
              >
                <img :src="f.img" alt="" loading="lazy" decoding="async" draggable="false" />
                <span class="flov-thumb-zoom" aria-hidden="true"><Maximize2 :size="13" /></span>
              </button>
              <div class="flov-text">
                <h4 class="flov-title">
                  <span v-if="f.kicker" class="flov-kicker">{{ f.kicker }}</span
                  >{{ f.title }}
                </h4>
                <p class="flov-purpose" :title="f.purpose">{{ f.purpose }}</p>
                <ul v-if="f.areas" class="flov-areas" role="list" aria-label="Areas">
                  <li v-for="a in f.areas" :key="a.node">
                    <a
                      class="flov-area"
                      :href="flowFigmaUrl(a.node)"
                      target="_blank"
                      rel="noopener"
                      :aria-label="`Open ${a.title} in Figma`"
                      data-flows-area
                      >{{ a.title }}<ArrowUpRight :size="11" aria-hidden="true"
                    /></a>
                  </li>
                </ul>
                <a
                  class="flov-figma"
                  :href="flowFigmaUrl(f.node)"
                  target="_blank"
                  rel="noopener"
                  :aria-label="`Open ${flowLabel(f)} in Figma`"
                  data-flows-figma
                  >Open in Figma<ArrowUpRight :size="12" aria-hidden="true"
                /></a>
              </div>
            </li>
          </ul>
        </section>
      </div>
    </section>
    <FlowsLightbox v-if="overview.shown" @closed="backTo" />
  </div>
</template>
