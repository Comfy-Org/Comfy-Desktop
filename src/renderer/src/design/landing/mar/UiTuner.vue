<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Check, Link, Moon, Search, Sun, X } from 'lucide-vue-next'
import Button from '../ui/Button.vue'
import SearchInput from '../ui/SearchInput.vue'
import { look } from '../look'
import { can } from '../milestones'
import { tuner } from './uiTuner'
import { pageName, TWEAKS, viewName } from './tunerContext'
import { copyShareUrl, shareSummary, shareUrl } from './shareLink'
import Seg from './tuner/TunerSeg.vue'
import Row from './tuner/TunerRow.vue'
import GroupHead from './tuner/TunerGroupHead.vue'
import TunerControl from './tuner/TunerControl.vue'
import TunerHelp from './tuner/TunerHelp.vue'
import VersionPicker from './tuner/TunerVersionPicker.vue'
import {
  ENTRIES,
  GROUPS,
  isAvailable,
  isChanged,
  matches,
  placeOf,
  type Place,
  type TunerEntry
} from './tuner/catalog'

const THEME_OPTIONS = [
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun }
] as const

const query = ref('')
const searchOpen = ref(false)
const searchRow = ref<HTMLElement>()
async function openSearch(): Promise<void> {
  searchOpen.value = true
  await nextTick()
  searchRow.value?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
}
function closeSearch(): void {
  query.value = ''
  searchOpen.value = false
}
function onPanelKey(e: KeyboardEvent): void {
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
  const find = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f'
  if (find || (e.key === '/' && !typing)) {
    e.preventDefault()
    void openSearch()
  }
}
const filter = ref<'all' | 'changed'>('all')
const filtering = computed(() => query.value.trim() !== '' || filter.value === 'changed')

const changedCount = computed(() => ENTRIES.filter(isChanged).length)
const anyTweakChanged = computed(() => Object.values(TWEAKS).some((t) => !t.isDefault()))
watch(changedCount, (n) => n === 0 && (filter.value = 'all'))

const visible = (e: TunerEntry): boolean =>
  isAvailable(e) && matches(e, query.value) && (filter.value === 'all' || isChanged(e))

const placed = (place: Place): TunerEntry[] =>
  ENTRIES.filter((e) => isAvailable(e) && placeOf(e) === place)
const screenRows = computed(() => placed('screen'))
const homeAgentRows = computed(() => placed('homeAgent'))
const globalRows = computed(() => placed('global'))
const moreRows = computed(() => placed('more'))
const moreAreas = computed(() =>
  GROUPS.map((g) => ({ ...g, rows: moreRows.value.filter((e) => e.group === g.id) })).filter(
    (g) => g.rows.length
  )
)
const shown = (rows: TunerEntry[]): TunerEntry[] => rows.filter(visible)
const matchCount = computed(
  () =>
    shown(screenRows.value).length +
    shown(homeAgentRows.value).length +
    shown(globalRows.value).length +
    shown(moreRows.value).length
)
const changedIn = (rows: TunerEntry[]): number => rows.filter(isChanged).length
function resetRows(rows: TunerEntry[]): void {
  rows.filter(isChanged).forEach((e) => e.reset?.())
}
function resetAll(): void {
  Object.values(TWEAKS).forEach((t) => t.reset())
}

const MORE_KEY = 'comfy.design.mar.tunerMore'
function loadMore(): boolean {
  try {
    return localStorage.getItem(MORE_KEY) === 'open'
  } catch {
    return false
  }
}
const moreOpen = ref(loadMore())
watch(moreOpen, (open) => {
  try {
    localStorage.setItem(MORE_KEY, open ? 'open' : 'closed')
  } catch {
    return
  }
})
const moreShown = computed(() => filtering.value || moreOpen.value)

const panel = ref<HTMLElement>()
const body = ref<HTMLElement>()
let scrolled = 0
watch(body, (el) => el && requestAnimationFrame(() => (el.scrollTop = scrolled)), {
  flush: 'post'
})
function onScroll(e: Event): void {
  scrolled = (e.target as HTMLElement).scrollTop
}
watch(
  panel,
  async (el) => {
    if (!el) return
    await nextTick()
    if (!searchOpen.value) return
    const input = el.querySelector<HTMLInputElement>('input[type="search"]')
    input?.focus()
    input?.select()
  },
  { flush: 'post' }
)

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copyLink(): Promise<void> {
  if (!(await copyShareUrl())) return
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 1600)
}
const linkUrl = computed(() => shareUrl())
const linkField = ref<HTMLTextAreaElement>()
watch(
  [linkUrl, linkField],
  () => {
    const el = linkField.value
    if (el && document.activeElement !== el) el.scrollTop = el.scrollHeight
  },
  { flush: 'post' }
)
const linkSays = computed(() => {
  const { milestone, step, changes } = shareSummary()
  const short = milestone.split(' · ')[0] ?? ''
  const m = /^\d/.test(short) ? `M${short}` : short
  return {
    line: changes.length
      ? `${m} · ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`
      : `${m} · defaults`,
    all: [milestone, step, ...changes].filter(Boolean).join('\n')
  }
})
</script>

