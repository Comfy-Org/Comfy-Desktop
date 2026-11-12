<script setup lang="ts">
import { computed, type Component } from 'vue'
import {
  AppWindow,
  ArrowRight,
  BookOpen,
  Boxes,
  Cloud,
  Compass,
  GraduationCap,
  Home,
  KeyRound,
  Laptop,
  LayoutDashboard,
  LayoutTemplate,
  Plus,
  Rocket,
  ScrollText,
  Search,
  Server,
  SquareArrowOutUpRight,
  Workflow
} from 'lucide-vue-next'
import { ComfyAssets } from '../../mar/icons/comfyIcons'
import {
  buildsInFoot,
  catalogName,
  ownAssetsName,
  ownBuildsName,
  ownWorkflowsName,
  myLabels,
  yourWorkSidebar
} from '../../mar/shell/sidebarSections'
import { OWN_ASSETS_NAME } from '../../mar/shell/catalogNames'
import { HUB_PAGES, tplNavSeparate } from '../../mar/shell/tplNav'
import Button from '../../ui/Button.vue'
import Tooltip from '../../ui/Tooltip.vue'
import { cn } from '../../ui/cn'
import {
  go,
  hostActions,
  isNewUser,
  proto,
  recentInstances,
  toast,
  type Mode,
  type Page
} from '../../useProto'
import { envStatus } from './env'
import { stateOf } from '../../mar/build/buildFacts'
import { uninstalled } from '../../mar/build/homeRun'
import { can, hidesRecents } from '../../milestones'
import { search } from '../../mar/search/search'
import { openPageMenu } from '../../mar/shell/pageMenu'
import { marNav, marPanelsOn } from '../../mar/shell/marShell'
import { AgentChat } from '../../mar/icons/agentChat'
import { agentEntry, openAgent } from '../../mar/homeAgent/homeAgent'

/**
 * Navigation for one lens. Create: make things. Build: ship them as an API.
 * Environments appear in both, framed by the job (where my work runs vs
 * what I release). Admin is not here - it lives in the workspace menu.
 */
const { mode, label, omit = [] } = defineProps<{ mode: Mode; label?: string; omit?: string[] }>()

