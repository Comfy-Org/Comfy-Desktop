<script setup lang="ts">
import { computed } from 'vue'
import MarAgent from '../agent/MarAgent.vue'
import AppThemeFrame from '../../parts/apps/AppThemeFrame.vue'
import { flow, layoutLabel } from '../../appFlow'
import { shownName } from '../../account'

/**
 * Milestone 12 · Make an app from Home: Mar's app builder (her agent chat,
 * MarAgent) with the app beside it, as her builder's "The app on the
 * right shows it" promises: her app page (AppThemeFrame) for this draft,
 * in the layout picked so far, its inputs appearing as the agent adds them.
 */
const d = computed(() => flow.draft)
const fields = computed(() =>
  (d.value?.fields ?? []).filter((f) => f.on).slice(0, flow.fieldsShown)
)
</script>

<template>
  <div class="flex h-full min-h-0">
    <div class="ha-ab-chat min-w-0 flex-1"><MarAgent /></div>
    <Transition name="ha-ab">
      <aside v-if="d && flow.split" class="ha-ab-preview" aria-label="App preview">
        <header class="ha-ab-head">
          <span class="truncate">{{ d.name }}</span>
          <span class="text-subtle-foreground">· Preview · {{ layoutLabel(d.layout) }}</span>
        </header>
        <div class="ha-ab-frame">
          <AppThemeFrame
            compact
            :name="d.name"
            :blurb="d.blurb"
            :author="`${shownName || 'You'} · Silverside`"
            :thumb-id="d.thumbId"
            :fields
            :cost="d.cost"
            payer="You pay for runs while you build"
            :layout="d.layout"
            :theme="d.theme"
          />
        </div>
      </aside>
    </Transition>
  </div>
</template>

<style scoped>
.ha-ab-chat {
  height: 100%;
}
.ha-ab-preview {
  display: flex;
  width: 46%;
  min-width: 0;
  flex-direction: column;
  /* Up to the top, as route D's graph (Alex 11-11). */
  margin: 8px 16px 16px 0;
  overflow: hidden;
  border-radius: var(--radius-panel, 16px);
  background: var(--color-content-background);
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
.ha-ab-head {
  display: flex;
  height: 40px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 16px;
  border-bottom: 1px solid color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-base-foreground);
  font-size: var(--text-ui);
}
.ha-ab-frame {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  overflow: auto;
}
/* The app page reaches the panel's bottom (Alex 11-11: no blank band). */
.ha-ab-frame > :deep(.mar-app-page) {
  flex: 1 0 auto;
}
.ha-ab-enter-active {
  transition:
    opacity 350ms ease,
    translate 500ms cubic-bezier(0.65, 0, 0.35, 1);
}
.ha-ab-enter-from {
  opacity: 0;
  translate: 32px 0;
}
@media (prefers-reduced-motion: reduce) {
  .ha-ab-enter-active {
    transition: none;
  }
}
</style>
