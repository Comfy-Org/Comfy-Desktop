import { computed, type WritableComputedRef } from 'vue'
import { proto } from './useProto'
import { can, MILESTONES } from './milestones'
import { DIRECTIONS, look as designLook, THEMES, type Theme } from './look'
import { tuner } from './mar/uiTuner'
import { marUser, setUser } from './mar/userStates/userState'
import {
  AGENT_BLOCKS,
  AGENT_CREDITS,
  AGENT_ENTRIES,
  AGENT_PANELS,
  WORKFLOW_CARDS,
  workflowCard,
  agentPanel,
  agentEntry,
  agentBlock,
  agentCredits,
  CREDITS_POPOVER,
  ASK_OPENS,
  HANDOFF_ROUTES,
  homeAgent,
  type HandoffRoute
} from './mar/homeAgent/homeAgent'
import { COMPOSERS, palette, type Composer } from './mar/homeAgent/palette'
import { BUILD_PICKERS, buildPicker, type BuildPickerAt } from './mar/homeAgent/buildPicker'

/**
 * The prototype's switches, shown in the Prototype panel (DevBar, browser
 * preview) and in the title bar's Prototype menu (app): the milestone, then
 * the scenario to look at it in.
 */
export interface PrototypeGroup {
  key: string
  label: string
  model: WritableComputedRef<string>
  options: { value: string; label: string }[]
}

/** Real data needs the app (window.api). */
export const liveAvailable = typeof window.api?.designListWorkflows === 'function'

const milestone = computed({
  get: () => String(proto.milestone),
  set: (v) => (proto.milestone = Number(v))
})
// The same switch as UI Playground › User.
const user = computed({
  get: () => (marUser.user === 'first' ? 'new' : 'returning'),
  set: (v) => setUser(v === 'new' ? 'first' : 'returning')
})
// Milestone 12 (DES-1328): the hand-off route, and what's missing
// before the agent can run.
const askOpens = computed({
  get: () => (homeAgent.m4Handoff ? 'comfy' : 'agent'),
  set: (v) => (homeAgent.m4Handoff = v === 'comfy')
})
const handoffRoute = computed({
  get: () => homeAgent.route as string,
  set: (v) => {
    homeAgent.m4Handoff = false
    homeAgent.route = v as HandoffRoute
  }
})
const composer = computed({
  get: () => palette.composer as string,
  set: (v) => (palette.composer = v as Composer)
})
// Free agent credits (Alex 11-11): each moment without sending prompts.
const agentCreditsState = computed({
  get: () => agentCredits.value as string,
  set: (v) => (agentCredits.value = v as typeof agentCredits.value)
})
const creditsPopover = computed({
  get: () => (homeAgent.creditsPopover ? 'on' : 'off'),
  set: (v) => (homeAgent.creditsPopover = v === 'on')
})
const buildPickerAt = computed({
  get: () => buildPicker.at as string,
  set: (v) => (buildPicker.at = v as BuildPickerAt)
})
const agentEntryAt = computed({
  get: () => agentEntry.at as string,
  set: (v) => (agentEntry.at = v as typeof agentEntry.at)
})
const agentPanelLayout = computed({
  get: () => agentPanel.layout as string,
  set: (v) => (agentPanel.layout = v as typeof agentPanel.layout)
})
const workflowCardStyle = computed({
  get: () => workflowCard.style as string,
  set: (v) => (workflowCard.style = v as typeof workflowCard.style)
})
const agentState = computed({
  get: () => agentBlock.value as string,
  set: (v) => (agentBlock.value = v as typeof agentBlock.value)
})

const data = computed({
  get: () => (proto.live ? 'mine' : 'mock'),
  set: (v) => (proto.live = v === 'mine')
})

// The theme being explored (look.ts, ui/looks/); the direction is picked
// in the tuner.
const theme = computed({
  get: () => designLook.theme,
  set: (v) => (designLook.theme = v as Theme)
})

