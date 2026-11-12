<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Maximize2, X } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import MarGraph from '../graph/MarGraph.vue'
import HomeAgentWorkflowList from './HomeAgentWorkflowList.vue'
import HomeAgentAppPreview from './HomeAgentAppPreview.vue'
import {
  buildProgress,
  comfyArrow,
  expandHomeAgentGraph,
  graphNodes,
  homeAgent,
  currentWorkflow
} from './homeAgent'
import './reveal.css'

/**
 * Route D · the graph growing in beside the full-screen chat: Mar's own
 * ComfyUI graph (MarGraph), read-only, its nodes appearing as the agent
 * picks them and its links once it has wired them (reveal.css). Expand (or
 * the run) zooms it to fill the window, and the real ComfyUI tab takes its
 * place. Its header band says where it stands, with Open in ComfyUI and a
 * ✕ that closes it (the chat widens; the asset card's ⋯ › Open workflow
 * brings it back, or pulses it when it's already open). Drawn at twice the size and scaled by half: MarGraph never zooms
 * out past 50%, and a half-width pane needs more than that.
 */
const shown = computed(() => buildProgress.value.nodes)
const wired = computed(() => buildProgress.value.wired)
// Manual: the split stays; Open in ComfyUI turns primary once it's wired.
const manual = computed(() => homeAgent.splitExpand === 'manual')
const all = computed(() => graphNodes.value)

// Open workflow while it's already open: a brief pulse says "it's this".
const pulsing = ref(false)
let pulseTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => homeAgent.graphPulse,
  () => {
    pulsing.value = false
    clearTimeout(pulseTimer)
    requestAnimationFrame(() => {
      pulsing.value = true
      pulseTimer = setTimeout(() => (pulsing.value = false), 900)
    })
  }
)
</script>

<template>
  <section
    class="ha-graph"
    :class="[homeAgent.moving === 'zoom' && 'is-zooming', pulsing && 'is-pulsing']"
    aria-label="Workflow"
    :data-ha-nodes="shown"
    :data-ha-wired="wired"
    :data-ha-ran="buildProgress.ran"
  >
    <header class="ha-graph-head">
      <!-- Alex 11-11, in-chat switcher: once there's a workflow, which one
           this is (and the others); while it builds, its progress. -->
      <span
        v-if="(wired && homeAgent.workflows.length) || homeAgent.showApp"
        class="ha-graph-status min-w-0"
      >
        <HomeAgentWorkflowList mode="switch" />
      </span>
      <span v-else class="ha-graph-status">
        {{
          shown
            ? `Adding nodes… ${shown} of ${all}`
            : 'The workflow appears here as the agent builds it'
        }}
      </span>
      <!-- The app: its preview has no ComfyUI to open. -->
      <button
        v-if="!homeAgent.showApp"
        type="button"
        class="ha-graph-expand"
        :class="manual && !wired && 'is-quiet'"
        :disabled="!shown || !!homeAgent.moving"
        @click="expandHomeAgentGraph()"
      >
        <template v-if="manual">Open in ComfyUI<component :is="comfyArrow" :size="13" /></template>
        <template v-else><Maximize2 :size="13" />Expand</template>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close workflow"
        title="Close"
        :disabled="!!homeAgent.moving"
        @click="homeAgent.graphOpen = false"
      >
        <X :size="15" />
      </Button>
    </header>
    <!-- Alex 11-12, "Yes, merge them": the app this chat makes, in place
         of the graph while it's picked. -->
    <div v-if="homeAgent.showApp" class="ha-graph-body" aria-label="App preview">
      <HomeAgentAppPreview />
    </div>
    <div v-else class="ha-graph-body">
      <div class="ha-graph-canvas" aria-hidden="true">
        <MarGraph :key="currentWorkflow.title" :workflow="currentWorkflow.title" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.ha-graph {
  position: absolute;
  /* Up to the top (Alex 11-11): its 40px header centres on the chat's
     56px title row, so the two read as one row. */
  top: 8px;
  right: 16px;
  bottom: 16px;
  left: 54%;
  z-index: 6;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--radius-panel, 16px);
  background: var(--color-content-background);
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  transition:
    top 650ms cubic-bezier(0.65, 0, 0.35, 1),
    right 650ms cubic-bezier(0.65, 0, 0.35, 1),
    bottom 650ms cubic-bezier(0.65, 0, 0.35, 1),
    left 650ms cubic-bezier(0.65, 0, 0.35, 1),
    border-radius 650ms ease,
    box-shadow 300ms ease;
}
/* Open workflow, already open: the outline lifts for a moment. */
.ha-graph.is-pulsing {
  animation: ha-graph-pulse 900ms ease-out;
}
@keyframes ha-graph-pulse {
  30% {
    box-shadow:
      0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 8%, transparent),
      0 0 0 4px color-mix(in oklch, var(--color-border-focus) 55%, transparent);
  }
}
/* Expand: the preview becomes the window, then ComfyUI's tab replaces it. */
.ha-graph.is-zooming {
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  border-radius: 0;
}
.ha-graph-body {
  position: relative;
  flex: 1;
  min-height: 0;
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
/* The header band: where it stands, then Open in ComfyUI and ✕. */
.ha-graph-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 8px 0 16px;
  border-bottom: 1px solid color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-ui);
  transition: opacity 300ms ease;
}
.ha-graph-status {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.is-zooming .ha-graph-head {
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
  .ha-graph.is-pulsing {
    animation: none;
  }
}
</style>
