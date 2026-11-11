<script setup lang="ts">
import { computed } from 'vue'
import {
  CANVAS_GEOMETRY,
  SOCKETS,
  canvasNodeHeight,
  nodeWidth,
  slotsHeight,
  socketY
} from '../graph/canvasData'
import { agentCanvas, homeAgent } from './homeAgent'

/**
 * Milestone 12 · the workflow card's cover: this chat's graph, drawn small
 * from the same nodes and links its MarGraph opens with (agentCanvas), in
 * MiniGraph's look. The card and the graph beside it (route D) or in
 * ComfyUI's tab are the same workflow.
 */
const g = CANVAS_GEOMETRY.glass
const graph = computed(() => agentCanvas(homeAgent.title))
const boxes = computed(() =>
  (graph.value?.nodes ?? []).map((n) => {
    const w = nodeWidth(n)
    const h = canvasNodeHeight(n, g)
    const bodyY = n.y + g.head + g.gap + (slotsHeight(n, g) ? slotsHeight(n, g) + g.gap : 0)
    return { n, w, h, bodyY }
  })
)
const byId = computed(() => Object.fromEntries(boxes.value.map((b) => [b.n.id, b])))
const links = computed(() =>
  (graph.value?.links ?? []).flatMap((l) => {
    const a = byId.value[l.from]
    const b = byId.value[l.to]
    if (!a || !b) return []
    const x1 = a.n.x + a.w
    const y1 = socketY(a.n, l.out, g)
    const x2 = b.n.x
    const y2 = socketY(b.n, l.in, g)
    const dx = Math.max(40, (x2 - x1) * 0.45)
    const type = a.n.outs[l.out]?.type ?? 'IMAGE'
    return [
      {
        id: l.id,
        d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`,
        color: SOCKETS[type]
      }
    ]
  })
)
const view = computed(() => {
  const all = boxes.value
  if (!all.length) return '0 0 300 150'
  const pad = 40
  const x = Math.min(...all.map((b) => b.n.x)) - pad
  const y = Math.min(...all.map((b) => b.n.y)) - pad
  const r = Math.max(...all.map((b) => b.n.x + b.w)) + pad
  const btm = Math.max(...all.map((b) => b.n.y + b.h)) + pad
  return `${x} ${y} ${r - x} ${btm - y}`
})
</script>

<template>
  <div class="ha-gt" aria-hidden="true">
    <svg :viewBox="view" preserveAspectRatio="xMidYMid meet">
      <path v-for="l in links" :key="l.id" :d="l.d" class="ha-gt-link" :stroke="l.color" />
      <g v-for="b in boxes" :key="b.n.id">
        <rect :x="b.n.x" :y="b.n.y" :width="b.w" :height="b.h" rx="12" class="ha-gt-node" />
        <path
          :d="`M${b.n.x} ${b.n.y + 12}a12 12 0 0 1 12-12h${b.w - 24}a12 12 0 0 1 12 12v${g.head - 12}H${b.n.x}z`"
          class="ha-gt-head"
        />
        <text :x="b.n.x + 14" :y="b.n.y + g.head / 2 + 5" class="ha-gt-title">{{ b.n.title }}</text>
        <image
          v-if="b.n.image"
          :href="b.n.image"
          :x="b.n.x + 10"
          :y="b.bodyY"
          :width="b.w - 20"
          :height="b.n.body"
          preserveAspectRatio="xMidYMid slice"
          clip-path="inset(0 round 8px)"
        />
        <rect
          v-else
          :x="b.n.x + 10"
          :y="b.bodyY"
          :width="b.w - 20"
          :height="b.n.body"
          rx="8"
          class="ha-gt-well"
        />
        <circle
          v-for="(s, i) in b.n.ins"
          :key="`i${i}`"
          :cx="b.n.x"
          :cy="socketY(b.n, i, g)"
          r="5"
          :fill="SOCKETS[s.type]"
        />
        <circle
          v-for="(s, i) in b.n.outs"
          :key="`o${i}`"
          :cx="b.n.x + b.w"
          :cy="socketY(b.n, i, g)"
          r="5"
          :fill="SOCKETS[s.type]"
        />
      </g>
    </svg>
  </div>
</template>

<style scoped>
/* MiniGraph's look (userStates/MiniGraph.vue), at this graph's scale. */
.ha-gt {
  --mg-node: #29292c;
  --mg-head: #38383c;
  --mg-dot: rgb(255 255 255 / 0.14);
  --mg-text: rgb(255 255 255 / 0.72);
  --mg-widget: rgb(255 255 255 / 0.08);
  display: flex;
  width: 100%;
  height: 100%;
  padding: 8px;
  background-image: radial-gradient(circle, var(--mg-dot) 0.8px, transparent 1px);
  background-size: 12px 12px;
}
.ha-gt > svg {
  width: 100%;
  height: 100%;
}
:global(:root[data-ds-theme='light'] .ha-gt) {
  --mg-node: #ffffff;
  --mg-head: #f0f0f2;
  --mg-dot: rgb(0 0 0 / 0.12);
  --mg-text: rgb(0 0 0 / 0.62);
  --mg-widget: rgb(0 0 0 / 0.06);
}
.ha-gt-node {
  fill: var(--mg-node);
  stroke: rgb(0 0 0 / 0.25);
  stroke-width: 1;
}
.ha-gt-head {
  fill: var(--mg-head);
}
.ha-gt-title {
  fill: var(--mg-text);
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
}
.ha-gt-well {
  fill: var(--mg-widget);
}
.ha-gt-link {
  fill: none;
  stroke-width: 4;
  stroke-linecap: round;
}
</style>
