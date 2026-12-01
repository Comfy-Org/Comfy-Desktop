<script setup lang="ts">
import { computed, ref } from 'vue'
import { FocusScope } from 'reka-ui'
import { Check, Link, RotateCcw, X } from 'lucide-vue-next'
import { TWEAKS } from '../tunerContext'
import { leaveEdge } from '../edge/showEdge'
import { edgeCase } from '../edge/edgeStore'
import { closeCase } from '../templateModal/openCase'
import { changes } from './options'
import { useCopyLink } from './copyLink'
import { moveFocus } from './focus'

const emit = defineEmits<{ close: [] }>()

const list = computed(changes)
const { copied, copy } = useCopyLink()

function resetAll(): void {
  if (edgeCase.id !== 'off') leaveEdge()
  closeCase()
  Object.values(TWEAKS).forEach((t) => t.reset())
}

const el = ref<HTMLElement>()
function focusFirst(e: Event): void {
  e.preventDefault()
  el.value?.querySelector<HTMLElement>('.ins-change-reset, button')?.focus()
}
</script>

<template>
  <FocusScope as-child loop @mount-auto-focus="focusFirst">
    <section
      ref="el"
      role="dialog"
      aria-labelledby="ins-changes-title"
      class="ins-pop ins-surface"
      data-ins-pop="changes"
      @keydown="moveFocus(el, $event)"
    >
      <header class="ins-card-head">
        <div class="min-w-0">
          <h2 id="ins-changes-title" class="ins-card-title">Changes</h2>
          <p class="ins-card-sub">
            {{ list.length ? `${list.length} off their default` : 'Everything is at its default' }}
          </p>
        </div>
        <button type="button" class="ins-icon-btn" aria-label="Close" @click="emit('close')">
          <X :size="14" />
        </button>
      </header>
      <ul v-if="list.length" class="ins-card-body ins-changes" role="list">
        <li v-for="c in list" :key="c.key" class="ins-change" :data-ins-change="c.key">
          <span class="ins-dot" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="ins-change-label">{{ c.label }}</span>
            <span class="ins-change-value">{{ c.value }}</span>
          </span>
          <button
            type="button"
            class="ins-icon-btn ins-change-reset"
            :aria-label="`Reset ${c.label}`"
            title="Reset to default"
            @click="c.reset()"
          >
            <RotateCcw :size="13" />
          </button>
        </li>
      </ul>
      <footer class="ins-card-foot">
        <button
          type="button"
          class="ins-btn is-ghost"
          :disabled="!list.length"
          data-ins-reset-all
          @click="resetAll"
        >
          <RotateCcw :size="13" />Reset all
        </button>
        <button type="button" class="ins-btn" @click="copy">
          <Check v-if="copied" :size="13" /><Link v-else :size="13" />{{
            copied ? 'Copied' : 'Copy link'
          }}
        </button>
      </footer>
    </section>
  </FocusScope>
</template>
