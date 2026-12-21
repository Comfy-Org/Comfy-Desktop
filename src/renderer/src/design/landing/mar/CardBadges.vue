<script setup lang="ts">
import { Crown } from 'lucide-vue-next'
import { cardBadge, sampleBadges } from './cardBadge'

/** Tweak: the badges Desktop puts on a card's picture, 24px or 20px tall. */
const { index } = defineProps<{ index: number }>()
</script>

<template>
  <span class="mar-cb" :data-size="cardBadge.id" data-card-badges>
    <template v-for="b in sampleBadges(index)" :key="b">
      <span
        v-if="b === 'crown'"
        class="mar-cb-chip is-crown"
        role="img"
        aria-label="Uses paid credits"
      >
        <Crown aria-hidden="true" />
      </span>
      <span v-else class="mar-cb-chip">{{ b }}</span>
    </template>
  </span>
</template>

<style scoped>
.mar-cb {
  --h: 24px;
  --pad: 8px;
  --icon: 14px;
  display: flex;
  position: absolute;
  z-index: 1;
  top: 12px;
  left: 12px;
  gap: 6px;
}
.mar-cb[data-size='20'] {
  --h: 20px;
  --pad: 6px;
  --icon: 12px;
}
.mar-cb-chip {
  display: inline-flex;
  height: var(--h);
  align-items: center;
  justify-content: center;
  padding: 0 var(--pad);
  border-radius: 6px;
  background: rgb(0 0 0 / 0.6);
  backdrop-filter: blur(8px);
  color: #fff;
  font-size: var(--text-xs);
  line-height: 1;
  white-space: nowrap;
}
.mar-cb-chip.is-crown {
  width: var(--h);
  padding: 0;
  color: #e9c422;
}
.mar-cb-chip.is-crown svg {
  width: var(--icon);
  height: var(--icon);
  fill: currentColor;
}
</style>
