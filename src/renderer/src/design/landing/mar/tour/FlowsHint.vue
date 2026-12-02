<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'

const emit = defineEmits<{ dismiss: [] }>()

const pos = ref<{ right: number; top: number } | null>(null)
const HOME_TOUR = '[data-testid="home-tour-dim"]'
function place(): void {
  if (document.querySelector(HOME_TOUR)) {
    pos.value = null
    return
  }
  const r = document.querySelector('[data-proto-entry]')?.getBoundingClientRect()
  pos.value = r && r.width ? { right: window.innerWidth - r.right - 6, top: r.bottom + 10 } : null
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  place()
  timer = setInterval(place, 500)
  window.addEventListener('resize', place)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  window.removeEventListener('resize', place)
})
</script>

<template>
  <div
    v-if="pos"
    class="tour-hint tour-surface"
    role="note"
    data-tour-hint
    :style="{ right: `${pos.right}px`, top: `${pos.top}px` }"
  >
    <span class="tour-hint-arrow" aria-hidden="true" />
    <p class="tour-hint-text">
      New: <strong>Flows</strong> walks each flow from Figma, step by step, right here.
    </p>
    <button type="button" class="tour-icon-btn" aria-label="Dismiss hint" @click="emit('dismiss')">
      <X :size="13" />
    </button>
  </div>
</template>
