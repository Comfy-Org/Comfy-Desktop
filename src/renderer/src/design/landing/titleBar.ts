import { computed, reactive, watch } from 'vue'
import {
  activeInstance,
  closeTab,
  go,
  goIn,
  hostActions,
  instanceById,
  instances,
  proto
} from './useProto'
import type { ProtoInstance } from './mock'
import {
  TITLEBAR_COMMAND_KEY,
  TITLEBAR_STATE_KEY,
  type TitleBarCommand,
  type TitleBarState
} from './titleBarBridge'
import { prototypeGroups, setPrototypeOption } from './prototypeOptions'
import { buildState, openInNewWindow } from './buildTabs'
import { can, landingPage } from './milestones'
import { comfyAgentOpen, openAgent, toggleComfyAgent } from './mar/homeAgent/homeAgent'
import { appsProto, closeAppTab, libApp } from './appFlow'
import { thumb } from './mock'
import { marTabsOn, titleBarPicksBuild } from './mar/shell/titleTabs'
import { copiedTabs, copyName } from './mar/apps/appToComfy'
import { stateOf } from './mar/build/buildFacts'
import { assetsCrumbState, runAssetsCrumb } from './mar/shell/assetsCrumb'
import {
  NEW_TAB_ID,
  NEW_TAB_TITLE,
  closeCreate,
  createInTab,
  createScreen,
  newTabIndex,
  openCreate
} from './mar/create/createScreen'
import { prepOfTab } from './mar/templateOpen/prepTabs'
import { downloadFor, progressOf } from './mar/downloads/templateDownloads'
import { runs } from './mar/build/homeRun'
import { startFailures } from './mar/build/comfyStart'

/**
 * The launcher page's side of the title-bar breadcrumb (titleBarBridge.ts):
 * what the bar shows and what its clicks do. One open build is in front at
 * a time; ComfyUI keeps its own workflow tabs inside.
 */

// Opening a build brings it in front of any app tab.
watch(
  () => proto.activeTab,
  (id) => {
    if (id !== 'home') appsProto.front = ''
  }
)

// The build in front is the one Home runs on next.
watch(
  () => proto.activeTab,
  (id) => {
    const tab = proto.tabs.find((t) => t.id === id)
    if (tab) proto.activeInstanceId = tab.instanceId
  }
)

/** The build switcher in the browser preview's stand-in (SwitcherMenu.vue);
 *  in the app the real title bar shows it as a popup (TitleBarApp). */
export const switcherMenu = reactive({ open: false, left: 0, width: 0 })
// A click on the chevron while the menu is open first closes it as an
// outside click; don't reopen it right after.
let closedAt = 0
watch(
  () => switcherMenu.open,
  (open) => {
    if (!open) closedAt = Date.now()
  }
)

/** Where a build lives, short: its folder (home as ~) or its host. */
function locationOf(i: ProtoInstance): string | undefined {
  const source = i.source as { installPath?: string; remoteUrl?: string } | undefined
  if (source?.installPath) return source.installPath.replace(/^\/Users\/[^/]+|^\/home\/[^/]+/, '~')
  if (i.kind === 'cloud') return 'cloud.comfy.org'
  return undefined
}

const frontTab = computed(() => proto.tabs.find((t) => t.id === proto.activeTab))

