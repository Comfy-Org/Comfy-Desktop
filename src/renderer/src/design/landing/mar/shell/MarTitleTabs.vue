<script setup lang="ts">
import {
  ChevronDown,
  CircleCheck,
  Home,
  LoaderCircle,
  Plus,
  TriangleAlert,
  X
} from 'lucide-vue-next'
import { AgentChat } from '../icons/agentChat'
import { Astroid, ComfyAssets } from '../icons/comfyIcons'
import LocationIcon from '../../ui/LocationIcon.vue'
import DownloadRing from '../downloads/DownloadRing.vue'
import type { TitleBarCommand, TitleBarState } from '../../titleBarBridge'

/**
 * Mar's title bar (Prototype menu › Title bar › Tabs): only tabs, like
 * Figma. Home is a fixed icon tab, then where things run (it opens the
 * build switcher, so there is no "Open a build" crumb), a divider, and each
 * open workflow and app with its own close button. The agent on the right. Renders in
 * the app's title bar and the browser preview's stand-in, from the same
 * published state (titleBarBridge.ts). The agent opens on the Home tab, so
 * while it is open the agent button is the one lit, not Home.
 */
const { state } = defineProps<{ state: TitleBarState }>()
const emit = defineEmits<{ command: [cmd: TitleBarCommand] }>()

function openSwitcher(e: MouseEvent): void {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  emit('command', { type: 'switcher', left: r.left, width: r.width, bottom: r.bottom })
}

const base =
  '[-webkit-app-region:no-drag] group flex h-7 min-w-0 shrink cursor-default items-center gap-2 rounded-control text-sm outline-none focus-visible:ring-2 focus-visible:ring-border-focus'
const tab = (active: boolean): string =>
  [
    base,
    active
      ? 'bg-secondary-background-hover text-base-foreground'
      : 'text-muted-foreground hover:bg-secondary-background hover:text-base-foreground'
  ].join(' ')
const ONBOARDING_MILESTONES = [8.3, 8.4, 8.5, 8.6, 8.7, 8.75]
const homeInFront = (): boolean => state.home && !state.agent
const showsHomeButton = (): boolean =>
  !ONBOARDING_MILESTONES.includes(state.milestone) || !homeInFront()

const close = (active: boolean): string =>
  [
    'inline-flex size-5 shrink-0 items-center justify-center rounded-min text-subtle-foreground outline-none hover:bg-secondary-background-hover hover:text-base-foreground focus-visible:opacity-100',
    active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
  ].join(' ')
</script>

