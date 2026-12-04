<script setup lang="ts">
import { MessageSquare } from 'lucide-vue-next'
import HomeSubStatus from './HomeSubStatus.vue'
import { rollUp, selectSubChat, sortedSubs, subagents, subScenario } from './subagents'

/**
 * M3 · subagents in the agent sidebar: the lead chat with a live roll-up
 * ("1 needs you · 1 working"), its subchats indented under it, needs-you
 * first. A row opens that chat.
 */
</script>

<template>
  <div v-if="subScenario" class="flex flex-col" data-testid="sub-nav">
    <button
      type="button"
      class="hsn-row"
      :class="subagents.shown && subagents.selected === 'lead' && 'is-on'"
      :aria-current="subagents.shown && subagents.selected === 'lead' ? 'page' : undefined"
      @click="selectSubChat('lead')"
    >
      <MessageSquare :size="14" class="mt-0.5 shrink-0" />
      <span class="flex min-w-0 flex-col">
        <span class="truncate">{{ subagents.title }}</span>
        <span v-if="rollUp" class="truncate text-xs leading-4 text-subtle-foreground">{{
          rollUp
        }}</span>
      </span>
    </button>
    <button
      v-for="s in sortedSubs"
      :key="s.id"
      type="button"
      class="hsn-row is-sub"
      :class="subagents.shown && subagents.selected === s.id && 'is-on'"
      :aria-current="subagents.shown && subagents.selected === s.id ? 'page' : undefined"
      :data-sub="s.id"
      @click="selectSubChat(s.id)"
    >
      <HomeSubStatus :status="s.status" :hue="s.hue" />
      <span class="min-w-0 truncate">
        <span class="text-base-foreground">{{ s.name }}</span>
        <span class="text-subtle-foreground"> · {{ s.task }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
:root .proto-ui.proto-ui.proto-ui .hsn-row {
  display: flex;
  min-height: 32px;
  align-items: flex-start;
  gap: 10px;
  padding: 6px 12px;
  border-radius: var(--radius-control, 8px);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .hsn-row.is-sub {
  align-items: center;
  padding-left: 34px;
}
:root .proto-ui.proto-ui.proto-ui .hsn-row:hover,
:root .proto-ui.proto-ui.proto-ui .hsn-row:focus-visible {
  background: var(--color-secondary-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .hsn-row.is-on {
  background: var(--color-secondary-background-hover);
  color: var(--color-base-foreground);
}
</style>