interface Item {
  page?: Page
  label: string
  icon: Component
  /** Detail pages that keep this item highlighted. */
  prefix?: string
  href?: string
  /** Group heading shown above the first item of a group. */
  section?: string
}
const librarySection = computed(() => (yourWorkSidebar.value ? 'My work' : 'Library'))
const flatM3 = computed(() => hidesRecents.value && myLabels.value)
const myWorkGroup = computed(() => can.value.library && yourWorkSidebar.value)
const NAV = computed<Record<Mode, Item[]>>(() => ({
  agent: [],
  // Home from Milestone 4, Explore from 3 (4.7), Learn from 6; the builds follow in
  // the sidebar group. Projects (Milestone 8) add the libraries, and the
  // builds move here (the sidebar group lists projects instead).
  create: [
    { page: 'overview', label: 'Home', icon: Home },
    // Explore comes with Milestone 3; at Milestone 2 apps live in Apps.
    ...(tplNavSeparate.value
      ? [
          { page: HUB_PAGES.templates, label: catalogName.value, icon: LayoutTemplate },
          { page: HUB_PAGES.apps, label: 'Apps', icon: AppWindow, prefix: 'app:' }
        ]
      : []),
    ...(can.value.explore && (!can.value.onboarding || can.value.library) && !tplNavSeparate.value
      ? [
          {
            page: 'explore' as Page,
            label: 'Explore',
            icon: Compass,
            ...(proto.signedIn && !can.value.library ? {} : { prefix: 'app:' })
          }
        ]
      : []),
    // Workflows (with Learn) and the apps (Milestone 2 only: from Explore
    // on they live inside it), before Projects brings the Libraries group.
    ...(can.value.workflows && !can.value.projects
      ? [{ page: 'workflows' as Page, label: 'Workflows', icon: Workflow }]
      : []),
    ...(can.value.exploreApps && !can.value.explore && proto.signedIn
      ? [{ page: 'apps' as Page, label: 'Apps', icon: AppWindow, prefix: 'app:' }]
      : []),
    ...(can.value.learn && !can.value.onboarding
      ? [{ page: 'tutorials' as Page, label: 'Learn', icon: GraduationCap }]
      : []),
    // Where an app's results land, before Projects brings the Libraries group.
    ...(can.value.exploreApps && !can.value.projects
      ? [{ page: 'assets' as Page, label: 'Assets', icon: ComfyAssets }]
      : []),
    ...(can.value.projects
      ? [
          ...(can.value.release || hidesRecents.value
            ? []
            : [
                {
                  page: 'workflows' as Page,
                  label: ownWorkflowsName.value,
                  icon: Workflow,
                  ...(can.value.library
                    ? { section: librarySection.value }
                    : can.value.onboarding
                      ? {}
                      : { section: 'Libraries' })
                }
              ]),
          // Apps and Builds need an account: logged out, they are not there.
          ...((proto.signedIn || can.value.release) && !can.value.library
            ? [{ page: 'apps' as Page, label: 'Apps', icon: AppWindow, prefix: 'app:' }]
            : []),
          {
            page: 'assets' as Page,
            label: flatM3.value ? OWN_ASSETS_NAME : ownAssetsName.value,
            icon: ComfyAssets,
            ...(hidesRecents.value && !flatM3.value ? { section: librarySection.value } : {})
          },
          ...((can.value.library && !buildsInFoot.value && !flatM3.value && !myWorkGroup.value) ||
          (!can.value.library &&
            !can.value.onboarding &&
            !(isNewUser.value && proto.fresh) &&
            proto.signedIn)
            ? [
                {
                  page: 'environments' as Page,
                  label: ownBuildsName.value,
                  icon: Server,
                  prefix: 'environment:'
                }
              ]
            : [])
        ]
      : [])
  ],
  // New users: only what helps make a first call.
  build: [
    {
      page: 'build-overview',
      label: isNewUser.value ? 'Get started' : 'Overview',
      icon: LayoutDashboard
    },
    ...(isNewUser.value
      ? []
      : [
          {
            page: 'deployments' as Page,
            label: 'Deployments',
            icon: Rocket,
            prefix: 'deployment:'
          },
          ...(proto.signedIn
            ? [
                {
                  page: 'environments' as Page,
                  label: 'Builds',
                  icon: Server,
                  prefix: 'environment:'
                }
              ]
            : [])
        ]),
    { page: 'router', label: 'Models', icon: Boxes },
    ...(isNewUser.value ? [] : [{ page: 'logs' as Page, label: 'Logs', icon: ScrollText }]),
    { page: 'keys', label: 'API keys', icon: KeyRound },
    { label: 'Docs', icon: BookOpen, href: 'docs' }
  ]
}))

const TOUR_ANCHORS: Partial<Record<Page, string>> = {
  environments: 'all-builds',
  apps: 'apps',
  assets: 'assets'
}
const tourAnchor = (i: Item): string | undefined =>
  mode === 'create' && i.page ? TOUR_ANCHORS[i.page] : undefined

const buildsGroupOn = computed(
  () =>
    mode === 'create' &&
    can.value.onboarding &&
    (!can.value.library || flatM3.value || myWorkGroup.value) &&
    !omit.includes('Builds')
)
const buildRows = computed(() =>
  recentInstances.value
    .filter((i) => !i.deployment && !uninstalled.has(i.id))
    .map((i) => ({
      page: `environment:${i.id}` as Page,
      label: stateOf(i).name,
      icon: i.kind === 'cloud' ? Cloud : Laptop,
      live: envStatus(i).live
    }))
)
const buildsActive = computed(() => proto.activeTab === 'home' && proto.page === 'environments')
const buildRowActive = (page: Page): boolean => proto.activeTab === 'home' && proto.page === page

const railOn = computed(() => marPanelsOn.value && marNav.collapsed)
const RAIL_TOOLTIP_DELAY_MS = 100

// Milestone 12 · Prototype menu › Agent entry: an Agent row in Create.
const agentRow = computed(() =>
  mode !== 'create' || !can.value.homeAgent
    ? null
    : agentEntry.at === 'row'
      ? 'top'
      : agentEntry.at === 'rowLow'
        ? 'low'
        : null
)
// In a workflow (Sidebar navigation) no launcher page is current.
const active = (i: Item): boolean =>
  proto.activeTab === 'home' &&
  Boolean(i.page && (proto.page === i.page || (i.prefix && proto.page.startsWith(i.prefix))))