<template>
  <Teleport to="#app">
    <aside
      v-if="tuner.open"
      ref="panel"
      aria-label="UI tuner"
      :class="can.design && 'bottom-4'"
      class="proto-ui pointer-events-auto fixed top-14 right-4 z-[80] max-h-[calc(100vh-4.5rem)] flex w-[336px] max-w-[calc(100vw-2rem)] flex-col rounded-panel border border-border-default bg-card-background shadow-popover [-webkit-app-region:no-drag]"
      @keydown="onPanelKey"
    >
      <header class="flex shrink-0 flex-col gap-2 px-4 pt-3.5 pb-3">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-semibold">
            Prototype
            <kbd
              class="ml-1.5 rounded-[5px] bg-secondary-background px-1.5 py-px font-sans text-xs font-normal text-subtle-foreground"
              >⌘.</kbd
            >
          </h2>
          <div class="flex items-center gap-1">
            <Button
              v-if="can.design"
              variant="ghost"
              size="icon-sm"
              aria-label="Search tweaks"
              title="Search tweaks (/)"
              :aria-expanded="searchOpen"
              :class="searchOpen && 'bg-secondary-background text-base-foreground'"
              data-testid="tuner-search-toggle"
              @click="searchOpen ? closeSearch() : openSearch()"
            >
              <Search :size="14" />
            </Button>
            <Seg
              v-if="can.design"
              v-model="look.theme"
              compact
              label="Theme"
              :options="THEME_OPTIONS"
            />
            <Button variant="ghost" size="icon-sm" aria-label="Close" @click="tuner.open = false">
              <X :size="14" />
            </Button>
          </div>
        </div>
        <VersionPicker />
        <template v-if="can.design">
          <div
            v-if="searchOpen"
            ref="searchRow"
            class="flex items-center gap-1"
            @keydown.esc="closeSearch"
          >
            <SearchInput
              v-model="query"
              placeholder="Search tweaks"
              class="min-w-0 flex-1"
              data-testid="tuner-search"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close search"
              class="shrink-0"
              @click="closeSearch"
            >
              <X :size="14" />
            </Button>
          </div>
          <div
            v-if="changedCount || anyTweakChanged || filter === 'changed'"
            class="flex h-5 items-center gap-1 text-sm"
            data-testid="tuner-changed"
          >
            <span class="mr-auto min-w-0 truncate text-subtle-foreground tabular-nums">
              {{ changedCount ? `${changedCount} changed` : 'Changed elsewhere' }}
            </span>
            <button
              type="button"
              :aria-pressed="filter === 'changed'"
              :hidden="!changedCount && filter !== 'changed'"
              class="shrink-0 rounded-[5px] px-1 whitespace-nowrap text-subtle-foreground outline-none hover:text-base-foreground focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-50"
              @click="filter = filter === 'changed' ? 'all' : 'changed'"
            >
              {{ filter === 'changed' ? 'Show all' : 'Show changed' }}
            </button>
            <button
              type="button"
              :disabled="!anyTweakChanged"
              class="-mr-1 shrink-0 rounded-[5px] px-1 whitespace-nowrap text-subtle-foreground outline-none hover:text-base-foreground focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-50"
              @click="resetAll"
            >
              Reset all
            </button>
          </div>
        </template>
      </header>

      <div
        v-if="can.design"
        ref="body"
        class="mar-tuner-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4"
        @scroll.passive="onScroll"
      >
        <section
          v-if="!filtering || shown(screenRows).length"
          aria-label="This screen"
          class="flex flex-col"
          data-testid="tuner-screen"
        >
          <GroupHead
            title="This screen"
            :note="viewName"
            :foldable="false"
            open
            :changed="changedIn(screenRows)"
            @reset="resetRows(screenRows)"
          />
          <p v-if="!screenRows.length" class="pt-1 text-xs leading-5 text-subtle-foreground">
            Nothing to tweak here
          </p>
          <Row
            v-for="e in ENTRIES"
            :key="e.key"
            :show="screenRows.includes(e) && visible(e)"
            :label="e.label"
            :stack="e.stack"
            :changed="isChanged(e)"
            @reset="e.reset?.()"
          >
            <TunerControl :k="e.key" />
            <template #help><TunerHelp :k="e.key" /></template>
          </Row>
        </section>

        <section
          v-if="filtering ? shown(homeAgentRows).length : homeAgentRows.length"
          aria-label="Homepage Agent"
          class="flex flex-col"
          data-testid="tuner-home-agent"
        >
          <GroupHead
            title="Homepage Agent"
            :foldable="false"
            open
            :changed="changedIn(homeAgentRows)"
            @reset="resetRows(homeAgentRows)"
          />
          <Row
            v-for="e in homeAgentRows"
            :key="e.key"
            :show="visible(e)"
            :label="e.label"
            :stack="e.stack"
            :changed="isChanged(e)"
            @reset="e.reset?.()"
          >
            <TunerControl :k="e.key" />
            <template #help><TunerHelp :k="e.key" /></template>
          </Row>
        </section>

        <section
          v-if="filtering ? shown(globalRows).length : globalRows.length"
          aria-label="Global"
          class="flex flex-col"
          data-testid="tuner-global"
        >
          <GroupHead
            title="Global"
            :foldable="false"
            open
            :changed="changedIn(globalRows)"
            @reset="resetRows(globalRows)"
          />
          <Row
            v-for="e in globalRows"
            :key="e.key"
            :show="visible(e)"
            :label="e.label"
            :stack="e.stack"
            :changed="isChanged(e)"
            @reset="e.reset?.()"
          >
            <TunerControl :k="e.key" />
            <template #help><TunerHelp :k="e.key" /></template>
          </Row>
        </section>

        <section
          v-if="filtering ? shown(moreRows).length : moreRows.length"
          aria-label="More options"
          class="-mx-4 flex flex-col border-t border-border-default px-4 pt-2"
          data-testid="tuner-more"
        >
          <GroupHead
            title="More options"
            note="Legacy & experiments"
            :count="moreRows.length"
            :changed="changedIn(moreRows)"
            :open="moreShown"
            @toggle="moreOpen = !moreOpen"
            @reset="resetRows(moreRows)"
          />
          <template v-if="moreShown">
            <div
              v-for="a in moreAreas"
              v-show="!filtering || shown(a.rows).length"
              :key="a.id"
              class="flex flex-col pt-3"
            >
              <h4 class="text-xs leading-4 font-medium text-subtle-foreground">
                {{ a.title }}
              </h4>
              <Row
                v-for="e in a.rows"
                :key="e.key"
                :show="visible(e)"
                :label="e.label"
                :stack="e.stack"
                :changed="isChanged(e)"
                @reset="e.reset?.()"
              >
                <TunerControl :k="e.key" />
                <template #help><TunerHelp :k="e.key" /></template>
              </Row>
            </div>
          </template>
        </section>

        <p
          v-if="filtering && !matchCount"
          class="py-6 text-center text-xs leading-5 text-subtle-foreground"
        >
          {{
            filter === 'changed' && !query.trim()
              ? 'Everything is at its default'
              : `No tweaks match “${query.trim()}”`
          }}
        </p>
      </div>

      <footer v-if="can.design" class="shrink-0 border-t border-border-default px-4 pt-3 pb-4">
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <p
            class="min-w-0 truncate text-xs leading-5 text-subtle-foreground"
            :title="linkSays.all"
          >
            Link opens {{ pageName }} · {{ linkSays.line }}
          </p>
          <Button
            variant="secondary"
            size="sm"
            class="-my-1 shrink-0"
            aria-label="Copy link"
            @click="copyLink"
          >
            <Check v-if="copied" :size="13" />
            <Link v-else :size="13" />
            {{ copied ? 'Copied' : 'Copy' }}
          </Button>
        </div>
        <div
          class="rounded-[7px] bg-secondary-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-border-focus"
        >
          <textarea
            ref="linkField"
            :value="linkUrl"
            readonly
            rows="1"
            spellcheck="false"
            aria-label="Share link"
            :title="linkUrl"
            data-testid="share-link"
            class="mar-link block max-h-[60px] w-full resize-none overflow-y-auto bg-transparent p-0 font-mono text-xs leading-[15px] break-all text-muted-foreground outline-none [field-sizing:content]"
            @focus="($event.target as HTMLTextAreaElement).select()"
            @click="($event.target as HTMLTextAreaElement).select()"
          />
        </div>
      </footer>
    </aside>
  </Teleport>
</template>

<style scoped>
.mar-tuner-body,
.mar-link {
  scrollbar-width: thin;
}
</style>