export const titleBarState = computed<TitleBarState>(() => ({
  milestone: proto.milestone,
  home: proto.activeTab === 'home' && !appsProto.front,
  menuOpen: switcherMenu.open,
  front: frontTab.value
    ? {
        id: frontTab.value.instanceId,
        name: frontTab.value.title,
        kind: instanceById(frontTab.value.instanceId)?.kind === 'cloud' ? 'cloud' : 'local'
      }
    : null,
  builds: [...instances.value]
    .sort((a, b) => a.lastUsedRank - b.lastUsedRank)
    .map((i) => {
      const open = proto.tabs.some((t) => t.instanceId === i.id)
      const run = buildState[i.id]?.kind
      return {
        id: i.id,
        name: i.name,
        kind: i.kind === 'cloud' ? ('cloud' as const) : ('local' as const),
        open,
        status:
          run === 'starting' || run === 'error'
            ? run
            : open
              ? ('open' as const)
              : i.state === 'running'
                ? ('running' as const)
                : ('stopped' as const),
        lastUsed: i.lastUsed,
        source: i.kind === 'cloud' ? 'Comfy Cloud' : i.channel,
        version: i.version,
        location: locationOf(i),
        update: i.state === 'update' ? 'Update available' : undefined
      }
    }),
  apps: (can.value.exploreApps ? appsProto.tabs : []).flatMap((id) => {
    const app = libApp(id)
    return app ? [{ id, name: app.name, thumb: thumb(app.thumbId) }] : []
  }),
  appFront: appsProto.front || null,
  ...assetsCrumbState(Boolean(frontTab.value)),
  // Mar's tabs title bar (mar/shell/titleTabs.ts): only while it's on.
  ...(marTabsOn.value ? marTabs() : {}),
  options: prototypeGroups.value.map((g) => ({
    key: g.key,
    label: g.label,
    value: g.model.value,
    options: g.options
  }))
}))

const kindOf = (id: string): 'local' | 'cloud' =>
  instanceById(id)?.kind === 'cloud' ? 'cloud' : 'local'

function prepMarks(
  tabId: string
): Pick<NonNullable<TitleBarState['tabs']>[number], 'progress' | 'alert' | 'ready'> {
  const prep = prepOfTab(tabId)
  if (!prep) return {}
  if (prep.ready) return { ready: true }
  if (prep.install) return { progress: prep.install.percent / 100 }
  const d = downloadFor(prep.templateId)
  if (!d) return {}
  return {
    progress: progressOf(d),
    alert: d.status === 'failed' ? d.status : undefined
  }
}

function startMarks(
  instanceId: string
): Pick<NonNullable<TitleBarState['tabs']>[number], 'starting' | 'startFailed'> {
  if (runs.get(instanceId)?.kind === 'start') return { starting: true }
  return startFailures.has(instanceId) ? { startFailed: true } : {}
}

/** What Mar's tabs title bar adds: each open workflow as a tab, named
 *  after the workflow (never its build: the pill already says where it
 *  runs). New ones are "Untitled workflow", numbered from the second, its
 *  build in the tooltip; where Home runs next, and whether the agent is
 *  open. */
function marTabs(): Pick<TitleBarState, 'tabs' | 'tabFront' | 'runsOn' | 'agent' | 'agentLabel'> {
  // Homepage Agent (DES-1328): the build that actually runs (a new user's
  // pick can't, so Home and its chat run on Cloud), not the last one picked.
  const runs = can.value.homeAgent ? activeInstance.value : instanceById(proto.activeInstanceId)
  let untitled = 0
  const tabs: NonNullable<TitleBarState['tabs']> = proto.tabs.map((t) => ({
    id: t.id,
    name:
      t.workflow === 'Untitled workflow'
        ? ++untitled > 1
          ? `Untitled workflow ${untitled}`
          : t.workflow
        : copiedTabs[t.id]
          ? copyName(t.workflow)
          : t.workflow,
    build: t.title,
    kind: kindOf(t.instanceId),
    ...prepMarks(t.id),
    ...startMarks(t.instanceId)
  }))
  if (createInTab.value && createScreen.open)
    tabs.splice(newTabIndex(), 0, {
      id: NEW_TAB_ID,
      name: NEW_TAB_TITLE,
      build: '',
      kind: 'local',
      fresh: true
    })
  return {
    tabs,
    tabFront: appsProto.front ? null : proto.activeTab === 'home' ? null : proto.activeTab,
    runsOn:
      runs && titleBarPicksBuild.value
        ? { name: stateOf(runs).name, kind: kindOf(runs.id) }
        : undefined,
    agent: can.value.homeAgent
      ? homeAgentTitleButton()
      : can.value.agent
        ? proto.mode === 'agent' && proto.activeTab === 'home'
        : undefined,
    agentLabel: can.value.homeAgent
  }
}

