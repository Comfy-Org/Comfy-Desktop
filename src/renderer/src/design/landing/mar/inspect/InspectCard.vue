<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { FocusScope } from 'reka-ui'
import { Check, Link, RotateCcw, X } from 'lucide-vue-next'
import { partById, partLabel } from './registry'
import { can } from '../../milestones'
import { optionsFor, type OptionRow } from './options'
import { placeCard, type Box } from './placement'
import { useCopyLink } from './copyLink'
import { inspect } from './inspectState'
import { moveFocus } from './focus'
import InspectRow from './InspectRow.vue'
import InspectCases from './InspectCases.vue'

const { partId, box } = defineProps<{ partId: string; box: Box }>()
const emit = defineEmits<{ close: []; left: [] }>()

const part = computed(() => partById(partId))
const options = computed(() => (part.value ? optionsFor(part.value) : undefined))
const rows = computed<OptionRow[]>(() => [
  ...(options.value?.design ?? []),
  ...(options.value?.state ?? [])
])
const changedCount = computed(
  () =>
    rows.value.filter((r) => !r.isDefault()).length +
    (options.value?.cases ?? []).filter((c) => c.active()).length
)
function resetPart(): void {
  rows.value.filter((r) => !r.isDefault()).forEach((r) => r.reset())
  options.value?.cases.filter((c) => c.active()).forEach((c) => c.reset())
}

const { copied, copy } = useCopyLink()

const el = ref<HTMLElement>()
const size = ref({ width: 340, height: 420 })
const measured = ref(false)
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    const r = entry?.target.getBoundingClientRect()
    if (!r) return
    size.value = { width: r.width, height: r.height }
    measured.value = true
  })
  if (el.value) observer.observe(el.value)
})
onBeforeUnmount(() => observer?.disconnect())

const view = ref({ width: window.innerWidth, height: window.innerHeight })
const onResize = (): void => {
  view.value = { width: window.innerWidth, height: window.innerHeight }
}
onMounted(() => window.addEventListener('resize', onResize))
onBeforeUnmount(() => window.removeEventListener('resize', onResize))

const BAR_CLEARANCE = 48
const placement = computed(() => placeCard(box, size.value, view.value, 12, 12, BAR_CLEARANCE))
const style = computed(() => ({
  left: `${Math.round(placement.value.left)}px`,
  top: `${Math.round(placement.value.top)}px`,
  opacity: measured.value ? undefined : 0
}))

function focusFirst(e: Event): void {
  e.preventDefault()
  if (inspect.openedBy === 'pointer') {
    el.value?.focus({ preventScroll: true })
    return
  }
  const first =
    el.value?.querySelector<HTMLElement>('[role="radio"][tabindex="0"], .ins-case') ??
    el.value?.querySelector<HTMLElement>('button')
  first?.focus({ preventScroll: true })
}

function onKey(e: KeyboardEvent): void {
  moveFocus(el.value, e)
}

function onShown(): void {
  emit('left')
}

const titleId = `ins-card-title-${partId}`
</script>

<template>
  <FocusScope as-child loop @mount-auto-focus="focusFirst">
    <section
      ref="el"
      role="dialog"
      :aria-labelledby="titleId"
      tabindex="-1"
      class="ins-card ins-surface"
      :data-side="placement.side"
      :data-ins-card="partId"
      :style
      @keydown="onKey"
    >
      <header class="ins-card-head">
        <div class="min-w-0">
          <h2 :id="titleId" class="ins-card-title">
            {{ part ? partLabel(part, can.library) : '' }}
          </h2>
          <p class="ins-card-sub">
            {{ options?.count ?? 0 }} {{ options?.count === 1 ? 'option' : 'options'
            }}<template v-if="changedCount"> · {{ changedCount }} changed</template>
          </p>
        </div>
        <button type="button" class="ins-icon-btn" aria-label="Close" @click="emit('close')">
          <X :size="14" />
        </button>
      </header>
      <div class="ins-card-body">
        <section v-if="options?.design.length" class="ins-section" aria-label="Design">
          <h3 class="ins-section-title">Design</h3>
          <InspectRow v-for="r in options.design" :key="r.key" :row="r" />
        </section>
        <section v-if="options?.state.length" class="ins-section" aria-label="State">
          <h3 class="ins-section-title">State</h3>
          <InspectRow v-for="r in options.state" :key="r.key" :row="r" />
        </section>
        <section v-if="options?.cases.length" class="ins-section" aria-label="Edge cases">
          <h3 class="ins-section-title">Edge cases</h3>
          <InspectCases :cases="options.cases" @shown="onShown" />
        </section>
      </div>
      <footer class="ins-card-foot">
        <button
          type="button"
          class="ins-btn is-ghost"
          :disabled="!changedCount"
          data-ins-reset-part
          @click="resetPart"
        >
          <RotateCcw :size="13" />Reset this part
        </button>
        <button type="button" class="ins-btn" data-ins-copy @click="copy">
          <Check v-if="copied" :size="13" /><Link v-else :size="13" />{{
            copied ? 'Copied' : 'Copy link'
          }}
        </button>
      </footer>
    </section>
  </FocusScope>
</template>
