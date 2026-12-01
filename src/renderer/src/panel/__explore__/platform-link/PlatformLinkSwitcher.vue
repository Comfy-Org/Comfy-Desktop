<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { BUILD_PAGE_OPTIONS, buildPageVariant, pickVariant } from './variant'
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed bottom-4 left-1/2 z-[10000] flex -translate-x-1/2 gap-1 rounded-xl bg-popover p-1 shadow-lg"
      data-testid="platform-link-switcher"
    >
      <Button
        v-for="option in BUILD_PAGE_OPTIONS"
        :key="option.id"
        :variant="option.id === buildPageVariant ? 'secondary' : 'muted-textonly'"
        size="md"
        class="px-3 text-[13px]/5 font-normal"
        :aria-pressed="option.id === buildPageVariant"
        @click="pickVariant(option.id)"
        >{{ option.label }}</Button
      >
    </div>
  </Teleport>
</template>
