<script setup lang="ts">
import { computed } from 'vue'
import { Maximize2 } from 'lucide-vue-next'
import MarGraph from '../graph/MarGraph.vue'
import { activeInstance } from '../../useProto'
import { buildProgress, expandHomeAgentGraph, GRAPH_NODES, homeAgent } from './homeAgent'
import './reveal.css'

/**
 * Route D · the graph growing in beside the full-screen chat: Mar's own
 * ComfyUI graph (MarGraph), read-only, its nodes appearing as the agent
 * picks them and its links once it has wired them (reveal.css). Expand (or
 * the run) zooms it to fill the window, and the real ComfyUI tab takes its
 * place. Drawn at twice the size and scaled by half: MarGraph never zooms
 * out past 50%, and a half-width pane needs more than that.
 */
const shown = computed(() => buildProgress.value.nodes)
const wired = computed(() => buildProgress.value.wired)
// Manual: the split stays; Open in ComfyUI turns primary once it's wired.
const manual = computed(() => homeAgent.splitExpand === 'manual')
</script>

<template>
  <div
    class="ha-graph"
    :class="homeAgent.moving === 'zoom' && 'is-zooming'"
    :data-ha-nodes="shown"
    :data-ha-wired="wired"
    :data-ha-ran="buildProgress.ran"
  >
    <div class="ha-graph-canvas" aria-hidden="true">
      <MarGraph />
    </div>
    <div class="ha-graph-bar">
      <span>
        {{
          buildProgress.ran
            ? `${GRAPH_NODES} nodes · ran on ${activeInstance.name}`
            : wired
              ? `${GRAPH_NODES} nodes · ready to run on ${activeInstance.name}`
              : shown
                ? `Adding nodes… ${shown} of ${GRAPH_NODES}`
                : 'The workflow appears here as the agent builds it'
        }}
      </span>
      <button
        type="button"
        class="ha-graph-expand"
        :class="manual && !wired && 'is-quiet'"
        :disabled="!shown || !!homeAgent.moving"
        @click="expandHomeAgentGraph()"
      >
        <template v-if="manual">Open in ComfyUI<Maximize2 :size="13" /></template>
        <template v-else><Maximize2 :size="13" />Expand</template>
      </button>
    </div>
  </div>
</template>

<style scoped>
.ha-graph {
  position: absolute;
  top: 56px;
  right: 16px;
  bottom: 16px;
  left: 54%;
  z-index: 6;
  overflow: hidden;
  border-radius: var(--radius-panel, 16px);
  background: var(--color-content-background);
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  transition:
    top 650ms cubic-bezier(0.65, 0, 0.35, 1),
    right 650ms cubic-bezier(0.65, 0, 0.35, 1),
    bottom 650ms cubic-bezier(0.65, 0, 0.35, 1),
    left 650ms cubic-bezier(0.65, 0, 0.35, 1),
    border-radius 650ms ease;
}
/* Expand: the preview becomes the window, then ComfyUI's tab replaces it. */
.ha-graph.is-zooming {
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  border-radius: 0;
}
.ha-graph-canvas {
  position: absolute;
  top: 0;
  left: 0;
  width: 200%;
  height: 200%;
  transform: scale(0.5);
  transform-origin: 0 0;
  pointer-events: none;
}
.ha-graph-canvas > :deep(.mg) {
  height: 100%;
}
/* Read-only: the canvas alone, none of ComfyUI's chrome. */
.ha-graph :deep(:is(.mg-rail, .mg-runblock, .mg-agent-btn, .ag, .mg-map, .mg-tools, .mg-topbar)) {
  display: none !important;
}
.ha-graph-bar {
  position: absolute;
  right: 12px;
  bottom: 12px;
  left: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 6px 6px 12px;
  border-radius: var(--radius-control);
  background: color-mix(in oklch, var(--color-base-foreground) 6%, var(--color-content-background));
  color: var(--color-muted-foreground);
  font-size: var(--text-ui);
  transition: opacity 300ms ease;
}
.is-zooming .ha-graph-bar {
  opacity: 0;
}
:root .proto-ui.proto-ui.proto-ui .ha-graph-expand {
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: var(--radius-control);
  background: var(--color-inverted-background);
  color: var(--color-inverted-foreground);
  font-size: var(--text-ui);
}
:root .proto-ui.proto-ui.proto-ui .ha-graph-expand.is-quiet {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .ha-graph-expand:disabled {
  opacity: 0.35;
}
@media (prefers-reduced-motion: reduce) {
  .ha-graph {
    transition: none;
  }
}
</style>
