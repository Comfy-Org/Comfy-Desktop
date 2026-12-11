<script setup lang="ts">
import { computed } from 'vue'
import Card from '../ui/Card.vue'
import HomeSectionHeader from './HomeSectionHeader.vue'
import StatusDot from '../ui/StatusDot.vue'
import LocationIcon from '../ui/LocationIcon.vue'
import { envStatus } from '../parts/env/env'
import { go, hostActions, instances, recentInstances } from '../useProto'
import { can } from '../milestones'
import { ownBuildsName } from './shell/sidebarSections'
import HomeInstall from './setup/HomeInstall.vue'
import { cardInBuilds, flow, installPending } from './setup/setupFlow'
import BuildTile from './build/BuildTile.vue'
import NewBuildTile from './build/NewBuildTile.vue'
import { instanceMenu } from './build/buildMenu'
import {
  autoStart,
  hasUpdate,
  nowOf,
  runs,
  startBuild,
  uninstalled,
  viewLogs
} from './build/homeRun'
import type { ProtoInstance } from '../mock'
import { START_COPY, startFailures } from './build/comfyStart'
import './setup/setup.css'

const { look = 'tiles' } = defineProps<{ look?: 'tiles' | 'slim' | 'chips' | 'stack' }>()

/** Home's builds in Mar's proposal (UI Playground › Build on Home): what
 *  Pablo's Home shows (three recent builds, their state, click to launch
 *  ComfyUI on one), as one row of cards like Spaces. */
// With the install card in this section (setup/HomeInstall.vue, bare) the
// local build is that card, large, until ComfyUI is opened: not listed twice.
const shown = computed(() =>
  recentInstances.value
    .filter((i) => !uninstalled.has(i.id))
    .filter((i) => !(cardInBuilds.value && !flow.another && i.kind === 'local'))
    // Three cards at most, the one installing first among them.
    .slice(0, cardInBuilds.value ? 2 : 3)
)
/** From Milestone 2 on, each build is the install card made small:
 *  the machine drawn, its state, its name, what it runs on. Each one is
 *  its own, lit in the build's hue. */
const machine = computed(() => can.value.exploreApps)
// The drawing says where it runs; the line says on what.
const detail = (i: ProtoInstance): string =>
  i.kind === 'cloud' ? (i.gpu ?? '') : (i.version ?? '')
const RUN_LABEL = { update: 'Updating', uninstall: 'Uninstalling' }
// In progress, a tile says what and how far, and the version under the name.
function status(i: ProtoInstance): {
  label: string
  live?: boolean
  starting?: boolean
  busy?: boolean
} {
  const run = runs.get(i.id)
  if (run?.kind === 'start') return { label: START_COPY.homeStatus, starting: true }
  if (run)
    return {
      label: `${RUN_LABEL[run.kind]} · ${run.percent}%`,
      busy: true
    }
  const failed = startFailures.get(i.id)
  if (failed && failed.kind !== 'cannot-connect')
    return { label: failed.kind === 'crashed' ? START_COPY.crashed : START_COPY.didntStart }
  if (nowOf(i) === 'running') return { label: 'Running', live: true }
  // A build that isn't running is ready to: the Home starts, it doesn't
  // manage, so no "Stopped" here. The status always says what it does;
  // an update waiting is a grey note on the bottom line (Comfy-Desktop#2163).
  if (i.kind === 'local') return { label: autoStart.id === i.id ? 'Auto start' : 'Ready' }
  return { label: envStatus(i).label }
}
const meta = (i: ProtoInstance): string => detail(i)
const note = (i: ProtoInstance): string | undefined =>
  !runs.has(i.id) && i.kind === 'local' && hasUpdate(i) ? 'Update' : undefined
// The whole tile is the action: a click starts it, opens it when it runs,
// shows the logs while it is busy. The hover hint names it.
function hint(i: ProtoInstance): string {
  const run = runs.get(i.id)
  if (run) return run.kind === 'uninstall' ? '' : START_COPY.clickToViewLogs
  if (startFailures.has(i.id)) return START_COPY.clickToViewLogs
  return nowOf(i) === 'running' || i.kind !== 'local' ? 'Click to open' : 'Click to start'
}
function open(i: ProtoInstance): void {
  const run = runs.get(i.id)
  if (run?.kind === 'start' || run?.kind === 'update') viewLogs(i)
  else if (startFailures.has(i.id)) hostActions.launch(i)
  else if (!run) startBuild(i)
}
// No build on this computer (all uninstalled, or Cloud only): the row ends
// in a New build tile, the same size as the others, the whole tile the
// action (Comfy-Desktop#2180). It goes once a local build exists.
const offerNew = computed(
  () =>
    machine.value &&
    !cardInBuilds.value &&
    !installPending.value &&
    !instances.value.some((i) => i.kind === 'local' && !uninstalled.has(i.id))
)
const tourAnchor = (i: ProtoInstance): string | undefined => {
  if (i.kind === 'cloud') return 'cloud-build'
  return i.kind === 'local' ? 'local-build' : undefined
}
const ROW_SLOTS = 3
const NARROW_SLOTS = 2
const filled = computed(() => shown.value.length + (cardInBuilds.value ? 1 : 0))
const canAdd = computed(() => machine.value && !installPending.value)
const rowHasRoom = computed(() => filled.value < ROW_SLOTS)
const newTile = computed(() =>
  can.value.onboarding && !can.value.v1 ? canAdd.value && rowHasRoom.value : offerNew.value
)
const tileFitsNarrow = computed(() => filled.value < NARROW_SLOTS)
const addButton = computed(() => {
  if (!canAdd.value) return 'never'
  if (!newTile.value) return 'always'
  return tileFitsNarrow.value ? 'never' : 'narrow'
})
const count = computed(() => Math.min(ROW_SLOTS, filled.value + (newTile.value ? 1 : 0)))
</script>

