<script setup lang="ts">
import { computed } from 'vue'
import AppThemeFrame from '../../parts/apps/AppThemeFrame.vue'
import { flow } from '../../appFlow'
import { shownName } from '../../account'

/**
 * Milestone 12 · the app this chat is making, in the side panel (Alex
 * 11-12, "Yes, merge them"): Mar's app page (AppThemeFrame) for the draft,
 * in the layout picked so far, its inputs appearing as the agent adds
 * them, as her builder's "The app on the right shows it" promises. Was
 * HomeAppBuilder's preview, beside her own chat.
 */
const d = computed(() => flow.draft)
const fields = computed(() =>
  (d.value?.fields ?? []).filter((f) => f.on).slice(0, flow.fieldsShown)
)
</script>

<template>
  <div v-if="d" class="ha-app-frame">
    <AppThemeFrame
      compact
      :name="d.name"
      :blurb="d.blurb"
      :author="`${shownName || 'You'} · Silverside`"
      :thumb-id="d.thumbId"
      :fields
      :cost="6"
      cost-unit="credits"
      payer="You pay for runs while you build"
      :layout="d.layout"
      :theme="d.theme"
    />
  </div>
</template>

<style scoped>
.ha-app-frame {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: auto;
}
/* The app page reaches the panel's bottom (Alex 11-11: no blank band). */
.ha-app-frame > :deep(.mar-app-page) {
  flex: 1 0 auto;
}
</style>
