<script setup lang="ts">
import { RotateCcw } from 'lucide-vue-next'

const {
  show = true,
  label,
  stack,
  changed
} = defineProps<{ show?: boolean; label?: string; stack?: boolean; changed?: boolean }>()
defineEmits<{ reset: [] }>()
</script>

<template>
  <Transition name="tw">
    <div v-if="show" class="tw-row">
      <div class="tw-in flex flex-col gap-1.5">
        <div :class="['flex gap-3', stack ? 'flex-col gap-1.5' : 'items-center']">
          <div
            v-if="label"
            :class="['flex min-w-0 items-center gap-1', stack ? 'h-5' : 'w-28 shrink-0']"
          >
            <span
              :class="[
                'min-w-0 text-ui leading-tight',
                stack && 'truncate',
                changed ? 'text-base-foreground' : 'text-subtle-foreground'
              ]"
              >{{ label }}</span
            >
            <button
              v-if="changed"
              type="button"
              :aria-label="`Reset ${label} to default`"
              title="Changed · click to reset"
              class="tw-reset group grid size-5 shrink-0 place-items-center rounded-[5px] text-muted-foreground outline-none hover:bg-secondary-background hover:text-base-foreground focus-visible:ring-2 focus-visible:ring-border-focus"
              @click="$emit('reset')"
            >
              <span
                class="size-1.5 rounded-full bg-muted-foreground group-hover:hidden group-focus-visible:hidden"
              />
              <RotateCcw
                :size="12"
                class="hidden group-hover:block group-focus-visible:block"
                aria-hidden="true"
              />
            </button>
          </div>
          <div class="flex min-w-0 flex-1 flex-col gap-1.5"><slot /></div>
        </div>
        <slot name="help" />
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.tw-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: 1fr;
}
.tw-in {
  min-width: 0;
  min-height: 0;
  padding-top: 10px;
}
.tw-enter-active,
.tw-leave-active {
  transition:
    grid-template-rows 200ms cubic-bezier(0.2, 0, 0, 1),
    opacity 160ms ease;
}
.tw-enter-active > .tw-in,
.tw-leave-active > .tw-in {
  overflow: hidden;
}
.tw-enter-from,
.tw-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .tw-enter-active,
  .tw-leave-active {
    transition: none;
  }
}
</style>
