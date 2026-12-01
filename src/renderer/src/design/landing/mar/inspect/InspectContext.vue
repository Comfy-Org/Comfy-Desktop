<script setup lang="ts">
import { computed, ref } from 'vue'
import { FocusScope } from 'reka-ui'
import { ChevronRight, X } from 'lucide-vue-next'
import { look, THEMES } from '../../look'
import { proto } from '../../useProto'
import { MILESTONES, OTHER_VERSIONS, can } from '../../milestones'
import { contextCases, contextRows } from './options'
import { moveFocus } from './focus'
import InspectChoice from './InspectChoice.vue'
import InspectRow from './InspectRow.vue'
import InspectCases from './InspectCases.vue'

const emit = defineEmits<{ close: [] }>()

const MAIN = MILESTONES.filter((m) => m.group !== OTHER_VERSIONS).map((m) => ({
  value: m.value,
  label: m.label
}))
const OTHERS = MILESTONES.filter((m) => m.group === OTHER_VERSIONS).map((m) => ({
  value: m.value,
  label: m.label
}))
const version = computed(() => String(proto.milestone))
const otherVersion = computed(() => OTHERS.some((m) => m.value === version.value))
const othersOpen = ref(otherVersion.value)
const versions = computed(() => [...MAIN, ...(othersOpen.value ? OTHERS : [])])
const setVersion = (v: string): void => {
  proto.milestone = Number(v)
}
const setTheme = (v: string): void => {
  look.theme = v as typeof look.theme
}
const THEME_CHOICES = THEMES.map((t) => ({ value: t.value, label: t.label }))

const rows = computed(contextRows)
const cases = computed(contextCases)
const moreOpen = ref(false)
const casesOpen = ref(false)

const el = ref<HTMLElement>()
function focusFirst(e: Event): void {
  e.preventDefault()
  el.value?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus()
}
</script>

<template>
  <FocusScope as-child loop @mount-auto-focus="focusFirst">
    <section
      ref="el"
      role="dialog"
      aria-labelledby="ins-context-title"
      class="ins-pop ins-surface"
      data-ins-pop="context"
      @keydown="moveFocus(el, $event)"
    >
      <header class="ins-card-head">
        <div class="min-w-0">
          <h2 id="ins-context-title" class="ins-card-title">Context</h2>
          <p class="ins-card-sub">Version, theme, and who is using the app</p>
        </div>
        <button type="button" class="ins-icon-btn" aria-label="Close" @click="emit('close')">
          <X :size="14" />
        </button>
      </header>
      <div class="ins-card-body">
        <section class="ins-section" aria-label="Version">
          <div class="ins-row">
            <div class="ins-row-head"><span class="ins-row-label">Version</span></div>
            <InspectChoice
              :choices="versions"
              label="Version"
              :value="version"
              data-ins-key="version"
              @pick="setVersion"
            />
            <button
              type="button"
              class="ins-disclose"
              :aria-expanded="othersOpen"
              @click="othersOpen = !othersOpen"
            >
              <ChevronRight :size="13" :class="othersOpen && 'rotate-90'" />Other versions
            </button>
          </div>
          <div v-if="can.design" class="ins-row">
            <div class="ins-row-head"><span class="ins-row-label">Theme</span></div>
            <InspectChoice
              :choices="THEME_CHOICES"
              label="Theme"
              :value="look.theme"
              data-ins-key="theme"
              @pick="setTheme"
            />
          </div>
          <InspectRow v-for="r in rows.main" :key="r.key" :row="r" />
        </section>
        <section v-if="cases.length" class="ins-section" aria-label="Edge cases">
          <button
            type="button"
            class="ins-disclose is-section"
            :aria-expanded="casesOpen"
            @click="casesOpen = !casesOpen"
          >
            <ChevronRight :size="13" :class="casesOpen && 'rotate-90'" />Edge cases ·
            {{ cases.length }}
          </button>
          <InspectCases v-if="casesOpen" :cases="cases" @shown="emit('close')" />
        </section>
        <section v-if="rows.more.length" class="ins-section" aria-label="More">
          <button
            type="button"
            class="ins-disclose is-section"
            :aria-expanded="moreOpen"
            @click="moreOpen = !moreOpen"
          >
            <ChevronRight :size="13" :class="moreOpen && 'rotate-90'" />More ·
            {{ rows.more.length }}
          </button>
          <template v-if="moreOpen">
            <InspectRow v-for="r in rows.more" :key="r.key" :row="r" />
          </template>
        </section>
      </div>
    </section>
  </FocusScope>
</template>
