<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'

const emit = defineEmits<{ dismiss: [] }>()

const pos = ref<{ right: number; top: number } | null>(null)
const TOUR = '[data-testid="home-tour-dim"]'
function place(): void {
  if (document.querySelector(TOUR)) {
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
    class="ins-hint ins-surface"
    role="note"
    data-ins-hint
    :style="{ right: `${pos.right}px`, top: `${pos.top}px` }"
  >
    <span class="ins-hint-arrow" aria-hidden="true" />
    <p class="ins-hint-text">
      Tap <strong>Inspect</strong>, then any outlined part to see its options.
    </p>
    <button type="button" class="ins-icon-btn" aria-label="Dismiss hint" @click="emit('dismiss')">
      <X :size="13" />
    </button>
  </div>
</template>
