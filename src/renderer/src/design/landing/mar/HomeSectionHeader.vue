<script setup lang="ts">
import { ChevronRight, Plus } from 'lucide-vue-next'
import Tooltip from '../ui/Tooltip.vue'
import SeeAllButton from './SeeAllButton.vue'

const {
  title,
  linkTip,
  addLabel,
  add = 'never',
  addAnchor,
  seeAll = '',
  more = true
} = defineProps<{
  title: string
  linkTip: string
  addLabel: string
  add?: 'always' | 'narrow' | 'never'
  addAnchor?: string
  seeAll?: string
  more?: boolean
}>()
const emit = defineEmits<{ open: []; add: [] }>()
</script>

<template>
  <div class="mar-sec hsh">
    <h2 v-if="seeAll" class="hsh-label">{{ title }}</h2>
    <h2 v-else>
      <Tooltip :content="linkTip">
        <button type="button" class="hsh-link" @click="emit('open')">
          {{ title }}<ChevronRight :size="13" aria-hidden="true" />
        </button>
      </Tooltip>
    </h2>
    <div class="hsh-end">
      <div v-if="add !== 'never'" class="hsh-add" :class="`is-${add}`">
        <Tooltip :content="addLabel">
          <button
            type="button"
            class="hsh-plus"
            :aria-label="addLabel"
            :data-home-tour="addAnchor"
            @click="emit('add')"
          >
            <Plus :size="14" aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
      <span
        v-if="seeAll && more && add !== 'never'"
        class="hsh-sep"
        :class="`is-${add}`"
        aria-hidden="true"
      />
      <SeeAllButton
        v-if="seeAll && more"
        :label="seeAll"
        :aria-label="linkTip"
        @click="emit('open')"
      />
    </div>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .hsh {
  display: flex;
  height: 24px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
:root .proto-ui.proto-ui.proto-ui .hsh-link {
  display: inline-flex;
  height: 32px;
  align-items: center;
  gap: 4px;
  margin: -4px -8px;
  padding: 0 8px;
  border-radius: 8px;
  color: var(--color-muted-foreground);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  outline: none;
  transition: color 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsh-label {
  color: var(--color-muted-foreground);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  letter-spacing: 0.09em;
  text-transform: uppercase;
}
:root .proto-ui.proto-ui.proto-ui .hsh-link:hover {
  background: transparent;
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsh-link > svg {
  transition: translate 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsh-link:hover > svg {
  translate: 2px 0;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .hsh-link:hover > svg {
    translate: none;
  }
}
:root .proto-ui.proto-ui.proto-ui .hsh-link:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.hsh-end {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
.hsh-add {
  flex-shrink: 0;
}
:root .proto-ui.proto-ui.proto-ui .hsh-plus {
  display: inline-flex;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: transparent;
  color: var(--color-subtle-foreground);
  outline: none;
  transition: color 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsh-plus:hover {
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsh-plus:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .hsh-sep {
  width: 1px;
  height: 12px;
  margin: 0 2px 0 4px;
  background: color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
}
.hsh-add.is-narrow,
.hsh-sep.is-narrow {
  display: none;
}
@container mbr-row (max-width: 56rem) {
  .hsh-add.is-narrow,
  .hsh-sep.is-narrow {
    display: block;
  }
}
</style>
