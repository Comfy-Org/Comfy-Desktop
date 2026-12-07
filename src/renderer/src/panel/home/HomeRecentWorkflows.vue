<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight, Cloud, Laptop, LoaderCircle } from '@lucide/vue'
import { useResizeObserver } from '@vueuse/core'
import Button from '@comfyorg/design-system/button/Button'
import Tooltip from '../../components/ui/Tooltip.vue'
import WorkflowCover from './WorkflowCover.vue'
import { useModal } from '../../composables/useModal'
import { useAuthStore } from '../../stores/authStore'
import { formatShortAge } from '../../lib/datetime'
import { SECTION_TITLE_CLASS } from '../../lib/sectionTitle'
import type { RecentWorkflow } from '../../types/ipc'

const { buildIds, workspaceId } = defineProps<{
  buildIds: ReadonlySet<string>
  workspaceId: string
}>()

const { t } = useI18n()
const modal = useModal()
const authStore = useAuthStore()

const all = ref<RecentWorkflow[]>([])
const opening = ref<string | null>(null)
const now = ref(Date.now())

const ROW_LIMIT = 10
const EDGE_SLACK_PX = 2
const ROW_GAP_PX = 14
const ARROW_CLASS =
  'size-8 rounded-lg text-subtle-foreground hover:bg-transparent hover:text-muted-foreground focus-visible:text-muted-foreground disabled:opacity-40'

const shown = computed(() =>
  all.value
    .filter((w) => w.workspaceId === workspaceId && buildIds.has(w.installationId))
    .slice(0, ROW_LIMIT)
)

const row = ref<HTMLElement | null>(null)
const atStart = ref(true)
const atEnd = ref(true)
const overflows = computed(() => !(atStart.value && atEnd.value))

function measure(): void {
  const el = row.value
  if (!el) return
  atStart.value = el.scrollLeft <= EDGE_SLACK_PX
  atEnd.value = el.scrollLeft + el.clientWidth >= el.scrollWidth - EDGE_SLACK_PX
}

function page(direction: -1 | 1): void {
  row.value?.scrollBy({
    left: direction * (row.value.clientWidth + ROW_GAP_PX),
    behavior: 'smooth'
  })
}

useResizeObserver(row, measure)
watch(shown, () => void nextTick(measure))

let latestLoad = 0

async function listInScope(): Promise<RecentWorkflow[]> {
  try {
    const listed: unknown = await window.api.listRecentWorkflows([...buildIds], workspaceId)
    return Array.isArray(listed) ? (listed as RecentWorkflow[]) : []
  } catch {
    return []
  }
}

async function load(): Promise<void> {
  const request = ++latestLoad
  const listed = await listInScope()
  if (request !== latestLoad) return
  all.value = listed
  now.value = Date.now()
}

function ageLabel(workflow: RecentWorkflow): string {
  return formatShortAge(workflow.modifiedAt, t, now.value)
}

async function open(workflow: RecentWorkflow): Promise<void> {
  if (opening.value !== null) return
  opening.value = workflow.id
  const result = await window.api
    .openRecentWorkflow({
      installationId: workflow.installationId,
      path: workflow.path,
      workspaceId: workflow.workspaceId,
      account: workflow.account
    })
    .catch(() => ({ opened: false, error: undefined }))
  opening.value = null
  if (result.opened || 'dismissed' in result) return
  await modal.alert({
    title: t('home.recentWorkflowOpenFailed'),
    message: result.error ?? t('assets.detail.openWorkflowNoReason')
  })
}

function onFocus(): void {
  void load()
}

watch(
  () => [...buildIds].sort().join('\n'),
  () => void load()
)

watch(
  () =>
    JSON.stringify([
      workspaceId,
      authStore.status.signedIn,
      authStore.status.email ?? null,
      authStore.status.workspaceId ?? null
    ]),
  () => {
    all.value = []
    void load()
  }
)

