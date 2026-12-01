<script setup lang="ts">
import { ArrowRight, Check } from 'lucide-vue-next'
import type { CaseRow } from './options'

const { cases } = defineProps<{ cases: CaseRow[] }>()
const emit = defineEmits<{ shown: [row: CaseRow] }>()

async function pick(c: CaseRow): Promise<void> {
  if (c.active()) {
    c.reset()
    return
  }
  const leaves = !c.here()
  await c.show()
  if (leaves) emit('shown', c)
}
</script>

<template>
  <ul class="ins-cases" role="list">
    <li v-for="c in cases" :key="c.key">
      <button
        type="button"
        class="ins-case"
        :aria-pressed="c.active()"
        :data-ins-case="c.key"
        :title="c.description"
        @click="pick(c)"
      >
        <span class="ins-case-text">
          <span class="ins-case-label">
            <span v-if="c.active()" class="ins-dot" aria-hidden="true" />{{ c.label }}
          </span>
          <span class="ins-case-desc">{{ c.description }}</span>
        </span>
        <span v-if="c.active()" class="ins-case-go is-on"><Check :size="12" />On</span>
        <span v-else-if="!c.here()" class="ins-case-go">Show case<ArrowRight :size="12" /></span>
        <span v-else class="ins-case-go">Apply</span>
      </button>
    </li>
  </ul>
</template>
