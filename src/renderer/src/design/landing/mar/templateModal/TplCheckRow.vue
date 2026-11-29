<script setup lang="ts">
import type { Component } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { CHECK_ICONS, type CheckTone } from './checkTone'
import './templateModal.css'

const {
  tone,
  fold = false,
  icon
} = defineProps<{
  tone: CheckTone
  fold?: boolean
  icon?: Component
}>()
</script>

<template>
  <details v-if="fold" class="mar-tpl-check-row is-fold" :data-tone="tone">
    <summary>
      <component :is="icon ?? CHECK_ICONS[tone]" :size="15" class="mar-tpl-check-icon" />
      <span class="mar-tpl-check-text">
        <span class="mar-tpl-check-title"><slot /></span>
        <slot name="sub" />
      </span>
      <slot name="action" />
      <ChevronDown :size="14" class="mar-tpl-fold" />
    </summary>
    <slot name="body" />
  </details>
  <div v-else class="mar-tpl-check-row" :data-tone="tone">
    <component :is="icon ?? CHECK_ICONS[tone]" :size="15" class="mar-tpl-check-icon" />
    <span class="mar-tpl-check-text">
      <span class="mar-tpl-check-title"><slot /></span>
      <slot name="sub" />
    </span>
    <slot name="action" />
  </div>
</template>