/** A pick in a title-bar menu (or ⌘⇧H inside ComfyUI): `home`,
 *  `manage`, `proto:<switch>:<value>`, `window:<build id>` (open it in its
 *  own window), `close:<id>` (close it here), `folder:<id>` (its install
 *  folder), `settings:<id>` (the app's Manage dialog for it), or a build id
 *  to open here / bring to the front. */
/** Homepage Agent (DES-1328): the title bar's Agent button belongs to the
 *  ComfyUI window (Alex 12-04), so it shows only in a ComfyUI tab, pressed
 *  while its Agent panel is open. Home reaches the agent by the sidebar row. */
function homeAgentTitleButton(): boolean | undefined {
  return proto.activeTab !== 'home' && !appsProto.front ? comfyAgentOpen.value : undefined
}

export function openFromMenu(id: string): void {
  if (id === 'home') {
    appsProto.front = ''
    return go(landingPage())
  }
  if (id === 'manage') return go('environments')
  if (id.startsWith('window:')) return void openInNewWindow(id.slice('window:'.length))
  if (id.startsWith('close:')) {
    const tab = proto.tabs.find((t) => t.instanceId === id.slice('close:'.length))
    if (tab) closeTab(tab.id)
    return
  }
  if (id.startsWith('folder:')) {
    const path = (instanceById(id.slice('folder:'.length))?.source as { installPath?: string })
      ?.installPath
    if (path) void window.api.openPath(path)
    return
  }
  // The app's own Manage dialog for the build (settings, updates, logs).
  if (id.startsWith('settings:'))
    return window.api.openInstancePicker({ installationId: id.slice('settings:'.length) })
  if (id.startsWith('proto:')) {
    const [, key = '', value = ''] = id.split(':')
    return setPrototypeOption(key, value)
  }
  const inst = instanceById(id)
  if (!inst) return
  // Mar's tabs bar: the pill says where work runs, so a pick switches it
  // (Home follows); opening a workflow is what adds a tab.
  if (marTabsOn.value && (inst.kind !== 'cloud' || proto.signedIn))
    return void (proto.activeInstanceId = inst.id)
  hostActions.launch(inst)
}

export function runTitleBarCommand(cmd: TitleBarCommand): void {
  // Anything else clicked in the bar closes the switcher.
  if (cmd.type !== 'switcher') switcherMenu.open = false
  if (runAssetsCrumb(cmd)) return
  switch (cmd.type) {
    case 'home':
      appsProto.front = ''
      go(landingPage())
      break
    case 'app':
      appsProto.front = cmd.id
      break
    case 'closeApp':
      closeAppTab(cmd.id)
      break
    case 'tab':
      appsProto.front = ''
      if (cmd.id === NEW_TAB_ID) openCreate()
      else proto.activeTab = cmd.id
      break
    case 'closeTab':
      if (cmd.id === NEW_TAB_ID) closeCreate()
      else closeTab(cmd.id)
      break
    case 'agent':
      // Homepage Agent, in a ComfyUI tab: toggle its Agent panel, staying there.
      if (can.value.homeAgent && proto.activeTab !== 'home' && !appsProto.front) {
        toggleComfyAgent()
        break
      }
      appsProto.front = ''
      if (proto.mode === 'agent' && proto.activeTab === 'home') goIn('create', landingPage())
      else if (can.value.homeAgent) openAgent()
      else goIn('agent', 'agent')
      proto.activeTab = 'home'
      break
    case 'switcher':
      if (Date.now() - closedAt < 200) return
      Object.assign(switcherMenu, { open: !switcherMenu.open, left: cmd.left, width: cmd.width })
      break
  }
}

/** In the app: publish to the real title bar and take its clicks. */
export function connectTitleBar(): void {
  watch(titleBarState, (s) => localStorage.setItem(TITLEBAR_STATE_KEY, JSON.stringify(s)), {
    immediate: true
  })
  window.addEventListener('storage', (e) => {
    if (e.key === TITLEBAR_COMMAND_KEY && e.newValue) runTitleBarCommand(JSON.parse(e.newValue))
  })
  window.api.onDesignMenuPick(openFromMenu)
}