function open(i: Item): void {
  if (i.href) toast('Opening docs.comfy.org ↗')
  else if (i.page) {
    proto.mode = mode
    go(i.page)
  }
}
</script>

<template>
  <div
    v-if="label"
    class="mt-5 mb-1 px-3 text-xs leading-5 font-medium tracking-wider text-subtle-foreground uppercase"
  >
    <span>{{ label }}</span>
  </div>
  <nav class="flex flex-col gap-px" :aria-label="mode === 'create' ? 'Create' : 'Build'">
    <template v-for="(i, idx) in NAV[mode].filter((n) => !omit.includes(n.label))" :key="i.label">
      <!-- The global search (⌘K) right under the first place (Home), by
           default. Search finds Create things: not in Build, and not before
           Learn (Milestones 2 and 3 ship without it). -->
      <Tooltip
        v-if="idx === 1 && mode !== 'build' && can.search && !can.onboarding"
        content="Search"
        side="right"
        :delay="RAIL_TOOLTIP_DELAY_MS"
        :disabled="!railOn"
      >
        <Button
          variant="ghost"
          class="h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal"
          @click="search.open = true"
        >
          <Search :size="15" />
          <span class="sidebar-label text-left">Search</span>
        </Button>
      </Tooltip>
      <!-- Homepage Agent · Agent entry › Sidebar, below Learn: before Assets. -->
      <Tooltip
        v-if="agentRow === 'low' && i.label === 'Assets'"
        content="Agent"
        side="right"
        :delay="RAIL_TOOLTIP_DELAY_MS"
        :disabled="!railOn"
      >
        <Button
          variant="ghost"
          :aria-current="proto.mode === 'agent' ? 'page' : undefined"
          :class="
            cn(
              'h-8 w-full justify-start gap-2.5 px-3 text-ui font-normal',
              proto.mode === 'agent' && 'bg-secondary-background-hover text-base-foreground'
            )
          "
          @click="openAgent()"
        >
          <AgentChat :size="15" />
          <span class="sidebar-label text-left">Agent</span>
        </Button>
      </Tooltip>
      <div
        v-if="i.section && railOn"
        role="separator"
        aria-orientation="horizontal"
        class="mx-3 mt-2 mb-1.75 h-px shrink-0 bg-[color-mix(in_oklch,var(--color-base-foreground)_8%,transparent)]"
        data-nav-section-line
      />
      <div
        v-else-if="i.section"
        class="mode-nav-section mt-5.5 flex h-6.5 items-center px-3 text-xs leading-5 font-medium tracking-wider text-subtle-foreground uppercase"
      >
        <Tooltip
          v-if="i.section === 'Libraries' || i.section === 'Library'"
          content="Everything that's yours"
          side="right"
          :disabled="railOn"
        >
          <span tabindex="0">{{ i.section }}</span>
        </Tooltip>
        <span v-else>{{ i.section }}</span>
      </div>
      <Tooltip :content="i.label" side="right" :delay="RAIL_TOOLTIP_DELAY_MS" :disabled="!railOn">
        <Button
          variant="ghost"
          :aria-current="active(i) ? 'page' : undefined"
          :data-home-tour="tourAnchor(i)"
          :class="
            cn(
              'h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal',
              active(i) && 'bg-secondary-background-hover text-base-foreground'
            )
          "
          @click="open(i)"
          @contextmenu="i.page && can.builds && openPageMenu($event, i.label)"
        >
          <component :is="i.icon" :size="15" />
          <span class="sidebar-label text-left">{{ i.label }}</span>
          <SquareArrowOutUpRight v-if="i.href" :size="12" class="text-subtle-foreground" />
        </Button>
      </Tooltip>
      <!-- Homepage Agent · Agent entry › Sidebar row (default): under Home. -->
      <Tooltip
        v-if="agentRow === 'top' && idx === 0"
        content="Agent"
        side="right"
        :delay="RAIL_TOOLTIP_DELAY_MS"
        :disabled="!railOn"
      >
        <Button
          variant="ghost"
          :aria-current="proto.mode === 'agent' ? 'page' : undefined"
          :class="
            cn(
              'h-8 w-full justify-start gap-2.5 px-3 text-ui font-normal',
              proto.mode === 'agent' && 'bg-secondary-background-hover text-base-foreground'
            )
          "
          @click="openAgent()"
        >
          <AgentChat :size="15" />
          <span class="sidebar-label text-left">Agent</span>
        </Button>
      </Tooltip>
    </template>
    <template v-if="buildsGroupOn">
      <div
        v-if="(!can.v1 || railOn) && !myWorkGroup"
        role="separator"
        aria-orientation="horizontal"
        class="mx-3 mt-2 mb-1.75 h-px shrink-0 bg-[color-mix(in_oklch,var(--color-base-foreground)_8%,transparent)]"
      />
      <div class="flex flex-col gap-1" data-testid="sidebar-builds-group">
        <div
          v-if="can.v1 && !railOn"
          class="mt-5.5 flex h-6.5 shrink-0 items-center justify-between pr-1 pl-3"
        >
          <button
            type="button"
            class="group/title -ml-1.5 inline-flex h-5.5 items-center gap-1.25 rounded-md px-1.5 text-xs leading-5 font-medium tracking-wider text-subtle-foreground uppercase outline-none hover:text-base-foreground focus-visible:text-base-foreground aria-[current=page]:text-base-foreground"
            :aria-current="buildsActive ? 'page' : undefined"
            data-home-tour="all-builds"
            @click="open({ page: 'environments', label: 'Builds', icon: Server })"
            @contextmenu="openPageMenu($event, 'Builds')"
          >
            Builds
            <ArrowRight
              :size="12"
              :stroke-width="2.25"
              class="-translate-x-0.5 opacity-35 transition-[opacity,translate] duration-200 ease-out group-hover/title:translate-x-0 group-hover/title:opacity-100 group-aria-[current=page]/title:translate-x-0 group-aria-[current=page]/title:opacity-100 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </button>
          <Tooltip content="New build" side="right">
            <Button
              variant="ghost"
              size="icon"
              class="size-6 rounded-md p-0 text-muted-foreground hover:text-base-foreground"
              aria-label="New build"
              data-home-tour="new-build"
              @click="hostActions.newInstance()"
            >
              <Plus :size="14" aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
        <Tooltip
          v-else
          content="Builds"
          side="right"
          :delay="RAIL_TOOLTIP_DELAY_MS"
          :disabled="!railOn"
        >
          <Button
            variant="ghost"
            :aria-current="buildsActive ? 'page' : undefined"
            data-home-tour="all-builds"
            :class="
              cn(
                'h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal',
                buildsActive && 'bg-secondary-background-hover text-base-foreground'
              )
            "
            @click="open({ page: 'environments', label: 'Builds', icon: Server })"
            @contextmenu="openPageMenu($event, 'Builds')"
          >
            <Server :size="15" />
            <span class="sidebar-label text-left">Builds</span>
          </Button>
        </Tooltip>
        <Tooltip
          v-for="b in railOn ? [] : buildRows"
          :key="b.page"
          :content="b.label"
          side="right"
          :delay="RAIL_TOOLTIP_DELAY_MS"
          :disabled="!railOn"
        >
          <Button
            variant="ghost"
            :aria-current="buildRowActive(b.page) ? 'page' : undefined"
            :class="
              cn(
                can.v1
                  ? 'h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal'
                  : 'h-7 w-full justify-start gap-2.5 px-3 text-xs/5 font-normal text-subtle-foreground',
                buildRowActive(b.page) && 'bg-secondary-background-hover text-base-foreground'
              )
            "
            @click="open({ page: b.page, label: b.label, icon: b.icon })"
          >
            <span class="relative flex shrink-0">
              <component :is="b.icon" :size="16" />
              <span
                v-if="b.live"
                class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border-2 border-(--glyph-ring,var(--color-card-background)) bg-status-running"
              />
            </span>
            <span class="sidebar-label truncate text-left">{{ b.label }}</span>
          </Button>
        </Tooltip>
      </div>
    </template>
  </nav>
</template>
