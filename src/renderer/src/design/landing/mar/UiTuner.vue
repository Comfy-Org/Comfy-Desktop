<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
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
  onScreen,
  type GroupId,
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
const FILTERS = computed(() => [
  { value: 'all' as const, label: 'All' },
  {
    value: 'changed' as const,
    label: changedCount.value ? `Changed · ${changedCount.value}` : 'Changed'
  }
])
const anyTweakChanged = computed(() => Object.values(TWEAKS).some((t) => !t.isDefault()))

const visible = (e: TunerEntry): boolean =>
  isAvailable(e) && matches(e, query.value) && (filter.value === 'all' || isChanged(e))

const screenRows = computed(() => ENTRIES.filter((e) => onScreen(e) && visible(e)))
const groupRows = (id: GroupId): TunerEntry[] =>
  ENTRIES.filter((e) => e.group === id && isAvailable(e) && !onScreen(e))
const shownInGroup = (id: GroupId): TunerEntry[] => groupRows(id).filter(visible)
const matchCount = computed(
  () => screenRows.value.length + GROUPS.reduce((n, g) => n + shownInGroup(g.id).length, 0)
)
const changedIn = (rows: TunerEntry[]): number => rows.filter(isChanged).length
function resetRows(rows: TunerEntry[]): void {
  rows.filter(isChanged).forEach((e) => e.reset?.())
}
function resetAll(): void {
  Object.values(TWEAKS).forEach((t) => t.reset())
}

const OPEN_KEY = 'comfy.design.mar.tunerGroups'
function loadOpen(): Record<string, boolean> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}')
    return saved && typeof saved === 'object' ? (saved as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}
const groupOpen = reactive<Record<string, boolean>>({ screen: true, ...loadOpen() })
watch(
  groupOpen,
  (v) => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(v))
    } catch {
      return
    }
  },
  { deep: true }
)
const isOpen = (id: string): boolean => filtering.value || !!groupOpen[id]
const toggle = (id: string): void => {
  groupOpen[id] = !groupOpen[id]
}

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
          <h2 class="text-ui font-semibold">
            Prototype
            <kbd
              class="ml-1.5 rounded-[5px] bg-secondary-background px-1.5 py-px font-sans text-[11px] font-normal text-subtle-foreground"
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
          <div class="flex items-center justify-between gap-2">
            <div class="flex w-48">
              <Seg v-model="filter" label="Show" :options="FILTERS" />
            </div>
            <Button
              variant="ghost"
              size="sm"
              class="-mr-2"
              :disabled="!anyTweakChanged"
              @click="resetAll"
            >
              Reset all
            </Button>
          </div>
        </template>
      </header>

      <div
        v-if="can.design"
        ref="body"
        class="mar-tuner-body flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4"
        @scroll.passive="onScroll"
      >
        <section
          v-if="!filtering || screenRows.length"
          aria-label="This screen"
          class="mb-4 flex flex-col"
        >
          <GroupHead
            title="This screen"
            :note="viewName"
            :count="screenRows.length"
            :changed="changedIn(screenRows)"
            :open="isOpen('screen')"
            @toggle="toggle('screen')"
            @reset="resetRows(screenRows)"
          />
          <template v-if="isOpen('screen')">
            <Row :show="!screenRows.length">
              <p class="text-ui text-subtle-foreground">Nothing to tweak on this screen</p>
            </Row>
            <Row
              v-for="e in ENTRIES"
              :key="e.key"
              :show="screenRows.includes(e)"
              :label="e.label"
              :stack="e.stack"
              :changed="isChanged(e)"
              @reset="e.reset?.()"
            >
              <TunerControl :k="e.key" />
              <template #help><TunerHelp :k="e.key" /></template>
            </Row>
          </template>
        </section>

        <template v-for="g in GROUPS" :key="g.id">
          <section
            v-if="filtering ? shownInGroup(g.id).length : groupRows(g.id).length"
            :aria-label="g.title"
            class="mb-2 flex flex-col"
          >
            <GroupHead
              :title="g.title"
              :count="groupRows(g.id).length"
              :changed="changedIn(groupRows(g.id))"
              :open="isOpen(g.id)"
              @toggle="toggle(g.id)"
              @reset="resetRows(groupRows(g.id))"
            />
            <div v-if="isOpen(g.id)" class="mb-3 flex flex-col">
              <Row
                v-for="e in groupRows(g.id)"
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
          </section>
        </template>

        <p v-if="filtering && !matchCount" class="py-6 text-center text-ui text-subtle-foreground">
          {{
            filter === 'changed' && !query.trim()
              ? 'Everything is at its default'
              : `No tweaks match “${query.trim()}”`
          }}
        </p>
      </div>

      <footer v-if="can.design" class="shrink-0 border-t border-border-default px-4 pt-3 pb-4">
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <p class="min-w-0 truncate text-ui text-subtle-foreground" :title="linkSays.all">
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
            class="mar-link block max-h-[60px] w-full resize-none overflow-y-auto bg-transparent p-0 font-mono text-[11px] leading-[15px] break-all text-muted-foreground outline-none [field-sizing:content]"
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
