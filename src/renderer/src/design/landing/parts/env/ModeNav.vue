<script setup lang="ts">
import { computed, type Component } from 'vue'
import {
  AppWindow,
  BookOpen,
  Boxes,
  Compass,
  GraduationCap,
  Home,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  LayoutTemplate,
  Rocket,
  ScrollText,
  Search,
  Server,
  SquareArrowOutUpRight,
  Workflow
} from 'lucide-vue-next'
import { ComfyAssets } from '../../mar/icons/comfyIcons'
import Button from '../../ui/Button.vue'
import Tooltip from '../../ui/Tooltip.vue'
import { cn } from '../../ui/cn'
import { go, isNewUser, proto, toast, type Mode, type Page } from '../../useProto'
import { can } from '../../milestones'
import { search } from '../../mar/search/search'
import { openPageMenu } from '../../mar/shell/pageMenu'
import { RAIL_TOOLTIP_DELAY_MS, railTooltips } from '../../mar/shell/sidebarMotion'
import { marNav, marPanelsOn } from '../../mar/shell/marShell'
import {
  EXPLORE_SIDE_TITLES,
  exploreSide,
  exploreSplit,
  type ExploreSide
} from '../../mar/home/exploreRows'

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
  side?: ExploreSide
}
const NAV = computed<Record<Mode, Item[]>>(() => ({
  agent: [],
  // Home from Milestone 4, Explore from 3 (4.7), Learn from 6; the builds follow in
  // the sidebar group. Projects (Milestone 8) add the libraries, and the
  // builds move here (the sidebar group lists projects instead).
  create: [
    { page: 'overview', label: 'Home', icon: Home },
    // Explore comes with Milestone 3; at Milestone 2 apps live in Apps.
    ...(can.value.explore && exploreSplit.value
      ? [
          {
            page: 'explore' as Page,
            label: EXPLORE_SIDE_TITLES.templates,
            icon: LayoutTemplate,
            side: 'templates' as const
          },
          {
            page: 'explore' as Page,
            label: EXPLORE_SIDE_TITLES.apps,
            icon: LayoutGrid,
            side: 'apps' as const
          }
        ]
      : can.value.explore
        ? [
            {
              page: 'explore' as Page,
              label: 'Explore',
              icon: Compass,
              // An app's page sits under Explore when there is no Apps library.
              ...(proto.signedIn ? {} : { prefix: 'app:' })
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
    ...(can.value.learn
      ? [{ page: 'tutorials' as Page, label: 'Learn', icon: GraduationCap }]
      : []),
    // Where an app's results land, before Projects brings the Libraries group.
    ...(can.value.exploreApps && !can.value.projects
      ? [{ page: 'assets' as Page, label: 'Assets', icon: ComfyAssets }]
      : []),
    ...(can.value.projects
      ? [
          {
            page: 'workflows' as Page,
            label: 'Workflows',
            icon: Workflow,
            section: 'Libraries'
          },
          // Apps and Builds need an account: logged out, they are not there.
          ...(proto.signedIn
            ? [{ page: 'apps' as Page, label: 'Apps', icon: AppWindow, prefix: 'app:' }]
            : []),
          { page: 'assets' as Page, label: 'Assets', icon: ComfyAssets },
          // No builds to list: a new user before any install, or logged out.
          ...((isNewUser.value && proto.fresh) || !proto.signedIn
            ? []
            : [
                {
                  page: 'environments' as Page,
                  label: 'Builds',
                  icon: Server,
                  prefix: 'environment:'
                }
              ])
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

const railOn = computed(() => marPanelsOn.value && marNav.collapsed)

// In a workflow (Sidebar navigation) no launcher page is current.
const active = (i: Item): boolean =>
  proto.activeTab === 'home' &&
  Boolean(i.page && (proto.page === i.page || (i.prefix && proto.page.startsWith(i.prefix)))) &&
  (!i.side || exploreSide.value === i.side)
function open(i: Item): void {
  if (i.href) toast('Opening docs.comfy.org ↗')
  else if (i.page) {
    proto.mode = mode
    if (i.side) exploreSide.value = i.side
    go(i.page)
  }
}
</script>

<template>
  <div
    v-if="label"
    class="mt-5 mb-1 px-3 text-ui font-medium tracking-wider text-subtle-foreground uppercase"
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
        :disabled="!railTooltips"
      >
        <Button
          variant="ghost"
          class="h-8 w-full justify-start gap-2.5 px-3 text-ui font-normal"
          @click="search.open = true"
        >
          <Search :size="15" />
          <span class="sidebar-label text-left">Search</span>
        </Button>
      </Tooltip>
      <div
        v-if="i.section"
        class="mt-5.5 flex h-6.5 items-center px-3 text-ui font-medium tracking-wider text-subtle-foreground uppercase"
      >
        <Tooltip
          v-if="i.section === 'Libraries'"
          content="Everything that's yours"
          side="right"
          :disabled="railOn"
        >
          <span tabindex="0">{{ i.section }}</span>
        </Tooltip>
        <span v-else>{{ i.section }}</span>
      </div>
      <Tooltip
        :content="i.label"
        side="right"
        :delay="RAIL_TOOLTIP_DELAY_MS"
        :disabled="!railTooltips"
      >
        <Button
          variant="ghost"
          :aria-current="active(i) ? 'page' : undefined"
          :data-home-tour="tourAnchor(i)"
          :class="
            cn(
              'h-8 w-full justify-start gap-2.5 px-3 text-ui font-normal',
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
    </template>
  </nav>
</template>