// One row for the UI: it opens the tuner (mar/UiTuner.vue), where it is
// picked; nothing to keep checked.
const tune = computed({
  get: () => (tuner.open ? 'open' : ''),
  set: () => (tuner.open = true)
})
const tuneLabel = computed(
  () => `${DIRECTIONS.find((d) => d.value === designLook.direction)?.label ?? 'Graphite'} · Tune…`
)

export const prototypeGroups = computed<PrototypeGroup[]>(() =>
  [
    { key: 'milestone', label: 'Milestone', model: milestone, options: MILESTONES },
    // Milestone 0 is Desktop as it ships: there is nothing to tune.
    can.value.design && {
      key: 'tune',
      label: 'UI Playground',
      model: tune,
      options: [{ value: 'open', label: tuneLabel.value }]
    },
    { key: 'theme', label: 'Theme', model: theme, options: [...THEMES] },
    // First run vs returning only changes Home.
    can.value.home && {
      key: 'user',
      label: 'User',
      model: user,
      options: [
        { value: 'new', label: 'New' },
        { value: 'returning', label: 'Returning' }
      ]
    },
    // Home apps (A–D) removed, Alex 11-11: the carousel it is.
    can.value.homeAgent && {
      key: 'askOpens',
      label: 'Ask the agent opens',
      model: askOpens,
      options: ASK_OPENS
    },
    can.value.homeAgent && {
      key: 'handoffRoute',
      label: 'Hand-off route',
      model: handoffRoute,
      options: HANDOFF_ROUTES
    },
    // D · Expand (Manual / Auto) removed, Alex 11-11: Manual it is.
    can.value.homeAgent && {
      key: 'composer',
      label: 'Composer',
      model: composer,
      options: COMPOSERS
    },
    // Alex 11-11: where the way into the agent sits.
    can.value.homeAgent && {
      key: 'agentEntry',
      label: 'Agent entry',
      model: agentEntryAt,
      options: AGENT_ENTRIES
    },
    // Alex 11-11: a "build" chat's result, as a row or a card.
    can.value.homeAgent && {
      key: 'workflowCard',
      label: 'Workflow card',
      model: workflowCardStyle,
      options: WORKFLOW_CARDS
    },
    // Alex 11-11: ComfyUI's Agent panel, prod's layout or Mar's box.
    can.value.homeAgent && {
      key: 'agentPanel',
      label: 'Agent panel',
      model: agentPanelLayout,
      options: AGENT_PANELS
    },
    can.value.homeAgent && {
      key: 'agentState',
      label: 'Agent state',
      model: agentState,
      options: AGENT_BLOCKS
    },
    can.value.homeAgent && {
      key: 'agentCredits',
      label: 'Agent credits',
      model: agentCreditsState,
      options: AGENT_CREDITS
    },
    can.value.homeAgent && {
      key: 'buildPicker',
      label: 'Build picker',
      model: buildPickerAt,
      options: BUILD_PICKERS
    },
    can.value.homeAgent && {
      key: 'creditsPopover',
      label: 'Agent credits popover',
      model: creditsPopover,
      options: CREDITS_POPOVER
    },
    liveAvailable && {
      key: 'data',
      label: 'Data',
      model: data,
      options: [
        { value: 'mock', label: 'Mock' },
        { value: 'mine', label: 'Mine' }
      ]
    }
  ].filter((g): g is PrototypeGroup => !!g)
)

/** Lets the Homepage Agent design scripts (scripts/design/home-agent-*.mjs) pick a switch by its label. */
;(window as unknown as { __protoPick?: (label: string) => void }).__protoPick = (label) => {
  for (const g of prototypeGroups.value) {
    const o = g.options.find((x) => x.label === label)
    if (o) return void (g.model.value = o.value)
  }
  throw new Error(`No prototype option labelled "${label}"`)
}

/** Set one switch, e.g. from the title bar's Prototype menu. */
export function setPrototypeOption(key: string, value: string): void {
  const group = prototypeGroups.value.find((g) => g.key === key)
  if (group?.options.some((o) => o.value === value)) group.model.value = value
}
