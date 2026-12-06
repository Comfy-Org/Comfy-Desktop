<script setup lang="ts">
import { Check, Globe, Monitor } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import { BUILD_PAGE_OPTIONS, buildPagesOpen, buildPageVariant, pickVariant } from './variant'
import { SURFACES, onDesktop, pickSurface, surface } from './surface'
</script>

<template>
  <Teleport to="body">
    <div
      class="group/prototype fixed right-3 bottom-3 z-[10000] flex flex-col items-end"
      data-testid="platform-link-switcher"
    >
      <div
        class="invisible pb-2 opacity-0 transition-opacity duration-150 group-focus-within/prototype:visible group-focus-within/prototype:opacity-100 group-hover/prototype:visible group-hover/prototype:opacity-100"
      >
        <div class="flex w-60 flex-col gap-0.5 rounded-xl bg-popover p-1 shadow-lg">
          <p class="m-0 px-2 pt-1.5 pb-1 text-[11px]/4 font-medium text-muted-foreground">
            View as
          </p>
          <Button
            v-for="option in SURFACES"
            :key="option.id"
            variant="textonly"
            size="md"
            class="justify-between px-2 text-[13px]/5 font-normal"
            :aria-pressed="option.id === surface"
            @click="pickSurface(option.id)"
          >
            {{ option.label }}
            <Check v-if="option.id === surface" :size="14" aria-hidden="true" />
          </Button>
          <template v-if="buildPagesOpen > 0">
            <span class="mx-2 my-1 h-px bg-border" aria-hidden="true" />
            <p class="m-0 px-2 pt-1 pb-1 text-[11px]/4 font-medium text-muted-foreground">
              Console link
            </p>
            <Button
              v-for="option in BUILD_PAGE_OPTIONS"
              :key="option.id"
              variant="textonly"
              size="md"
              class="justify-between px-2 text-[13px]/5 font-normal"
              :aria-pressed="option.id === buildPageVariant"
              @click="pickVariant(option.id)"
            >
              {{ option.label }}
              <Check v-if="option.id === buildPageVariant" :size="14" aria-hidden="true" />
            </Button>
          </template>
        </div>
      </div>
      <Button
        variant="muted-textonly"
        size="icon"
        class="size-8 rounded-full bg-popover opacity-40 shadow-sm group-focus-within/prototype:opacity-100 group-hover/prototype:opacity-100"
        aria-label="Prototype options"
      >
        <Monitor v-if="onDesktop" :size="15" aria-hidden="true" />
        <Globe v-else :size="15" aria-hidden="true" />
      </Button>
    </div>
  </Teleport>
</template>