onMounted(() => {
  void load()
  window.addEventListener('focus', onFocus)
})
onBeforeUnmount(() => window.removeEventListener('focus', onFocus))
</script>

<template>
  <section
    v-if="shown.length > 0"
    aria-labelledby="home-recent-workflows"
    data-testid="home-recent-workflows"
  >
    <div class="mb-2.5 flex h-6 items-center justify-between gap-3">
      <h2 id="home-recent-workflows" class="m-0" :class="SECTION_TITLE_CLASS">
        {{ t('home.recentlyUsed') }}
      </h2>
      <div
        v-if="overflows"
        class="-my-1 -mr-1.5 flex shrink-0"
        data-testid="home-recent-workflows-arrows"
      >
        <Tooltip :text="t('home.previousWorkflows')">
          <Button
            type="button"
            variant="muted-textonly"
            size="icon"
            :class="ARROW_CLASS"
            :aria-label="t('home.previousWorkflows')"
            :disabled="atStart"
            data-testid="home-recent-workflows-previous"
            @click="page(-1)"
          >
            <ChevronLeft :size="14" aria-hidden="true" />
          </Button>
        </Tooltip>
        <Tooltip :text="t('home.nextWorkflows')">
          <Button
            type="button"
            variant="muted-textonly"
            size="icon"
            :class="ARROW_CLASS"
            :aria-label="t('home.nextWorkflows')"
            :disabled="atEnd"
            data-testid="home-recent-workflows-next"
            @click="page(1)"
          >
            <ChevronRight :size="14" aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
    </div>
    <ul
      ref="row"
      class="m-0 grid list-none auto-cols-[minmax(168px,calc((100%-70px)/6))] grid-flow-col snap-x snap-mandatory gap-3.5 overflow-x-auto scroll-smooth p-0 [scrollbar-width:none] motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden"
      data-testid="home-recent-workflows-row"
      @scroll.passive="measure"
    >
      <li v-for="workflow in shown" :key="workflow.id" class="min-w-0 snap-start">
        <button
          type="button"
          class="relative flex w-full flex-col overflow-hidden rounded-card bg-card bg-[linear-gradient(180deg,var(--build-card-sheen),transparent_40%)] [box-shadow:var(--build-card-highlight)] p-1 text-left outline-none transition-colors hover:bg-(--build-card-hover) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default"
          :aria-label="
            t('home.openRecentWorkflow', { title: workflow.title, build: workflow.buildName })
          "
          :aria-busy="opening === workflow.id ? 'true' : undefined"
          :disabled="opening !== null"
          data-testid="home-recent-workflow"
          :data-workflow-path="workflow.path"
          @click="open(workflow)"
        >
          <span class="relative block aspect-[16/10] overflow-hidden rounded-control">
            <WorkflowCover :name="workflow.title" />
            <span
              v-if="opening === workflow.id"
              class="absolute inset-0 flex items-center justify-center bg-black/40"
            >
              <LoaderCircle
                :size="18"
                class="animate-spin text-foreground motion-reduce:animate-none"
                aria-hidden="true"
              />
            </span>
          </span>
          <span class="flex min-w-0 flex-col px-2 pt-2.5 pb-2">
            <span
              class="truncate text-[13px]/5 font-medium text-foreground"
              data-testid="home-recent-workflow-title"
              >{{ workflow.title }}</span
            >
            <span
              class="mt-1 flex items-center gap-2 text-[13px]/5 text-subtle-foreground"
              data-testid="home-recent-workflow-meta"
            >
              <span class="flex min-w-0 flex-1 items-center gap-1.5">
                <component
                  :is="workflow.where === 'cloud' ? Cloud : Laptop"
                  :size="13"
                  class="shrink-0"
                  aria-hidden="true"
                />
                <span class="truncate">{{ workflow.buildName }}</span>
              </span>
              <span class="shrink-0 tabular-nums" data-testid="home-recent-workflow-age">{{
                ageLabel(workflow)
              }}</span>
            </span>
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>