<template>
  <section class="mbr-row mt-10" :class="`is-${look}`" data-home-tour="home-builds">
    <HomeSectionHeader
      title="Builds"
      :link-tip="ownBuildsName"
      add-label="New build"
      add-anchor="new-build"
      :add="addButton"
      @open="go('environments')"
      @add="hostActions.newInstance()"
    />
    <!-- One, two or three builds fill the row; narrow, one per row. -->
    <div>
      <div class="mbr-grid" :class="`is-${count}`">
        <!-- Home first: the first build, installing or ready, is the first card. -->
        <HomeInstall v-if="cardInBuilds" bare />
        <template v-if="machine">
          <BuildTile
            v-for="i in shown"
            :key="i.id"
            :place="i.kind === 'cloud' ? 'cloud' : 'local'"
            :name="i.name"
            :meta="meta(i)"
            :note="note(i)"
            :hint="hint(i)"
            :status="status(i)"
            :percent="runs.get(i.id)?.kind === 'start' ? null : (runs.get(i.id)?.percent ?? null)"
            :openable="runs.get(i.id)?.kind !== 'uninstall'"
            :lines="instanceMenu(i)"
            :data-home-tour="tourAnchor(i)"
            @open="open(i)"
          >
          </BuildTile>
          <NewBuildTile
            v-if="newTile"
            :class="!tileFitsNarrow && can.onboarding && !can.v1 && 'is-wide-only'"
            data-home-tour="new-build"
            @open="hostActions.newInstance()"
          />
        </template>
        <template v-else>
          <Card
            v-for="i in shown"
            :key="i.id"
            as="button"
            interactive
            class="mar-row-card"
            @click="hostActions.launch(i)"
          >
            <span class="mar-row-icon">
              <LocationIcon :kind="i.kind === 'cloud' ? 'cloud' : 'local'" :size="18" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="block truncate text-sm font-medium">{{ i.name }}</span>
              <!-- Only the label truncates, so the running dot's halo isn't clipped. -->
              <span
                class="flex min-w-0 items-center gap-1.5 text-xs leading-5 text-subtle-foreground"
                ><StatusDot v-if="envStatus(i).live" status="running" /><span class="truncate">{{
                  envStatus(i).label
                }}</span></span
              >
            </span>
          </Card>
        </template>
      </div>
    </div>
  </section>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .mbr-row:is(.is-slim, .is-stack, .is-chips) .mbr-card {
  gap: 12px;
  padding: 0 14px 0 12px;
  border-radius: 12px;
}
:root .proto-ui.proto-ui.proto-ui .mbr-row:is(.is-slim, .is-stack) :is(.mbr-tile, .mbr-new) {
  height: 60px;
}
.mbr-row:is(.is-slim, .is-stack, .is-chips) .mbr-device svg {
  width: 40px;
  height: auto;
}
.mbr-row:is(.is-slim, .is-stack) .mbr-text {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  column-gap: 5px;
}
.mbr-row:is(.is-slim, .is-stack) .mbr-name {
  grid-row: 1;
  grid-column: 1 / -1;
  margin-top: 0;
  font-size: var(--text-sm);
  line-height: 18px;
}
.mbr-row:is(.is-slim, .is-stack) .mss-machine-kicker {
  grid-row: 2;
  grid-column: 1;
}
.mbr-row:is(.is-slim, .is-stack) .mbr-meta {
  grid-row: 2;
  grid-column: 2;
  margin-top: 0;
  line-height: 16px;
}
.mbr-row:is(.is-slim, .is-stack) .mbr-meta:not(:empty)::before {
  margin-right: 5px;
  content: '·';
}
.mbr-row:is(.is-slim, .is-stack, .is-chips) .mbr-new-plus {
  width: 32px;
  height: 32px;
}
.mbr-row:is(.is-slim, .is-stack) .mbr-new {
  gap: 16px;
  padding-left: 16px;
}
:root .proto-ui.proto-ui.proto-ui .mbr-row.is-stack .mbr-grid.mbr-grid {
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
:root .proto-ui.proto-ui.proto-ui .mbr-row.is-chips .mbr-grid.mbr-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
:root .proto-ui.proto-ui.proto-ui .mbr-row.is-chips :is(.mbr-tile, .mbr-new) {
  height: 44px;
  flex: 0 1 auto;
  max-width: 320px;
  padding-right: 16px;
  border-radius: 999px;
}
.mbr-row.is-chips .mbr-device svg {
  width: 30px;
}
.mbr-row.is-chips .mbr-text {
  display: flex;
  align-items: center;
  gap: 10px;
}
.mbr-row.is-chips .mbr-name {
  order: -1;
  min-width: 0;
  margin-top: 0;
  font-size: var(--text-sm);
  line-height: 18px;
}
.mbr-row.is-chips .mbr-meta {
  display: none;
}
.mbr-row.is-chips .mss-machine-kicker {
  flex-shrink: 0;
}
.mbr-row.is-chips .mbr-tile.has-menu .mbr-text {
  padding-right: 22px;
}
.mbr-row.is-chips .mbr-new .mbr-text {
  display: grid;
}
.mbr-row.is-chips .mbr-new-plus {
  width: 26px;
  height: 26px;
}
.mbr-row.is-chips .mbr-new-meta {
  display: none;
}
@container mbr-row (max-width: 56rem) {
  :root .proto-ui.proto-ui.proto-ui .mbr-new.is-wide-only {
    display: none;
  }
}
</style>
