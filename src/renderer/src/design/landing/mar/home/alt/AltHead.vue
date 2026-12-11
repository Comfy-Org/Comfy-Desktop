<script setup lang="ts">
const {
  greeting,
  search = true,
  kicker = ''
} = defineProps<{
  greeting: string
  search?: boolean
  kicker?: string
}>()
</script>

<template>
  <header class="ah">
    <div class="ah-words">
      <p v-if="kicker" class="ah-kicker">{{ kicker }}</p>
      <h1 class="ah-hello mar-greeting">{{ greeting }}</h1>
    </div>
    <div v-if="search" class="ah-search mar-smart-slot" data-home-section="search">
      <slot />
    </div>
  </header>
</template>

<style>
.ah {
  display: flex;
  min-width: 0;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: clamp(14px, 2.4vh, 26px) 0 clamp(12px, 2vh, 22px);
}
.ah-words {
  display: grid;
  min-width: 0;
  gap: 2px;
}
:root .proto-ui.proto-ui.proto-ui .ah-kicker {
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 16px;
  letter-spacing: 0.09em;
  text-transform: uppercase;
}
:root .proto-ui.proto-ui.proto-ui .ah-hello {
  min-width: 0;
  margin: 0;
  padding: 0;
  overflow: hidden;
  font-size: clamp(20px, 0.8vw + 12px, 26px);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.02em;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .ah .ah-search.mar-smart-slot {
  width: min(46%, 540px);
  max-width: none;
  flex-shrink: 0;
  margin: 0;
}
@container ha (max-width: 720px) {
  .ah {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }
  :root .proto-ui.proto-ui.proto-ui .mar-home .ah .ah-search.mar-smart-slot {
    width: 100%;
  }
}
</style>
