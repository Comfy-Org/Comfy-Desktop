<script setup lang="ts">
import { computed } from 'vue'
import { Folder, LoaderCircle, Plus, TriangleAlert } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import Tooltip from '../../ui/Tooltip.vue'
import { cn } from '../../ui/cn'
import InstanceGlyph from '../InstanceGlyph.vue'
import { envById, envStatus } from './env'
import { allWorkflows } from '../../gallery'
import {
  go,
  hostActions,
  instances,
  proto,
  recentInstances,
  toast,
  type Page
} from '../../useProto'
import { PROJECTS } from '../../mock'
import { can } from '../../milestones'
import { errorOf } from '../../mar/build/buildErrors'
import { stateOf } from '../../mar/build/buildFacts'
import MarGroupTitle from '../../mar/shell/MarGroupTitle.vue'
// Local setup › Home first: the first install runs behind the Home (mar/setup).
import { BUILD_NAME, flow, installingBehind, installPending } from '../../mar/setup/setupFlow'
// A build's row right-clicks to its menu, the same as its Home tile's ⋯.
import { installingMenu, instanceMenu, openMenuAt } from '../../mar/build/buildMenu'
import { openPageMenu } from '../../mar/shell/pageMenu'
import { runs, uninstalled } from '../../mar/build/homeRun'

/**
 * The organising list under Create.
 *  Projects on:  projects, each bound to one environment (shown on the right).
 *  Projects off: environments themselves - each opens a page with
 *                Workflows, Assets, Models & nodes, Versions… in tabs.
 */
interface Row {
  page: Page
  label: string
  /** Environment shown as the row's mark (off) or its runtime (on). */
  envId?: string
  count?: number
  live?: boolean
}

const rows = computed<Row[]>(() =>
  proto.projects
    ? PROJECTS.filter((p) => envById(p.envId)).map((p) => ({
        page: `project:${p.id}` as Page,
        label: p.name,
        envId: p.envId,
        count: allWorkflows.value.filter((w) => w.project === p.name).length
      }))
    : // Most recently used first, the order Home and the build picker use (#2042).
      recentInstances.value
        .filter((i) => !uninstalled.has(i.id))
        .map((i) => ({
          page: `environment:${i.id}` as Page,
          label: stateOf(i).name,
          envId: i.id,
          // The count is the build's workflows, so it waits for the milestone
          // where a build's page lists them (its Workflows tab).
          count: can.value.workflows
            ? allWorkflows.value.filter((w) => w.envId === i.id).length
            : undefined,
          live: envStatus(i).live,
          failed: errorOf(i.id)
        }))
)
const show = computed(
  () => proto.signedIn || instances.value.some((i) => i.kind === 'local') || installPending.value
)
function menu(e: MouseEvent, id?: string): void {
  const inst = id ? envById(id) : undefined
  if (inst) openMenuAt(e, () => instanceMenu(inst))
}
const title = computed(() => (proto.projects ? 'Projects' : 'Builds'))
const overviewPage = computed<Page>(() => (proto.projects ? 'projects' : 'environments'))
const overviewActive = computed(() => proto.page === overviewPage.value)
const itemClass = (page: Page): string =>
  cn(
    'h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal',
    proto.page === page && 'bg-secondary-background-hover text-base-foreground'
  )
</script>

<template>
  <div v-if="show" class="mt-5.5 flex shrink-0 flex-col">
    <div class="flex h-6.5 items-center justify-between pr-1 pl-3">
      <MarGroupTitle
        :title="title"
        :active="overviewActive"
        @click="go(overviewPage)"
        @contextmenu="!proto.projects && openPageMenu($event, title)"
      />
      <Tooltip :content="proto.projects ? 'New project' : 'New build'">
        <Button
          variant="ghost"
          size="icon-xs"
          :aria-label="proto.projects ? 'New project' : 'New build'"
          :disabled="installingBehind"
          @click="
            proto.projects ? toast('New project - pick its build') : hostActions.newInstance()
          "
        >
          <Plus :size="13" />
        </Button>
      </Tooltip>
    </div>
    <!-- Local setup › Home first: the build being installed, in grey, with its
         progress; it opens the Home, where the card is. -->
    <Button
      v-if="installingBehind"
      variant="ghost"
      :class="itemClass('overview')"
      class="text-subtle-foreground"
      @click="go('overview')"
      @contextmenu="openMenuAt($event, installingMenu)"
    >
      <TriangleAlert v-if="flow.step === 'error'" :size="15" />
      <LoaderCircle v-else :size="15" class="mar-side-spin" />
      <span class="sidebar-label text-left">{{ flow.another ? flow.buildName : BUILD_NAME }}</span>
      <span class="text-xs leading-5 text-subtle-foreground tabular-nums">{{
        flow.step === 'error' ? 'Failed' : `${flow.percent}%`
      }}</span>
    </Button>
    <!-- None yet (a first-time user): say what goes here. -->
    <p
      v-if="!rows.length && !installingBehind"
      class="flex h-8 items-center gap-2.5 px-3 text-xs leading-5 text-subtle-foreground"
    >
      <Folder :size="15" />{{ proto.projects ? 'Group work by client' : 'No builds yet' }}
    </p>
    <Button
      v-for="r in rows"
      :key="r.page"
      variant="ghost"
      :aria-current="proto.page === r.page ? 'page' : undefined"
      :class="itemClass(r.page)"
      @click="go(r.page)"
      @contextmenu="!proto.projects && menu($event, r.envId)"
    >
      <Folder v-if="proto.projects" :size="15" />
      <!-- Running or didn't start: a dot on the build's mark; the reason on hover. -->
      <Tooltip
        v-else-if="envById(r.envId!) && 'failed' in r && r.failed"
        :content="`Failed to start · ${r.failed}`"
      >
        <span class="inline-flex" aria-label="Failed to start"
          ><InstanceGlyph :inst="envById(r.envId!)!" size="xs" dot failed
        /></span>
      </Tooltip>
      <InstanceGlyph
        v-else-if="envById(r.envId!)"
        :inst="envById(r.envId!)!"
        size="xs"
        dot
        :live="r.live"
      />
      <span class="sidebar-label text-left">{{ r.label }}</span>
      <!-- Projects: the environment the project runs on -->
      <Tooltip
        v-if="proto.projects && envById(r.envId!)"
        :content="`Runs on ${envById(r.envId!)!.name}`"
      >
        <span class="inline-flex opacity-60"
          ><InstanceGlyph :inst="envById(r.envId!)!" size="xs"
        /></span>
      </Tooltip>
      <!-- Uninstalling on its tile: how far (a start shows its percent on
           the tile only, as in Desktop's sidebar). -->
      <span
        v-else-if="r.envId && runs.get(r.envId) && runs.get(r.envId)!.kind !== 'start'"
        class="text-xs leading-5 text-subtle-foreground tabular-nums"
        >{{ runs.get(r.envId)!.percent }}%</span
      >
      <span v-else-if="r.count" class="text-xs leading-5 text-subtle-foreground tabular-nums">{{
        r.count
      }}</span>
    </Button>
  </div>
</template>

<style scoped>
.mar-side-spin {
  animation: mar-side-spin 1s linear infinite;
}
@keyframes mar-side-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .mar-side-spin {
    animation: none;
  }
}
</style>