<template>
  <nav class="proto-ui flex min-w-0 flex-1 items-center gap-1" aria-label="Tabs">
    <button
      v-if="showsHomeButton()"
      type="button"
      :class="[tab(homeInFront()), 'w-8 shrink-0 justify-center']"
      title="Home (⌘⇧H)"
      aria-label="Home"
      :aria-current="state.home ? 'page' : undefined"
      @click="emit('command', { type: 'home' })"
    >
      <Home :size="15" />
    </button>
    <span
      v-if="state.buildName"
      class="flex min-w-0 shrink items-center gap-1.5 pr-1 pl-0.5 text-sm text-muted-foreground"
      :title="state.buildName.name"
      data-title-build-name
    >
      <span class="text-subtle-foreground" aria-hidden="true">·</span>
      <LocationIcon :kind="state.buildName.kind" :size="14" class="shrink-0" />
      <span class="max-w-48 truncate">{{ state.buildName.name }}</span>
    </span>
    <button
      v-if="state.runsOn"
      type="button"
      :class="[
        base,
        // A resting fill, so the build reads as a control, not floating text.
        state.menuOpen
          ? 'bg-secondary-background-hover text-base-foreground'
          : 'bg-secondary-background text-base-foreground hover:bg-secondary-background-hover',
        'shrink-0 pr-1.5 pl-2'
      ]"
      title="Where your work runs"
      aria-haspopup="menu"
      :aria-expanded="state.menuOpen"
      @click="openSwitcher"
    >
      <LocationIcon :kind="state.runsOn.kind" :size="14" />
      <span class="max-w-40 truncate">{{ state.runsOn.name }}</span>
      <ChevronDown :size="13" />
    </button>
    <!-- Where things run sits by Home; a divider, then what's open. -->
    <span
      v-if="state.runsOn && (state.tabs?.length || state.assets || state.apps?.length)"
      class="mx-1 h-4 w-px shrink-0"
      style="background: color-mix(in oklch, var(--color-base-foreground) 22%, transparent)"
      aria-hidden="true"
    />

    <div
      v-for="t in state.tabs ?? []"
      :key="t.id"
      :class="[tab(t.id === state.tabFront), 'max-w-52 pr-1 pl-2']"
      :title="t.fresh ? undefined : `${t.name} · ${t.build}`"
    >
      <button
        type="button"
        class="flex min-w-0 items-center gap-2 outline-none"
        :aria-current="t.id === state.tabFront ? 'page' : undefined"
        @click="emit('command', { type: 'tab', id: t.id })"
      >
        <Plus v-if="t.fresh" :size="14" class="shrink-0" />
        <template v-else-if="t.progress !== undefined">
          <span class="relative inline-flex shrink-0" data-tab-progress>
            <DownloadRing :progress="t.progress" :size="14" :stroke="1.75" />
            <i
              v-if="t.alert"
              class="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-status-danger"
              data-tab-alert
            />
          </span>
          <span class="shrink-0 text-subtle-foreground tabular-nums"
            >{{ Math.floor(t.progress * 100) }}%</span
          >
        </template>
        <CircleCheck v-else-if="t.ready" :size="14" class="shrink-0 text-status-running" />
        <LoaderCircle
          v-else-if="t.starting"
          :size="14"
          class="shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
          data-tab-starting
        />
        <TriangleAlert
          v-else-if="t.startFailed"
          :size="14"
          class="shrink-0 text-status-danger"
          data-tab-start-failed
        />
        <LocationIcon v-else :kind="t.kind" :size="14" />
        <span class="truncate">{{ t.name }}</span>
      </button>
      <button
        type="button"
        :aria-label="`Close ${t.name}`"
        :class="close(t.id === state.tabFront)"
        @click="emit('command', { type: 'closeTab', id: t.id })"
      >
        <X :size="12" />
      </button>
    </div>

    <div v-if="state.assets" :class="[tab(state.assets.front), 'max-w-52 pr-1 pl-1.5']">
      <button
        type="button"
        class="flex min-w-0 items-center gap-2 outline-none"
        :aria-current="state.assets.front ? 'page' : undefined"
        @click="emit('command', { type: 'assets' })"
      >
        <ComfyAssets class="size-4 shrink-0" />
        <span class="truncate">Assets</span>
      </button>
      <button
        type="button"
        aria-label="Close Assets"
        :class="close(state.assets.front)"
        @click="emit('command', { type: 'closeAssets' })"
      >
        <X :size="12" />
      </button>
    </div>

    <div
      v-for="a in state.apps ?? []"
      :key="a.id"
      :class="[tab(state.appFront === a.id), 'max-w-52 pr-1 pl-1.5']"
    >
      <button
        type="button"
        class="flex min-w-0 items-center gap-2 outline-none"
        :aria-current="state.appFront === a.id ? 'page' : undefined"
        @click="emit('command', { type: 'app', id: a.id })"
      >
        <img :src="a.thumb" alt="" class="size-4 shrink-0 rounded-[4px] object-cover" />
        <span class="truncate">{{ a.name }}</span>
      </button>
      <button
        type="button"
        :aria-label="`Close ${a.name}`"
        :class="close(state.appFront === a.id)"
        @click="emit('command', { type: 'closeApp', id: a.id })"
      >
        <X :size="12" />
      </button>
    </div>

    <span class="flex-1" aria-hidden="true" />

    <button
      v-if="state.agent !== undefined"
      type="button"
      :class="[
        tab(state.agent),
        state.agentLabel ? 'shrink-0 gap-1.5 px-2.5' : 'w-8 shrink-0 justify-center'
      ]"
      title="Agent"
      aria-label="Agent"
      :aria-pressed="state.agent"
      @click="emit('command', { type: 'agent' })"
    >
      <!-- Milestone 12: "✦ Agent", as prod's top-bar button. -->
      <template v-if="state.agentLabel"><Astroid :size="14" />Agent</template>
      <AgentChat v-else :size="15" />
    </button>
  </nav>
</template>
