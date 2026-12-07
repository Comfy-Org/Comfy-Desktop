import { catalogWorkflowsEnabled } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflows'
import { customNodeStepPhase } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { BridgeSeed, FakeBridge } from './fakeBridge'
import {
  EXPLORE_WORKFLOWS,
  HIDDEN_APP_CARDS,
  INSTALL_STEPS,
  cloudBuild,
  cloudDetailSections,
  WORKFLOW_NEEDS,
  SAMPLE_DRAFT_QUESTION,
  everydayBuilds,
  localAssets,
  localBuild,
  buildWithUpdate,
  managedBuildUpdateConfirm,
  standaloneUpdateConfirm,
  type PreviewMachine
} from './fixtures'

export interface PreviewStage {
  bridge: FakeBridge
  see(selector: string): Promise<HTMLElement>
  click(selector: string): Promise<void>
  press(selector: string, key: string): Promise<void>
}

export interface PreviewScenario {
  id: string
  title: string
  ready: string
  seed(machine: PreviewMachine): BridgeSeed
  arrange?(stage: PreviewStage): Promise<void>
  needsCatalogWorkflows?: boolean
}

const FIRST_USE: BridgeSeed = { settings: { firstUseCompleted: false } }

const NEVER_SETTLES = new Promise<void>(() => {})

function reportInstallProgress(bridge: FakeBridge, installationId: string): void {
  const send = (phase: string, percent: number, status: string): void =>
    bridge.emit('onInstallProgress', { installationId, phase, percent, status })
  const log = (text: string): void => bridge.emit('onComfyOutput', { installationId, text })

  bridge.emit('onInstallProgress', { installationId, phase: 'steps', steps: INSTALL_STEPS })
  log('[download] Downloading the ComfyUI bundle\n')
  send('download', 100, 'Downloaded')
  log('[extract] Unpacking the download\n')
  send('extract', 100, 'Extracted')
  log('[setup] Creating the Python environment\n')
  log('[setup] Copying the bundled packages into it\n')
  send('setup', 42, 'Copying packages… 8,214 / 19,560 files  ·  0:38 elapsed  ·  0:52 remaining')
}

function installThatKeepsRunning(bridge: FakeBridge): (installationId: string) => Promise<void> {
  return (installationId) => {
    reportInstallProgress(bridge, installationId)
    return NEVER_SETTLES
  }
}

function installThatDropsTheConnection(
  bridge: FakeBridge
): (installationId: string) => Promise<void> {
  return async (installationId) => {
    reportInstallProgress(bridge, installationId)
    bridge.emit('onComfyOutput', {
      installationId,
      text: "ERROR: ConnectionResetError(54, 'Connection reset by peer')\npip exited with code 2\n"
    })
    const build = bridge.installations.find((inst) => inst.id === installationId)
    if (build) {
      Object.assign(build, {
        status: 'failed',
        statusTag: INSTALL_FAILED_TAG,
        installFailureSaved: true
      })
    }
    bridge.reply({ getInstallFailure: async () => SAVED_INSTALL_FAILURE })
    bridge.emit('onInstallationsChanged')
    return { ok: false, message: 'pip exited with code 2' } as never
  }
}

const INSTALL_FAILED_TAG = {
  style: 'danger',
  label: 'Install failed',
  detail: "This build's install didn't finish. Open it to see why and try again."
}

const SAVED_INSTALL_FAILURE = {
  message: 'pip exited with code 2',
  steps: INSTALL_STEPS,
  failedPhase: 'setup',
  log: "[download] Downloading the ComfyUI bundle\n[extract] Unpacking the download\n[setup] Creating the Python environment\nERROR: ConnectionResetError(54, 'Connection reset by peer')\npip exited with code 2\n",
  at: Date.parse('2026-11-26T15:24:10.000Z')
}

const FAILED_BUILD_NAME = 'Surface build'

function failedBuildSeed(machine: PreviewMachine): BridgeSeed {
  const failed = localBuild(machine, {
    name: FAILED_BUILD_NAME,
    status: 'failed',
    statusTag: INSTALL_FAILED_TAG,
    installFailureSaved: true
  })
  return {
    installations: [failed, ...everydayBuilds(machine)],
    replies: { getInstallFailure: async () => SAVED_INSTALL_FAILURE }
  }
}

const CLOUD_BUILD_ID = cloudBuild().id

function cloudStorageSeed(machine: PreviewMachine, autoDownloadOutputs: boolean): BridgeSeed {
  const builds = everydayBuilds(machine).map((build) =>
    build.id === CLOUD_BUILD_ID ? { ...build, autoDownloadOutputs } : build
  )
  return { installations: builds }
}

async function openCloudStorageTab(stage: PreviewStage): Promise<void> {
  const { bridge } = stage
  const sharedOutputDir = bridge.settings.outputDir
  bridge.reply({
    getDetailSections: async (installationId) => {
      const build = bridge.installations.find((inst) => inst.id === installationId)
      return build?.id === CLOUD_BUILD_ID ? cloudDetailSections(build, sharedOutputDir) : []
    },
    getBuildStorageSnapshot: async () => ({
      sharedDirectoriesFields: [
        { id: 'inputDir', label: 'Shared input', value: bridge.settings.inputDir },
        { id: 'outputDir', label: 'Shared output', value: sharedOutputDir }
      ],
      modelsDirs: bridge.settings.modelsDirs.map((path, index) => ({
        path,
        isPrimary: index === 0
      })),
      modelsSystemDefault: bridge.settings.modelsDirs[0] ?? ''
    })
  })
  await stage.click(`[data-testid="app-sidebar-build-${CLOUD_BUILD_ID}"]`)
  await stage.click('[data-testid="settings-tab-config"]')
}

const REMOTE_BUILD_ID = 'inst-remote-studio'

function remoteBuild() {
  return cloudBuild({
    id: REMOTE_BUILD_ID,
    name: 'Studio server',
    sourceId: 'remote',
    sourceLabel: 'Remote server',
    sourceCategory: 'remote',
    listPreview: 'http://192.168.1.20:8188/'
  })
}

function remoteStorageSeed(machine: PreviewMachine): BridgeSeed {
  return { installations: [...everydayBuilds(machine), remoteBuild()] }
}

async function openRemoteStorageTab(stage: PreviewStage): Promise<void> {
  const { bridge } = stage
  const sharedOutputDir = bridge.settings.outputDir
  bridge.reply({
    getDetailSections: async (installationId) => {
      const build = bridge.installations.find((inst) => inst.id === installationId)
      return build?.id === REMOTE_BUILD_ID ? cloudDetailSections(build, sharedOutputDir) : []
    },
    getBuildStorageSnapshot: async () => ({
      sharedDirectoriesFields: [
        { id: 'inputDir', label: 'Shared input', value: bridge.settings.inputDir },
        { id: 'outputDir', label: 'Shared output', value: sharedOutputDir }
      ],
      modelsDirs: bridge.settings.modelsDirs.map((path, index) => ({
        path,
        isPrimary: index === 0
      })),
      modelsSystemDefault: bridge.settings.modelsDirs[0] ?? ''
    })
  })
  await stage.click(`[data-testid="app-sidebar-build-${REMOTE_BUILD_ID}"]`)
  await stage.click('[data-testid="settings-tab-config"]')
}

function runningBuildUpdateSeed(machine: PreviewMachine): BridgeSeed {
  const { installation, sections } = buildWithUpdate(machine, standaloneUpdateConfirm())
  return {
    installations: [installation],
    replies: {
      getRunningInstances: async () => [
        { installationId: installation.id, installationName: installation.name, mode: 'console' }
      ],
      getDetailSections: async () => sections
    }
  }
}

function managedBuildUpdateSeed(machine: PreviewMachine): BridgeSeed {
  const { installation, sections } = buildWithUpdate(machine, managedBuildUpdateConfirm())
  return {
    installations: [installation],
    replies: { getDetailSections: async () => sections }
  }
}

async function confirmUpdateFromBuildPage({ click }: PreviewStage): Promise<void> {
  await click('[data-testid="app-sidebar-build-inst-comfyui"]')
  await click('[data-testid="update-action-update-comfyui"]')
}

const CUSTOM_NODE_CLONE_FAILURE = 'git clone failed (exit 128)'

interface NodeOutcome {
  percent: number
  status: string
  error?: boolean
}

const NODE_INSTALLED: NodeOutcome = { percent: 100, status: 'Installed' }
const NODE_FAILED: NodeOutcome = {
  percent: 100,
  status: `Couldn't install: ${CUSTOM_NODE_CLONE_FAILURE}`,
  error: true
}
const NODES_MIDWAY: NodeOutcome[] = [
  NODE_INSTALLED,
  NODE_FAILED,
  { percent: -1, status: 'Installing its Python packages…' }
]
const NODES_FINISHED = [NODE_INSTALLED, NODE_FAILED, NODE_INSTALLED]
const FINISH_AFTER_MS = 1500

function customNodesFailedResult(failed: CustomNodeChoice[]): { ok: false; message: string } {
  const nodes = failed.map((choice) => `• ${choice.name}: ${CUSTOM_NODE_CLONE_FAILURE}`)
  return {
    ok: false,
    message: `ComfyUI is installed, but these custom nodes couldn't be installed:\n${nodes.join('\n')}`
  }
}

function chosenCustomNodes(build: unknown): CustomNodeChoice[] {
  const value = (build as { customNodes?: unknown } | undefined)?.customNodes
  return Array.isArray(value) ? (value as CustomNodeChoice[]) : []
}

function installThatReachesCustomNodes(
  bridge: FakeBridge,
  outcomes: NodeOutcome[],
  finish: boolean
): (installationId: string) => Promise<void> {
  return (installationId) => {
    const build = bridge.installations.find((inst) => inst.id === installationId)
    const nodes = chosenCustomNodes(build)
    const nodeSteps = nodes.map((choice) => ({
      phase: customNodeStepPhase(choice),
      label: `Install ${choice.name}`
    }))
    bridge.emit('onInstallProgress', {
      installationId,
      phase: 'steps',
      steps: [...INSTALL_STEPS, ...nodeSteps]
    })
    for (const step of INSTALL_STEPS) {
      bridge.emit('onInstallProgress', {
        installationId,
        phase: step.phase,
        percent: 100,
        status: 'Done'
      })
    }
    outcomes.slice(0, nodes.length).forEach((outcome, index) => {
      const choice = nodes[index]
      if (!choice) return
      bridge.emit('onInstallProgress', {
        installationId,
        phase: customNodeStepPhase(choice),
        ...outcome
      })
      if (!outcome.error) return
      bridge.emit('onComfyOutput', {
        installationId,
        text: `[custom-nodes] Could not install ${choice.name}: ${CUSTOM_NODE_CLONE_FAILURE}: fatal: repository not found\n`
      })
    })
    if (!finish) return NEVER_SETTLES
    const failed = nodes.filter((_, index) => outcomes[index]?.error === true)
    return new Promise((resolve) => {
      setTimeout(() => resolve(customNodesFailedResult(failed) as never), FINISH_AFTER_MS)
    })
  }
}

async function pickCustomNodes(stage: PreviewStage, finish = false): Promise<void> {
  const { click, see, bridge } = stage
  await click('[data-testid="app-sidebar-new-build"]')
  await click('[data-testid="install-custom-nodes-toggle"]')
  await click('[data-testid="install-custom-node-comfyui-kjnodes"] [role="checkbox"]')
  await click('[data-testid="install-custom-node-comfyui-videohelpersuite"] [role="checkbox"]')
  await typeInto(
    stage,
    '[data-testid="install-custom-node-link"]',
    'https://github.com/someone/ComfyUI-My-Nodes'
  )
  await click('[data-testid="install-custom-node-add"]')
  await see('[data-testid="install-custom-node-linked"]')
  await click('[data-testid="custom-nodes-save"]')
  await see('[data-testid="install-custom-nodes-toggle"]')
  bridge.reply({
    installInstance: installThatReachesCustomNodes(
      bridge,
      finish ? NODES_FINISHED : NODES_MIDWAY,
      finish
    )
  })
}

async function typeInto(stage: PreviewStage, selector: string, value: string): Promise<void> {
  const input = (await stage.see(selector)) as HTMLInputElement
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const MANY_CUSTOM_NODE_LINKS = [
  'ComfyUI-Easy-Use',
  'ComfyUI-Custom-Scripts',
  'ComfyUI_essentials',
  'ComfyUI-Florence2',
  'ComfyUI-WanVideoWrapper',
  'ComfyUI-GGUF',
  'ComfyUI_UltimateSDUpscale',
  'ComfyUI-Frame-Interpolation'
]

async function addManyCustomNodeLinks(stage: PreviewStage): Promise<void> {
  await stage.click('[data-testid="install-custom-node-link-open"]')
  for (const repo of MANY_CUSTOM_NODE_LINKS) {
    await typeInto(
      stage,
      '[data-testid="install-custom-node-link"]',
      `https://github.com/someone/${repo}`
    )
    await stage.click('[data-testid="install-custom-node-add"]')
  }
}

async function acceptTermsAndInstall({ see, click }: PreviewStage): Promise<void> {
  await see('[data-testid="setup-version"]')
  await click('[data-testid="setup-consent-tos"] [role="checkbox"]')
  await click('[data-testid="setup-install"]')
}

const SIGNED_IN = {
  signedIn: true,
  email: 'someone@comfy.org',
  workspaceId: 'w-personal',
  workspaceName: 'Personal Workspace',
  workspaceType: 'personal'
} as const

function exploreSeed(machine: PreviewMachine): BridgeSeed {
  return {
    installations: everydayBuilds(machine),
    auth: SIGNED_IN,
    replies: {
      listCatalogWorkflows: async () => EXPLORE_WORKFLOWS,
      catalogWorkflowNeeds: async () => WORKFLOW_NEEDS,
      catalogLocalBuildVersions: async () => ({
        'inst-comfyui': '0.42.4',
        'inst-video-experiments': '0.42.4'
      })
    }
  }
}

const LTX_WORKFLOW_ID = 'ae574655-5f6e-44c4-bd2a-cb8aa4dbbbc9'

const OPEN_MS = 800

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function launchLikeDesktop(bridge: FakeBridge): void {
  const needs = structuredClone(WORKFLOW_NEEDS)
  bridge.reply({
    catalogWorkflowNeeds: async () => structuredClone(needs),
    launchCatalogWorkflow: async (_id, target, _workspaceId, options) => {
      await pause(OPEN_MS)
      if (target.where === 'local' && options?.downloadMissing) {
        needs.missingByBuild[target.build] = []
        needs.missingInputsByBuild[target.build] = []
      }
      return { opened: true }
    }
  })
}

function launchThatKeepsStarting(bridge: FakeBridge): void {
  bridge.reply({
    launchCatalogWorkflow: async (_id, target) => {
      if (target.where === 'local') {
        bridge.emit('onInstanceLaunching', {
          installationId: target.build,
          installationName: 'ComfyUI'
        })
      }
      return new Promise<never>(() => {})
    }
  })
}

async function openExploreWorkflows({ bridge, click, see }: PreviewStage): Promise<void> {
  launchLikeDesktop(bridge)
  await click('[data-testid="app-sidebar-workflows"]')
  await see('[data-testid="workflows-grid"]')
}

async function openWorkflowPage(stage: PreviewStage): Promise<void> {
  await openExploreWorkflows(stage)
  await stage.click(`[data-testid="workflow-card-${LTX_WORKFLOW_ID}"]`)
  await stage.see('[data-testid="workflow-needs-state"]')
}

const ALL_SCENARIOS: PreviewScenario[] = [
  {
    id: 'first-use',
    title: 'First launch: Set up',
    ready: '[data-testid="setup-version"]',
    seed: () => FIRST_USE
  },
  {
    id: 'installing',
    title: 'First build installing, on Home',
    ready: '[data-testid="home-build-progress"]',
    seed: () => FIRST_USE,
    arrange: async (stage) => {
      stage.bridge.reply({ installInstance: installThatKeepsRunning(stage.bridge) })
      await acceptTermsAndInstall(stage)
    }
  },
  {
    id: 'install-steps',
    title: 'Install steps and log',
    ready: '[data-testid="build-progress-step-detail"]',
    seed: () => FIRST_USE,
    arrange: async (stage) => {
      stage.bridge.reply({ installInstance: installThatKeepsRunning(stage.bridge) })
      await acceptTermsAndInstall(stage)
      await stage.click('[data-testid="home-build-open"]')
    }
  },
  {
    id: 'installing-builds',
    title: 'First build installing, on Builds',
    ready: '.chooser-view [data-testid^="chooser-tile-progress-"]',
    seed: () => FIRST_USE,
    arrange: async (stage) => {
      stage.bridge.reply({ installInstance: installThatKeepsRunning(stage.bridge) })
      await acceptTermsAndInstall(stage)
      await stage.see('[data-testid="home-build-progress"]')
      await stage.click('[data-testid="app-sidebar-chooser"]')
    }
  },
  {
    id: 'installing-build-page',
    title: 'First build installing, its build page',
    ready: '.build-details-meta',
    seed: () => FIRST_USE,
    arrange: async (stage) => {
      stage.bridge.reply({ installInstance: installThatKeepsRunning(stage.bridge) })
      await acceptTermsAndInstall(stage)
      await stage.see('[data-testid="home-build-progress"]')
      await stage.click('[data-testid="app-sidebar-build-inst-1"]')
    }
  },
  {
    id: 'install-failed',
    title: 'Install failed, with its logs',
    ready: '[data-testid="build-progress-failure-reason"]',
    seed: () => FIRST_USE,
    arrange: async (stage) => {
      stage.bridge.reply({ installInstance: installThatDropsTheConnection(stage.bridge) })
      await acceptTermsAndInstall(stage)
      await stage.click('[data-testid="home-build-open"]')
    }
  },
  {
    id: 'install-failed-later',
    title: 'A build whose install failed, opened after a restart',
    ready: '[data-testid="build-progress-failure-reason"]',
    seed: failedBuildSeed,
    arrange: async (stage) => {
      await stage.click(`[data-testid="home-build-open"][aria-label*="${FAILED_BUILD_NAME}"]`)
    }
  },
  {
    id: 'home',
    title: 'Home with builds',
    ready: '[data-testid="home-builds"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) })
  },
  {
    id: 'home-starting',
    title: 'Home while Auto Start starts a build',
    ready: '[data-testid="home-build-status"][data-starting="true"]',
    seed: (machine) => {
      const [autoStarted] = everydayBuilds(machine)
      return {
        installations: everydayBuilds(machine),
        settings: { autoLaunchOnStartup: autoStarted!.id },
        replies: {
          getLaunchingInstances: async () => [
            { installationId: autoStarted!.id, installationName: autoStarted!.name }
          ]
        }
      }
    }
  },
  {
    id: 'update-confirm',
    title: 'Update a running build, confirm',
    ready: '.base-alert-panel',
    seed: runningBuildUpdateSeed,
    arrange: confirmUpdateFromBuildPage
  },
  {
    id: 'update-build-confirm',
    title: 'Update a managed build, confirm',
    ready: '.base-alert-panel',
    seed: managedBuildUpdateSeed,
    arrange: confirmUpdateFromBuildPage
  },
  {
    id: 'home-empty',
    title: 'Home with no builds',
    ready: '[data-testid="home-view"]',
    seed: () => ({})
  },
  {
    id: 'builds',
    title: 'Builds',
    ready: '.chooser-view',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-chooser"]')
    }
  },
  {
    id: 'new-build',
    title: 'New build',
    ready: '[data-testid="config-summary"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-new-build"]')
    }
  },
  {
    id: 'new-build-custom-nodes',
    title: 'New build, custom nodes picked',
    ready: '[data-testid="install-custom-nodes-toggle"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: pickCustomNodes
  },
  {
    id: 'new-build-custom-nodes-empty',
    title: 'New build, Custom nodes page with nothing picked',
    ready: '[data-testid="install-custom-node-link"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-new-build"]')
      await click('[data-testid="install-custom-nodes-toggle"]')
    }
  },
  {
    id: 'new-build-custom-nodes-page',
    title: 'New build, Custom nodes page with a GitHub link',
    ready: '[data-testid="install-custom-node-linked"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async (stage) => {
      await pickCustomNodes(stage)
      await stage.click('[data-testid="install-custom-nodes-toggle"]')
    }
  },
  {
    id: 'new-build-custom-nodes-many',
    title: 'New build, Custom nodes page with many links',
    ready: '[data-testid="install-custom-node-linked"]:nth-child(9)',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async (stage) => {
      await pickCustomNodes(stage)
      await stage.click('[data-testid="install-custom-nodes-toggle"]')
      await addManyCustomNodeLinks(stage)
    }
  },
  {
    id: 'new-build-custom-nodes-search',
    title: 'New build, Custom nodes search results',
    ready: '[data-testid="install-custom-node-comfyui-impact-subpack"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async (stage) => {
      await stage.click('[data-testid="app-sidebar-new-build"]')
      await stage.click('[data-testid="install-custom-nodes-toggle"]')
      await typeInto(stage, '[data-testid="install-custom-node-search"] input', 'impact')
    }
  },
  {
    id: 'new-build-custom-nodes-older-desktop',
    title: 'New build on a Desktop without custom node install',
    ready: '[data-testid="config-summary"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async ({ click, bridge }) => {
      delete bridge.api.searchCustomNodes
      await click('[data-testid="app-sidebar-new-build"]')
    }
  },
  {
    id: 'install-steps-custom-nodes',
    title: 'Install steps with custom nodes, one failed',
    ready: '[data-testid="build-progress-step"][data-state="warning"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async (stage) => {
      await pickCustomNodes(stage)
      await stage.click('.config-continue')
      await stage.click('[data-testid="home-build-open"][aria-label*="ComfyUI 2"]')
    }
  },
  {
    id: 'install-finished-custom-node-failed',
    title: 'Install finished, one custom node failed',
    ready: '[data-testid="build-progress-warnings"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async (stage) => {
      await pickCustomNodes(stage, true)
      await stage.click('.config-continue')
      await stage.click('[data-testid="home-build-open"][aria-label*="ComfyUI 2"]')
    }
  },
  {
    id: 'apps',
    title: 'Apps',
    ready: '[data-testid="app-sidebar-apps"][aria-current="page"]',
    seed: (machine) => ({ installations: everydayBuilds(machine) }),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-apps"]')
    }
  },
  {
    id: 'explore-workflows',
    needsCatalogWorkflows: true,
    title: 'Workflows',
    ready: '[data-testid="workflows-grid"]',
    seed: exploreSeed,
    arrange: openExploreWorkflows
  },
  {
    id: 'explore-workflow-filters',
    needsCatalogWorkflows: true,
    title: 'Workflows, Video that runs on this computer',
    ready: '[data-testid="workflow-filter-runsOn-local"][aria-checked="true"]',
    seed: exploreSeed,
    arrange: async (stage) => {
      await openExploreWorkflows(stage)
      await stage.click('[data-testid="explore-filters"]')
      await stage.click('[data-testid="explore-filter-category"]')
      await stage.click('[data-testid="workflow-browse-video"]')
      await stage.click('[data-testid="explore-filter-runsOn"]')
      await stage.click('[data-testid="workflow-filter-runsOn-local"]')
    }
  },
  {
    id: 'workflow-page',
    needsCatalogWorkflows: true,
    title: 'Workflow page',
    ready: '[data-testid="catalog-workflow-action"]',
    seed: exploreSeed,
    arrange: openWorkflowPage
  },
  {
    id: 'workflow-page-download',
    needsCatalogWorkflows: true,
    title: 'Workflow page: models to download',
    ready: '[data-testid="catalog-workflow-open-without-files"]',
    seed: exploreSeed,
    arrange: async (stage) => {
      await openWorkflowPage(stage)
      await stage.press('[data-testid="catalog-workflow-target"]', 'Enter')
      await stage.click('[data-testid="catalog-workflow-target-local:inst-video-experiments"]')
    }
  },
  {
    id: 'workflow-page-starting',
    needsCatalogWorkflows: true,
    title: 'Workflow page: opening on a build that is still starting',
    ready: '[data-testid="catalog-workflow-note"]',
    seed: exploreSeed,
    arrange: async (stage) => {
      await openWorkflowPage(stage)
      launchThatKeepsStarting(stage.bridge)
      await stage.press('[data-testid="catalog-workflow-target"]', 'Enter')
      await stage.click('[data-testid="catalog-workflow-target-local:inst-comfyui"]')
      await stage.click('[data-testid="catalog-workflow-action"]')
    }
  },
  {
    id: 'workflow-page-after-cloud-run',
    needsCatalogWorkflows: true,
    title: 'Workflow page: opened again after a run on Comfy Cloud',
    ready: '[data-testid="catalog-workflow-action"]',
    seed: exploreSeed,
    arrange: async (stage) => {
      await openWorkflowPage(stage)
      await stage.press('[data-testid="catalog-workflow-target"]', 'Enter')
      await stage.click('[data-testid="catalog-workflow-target-cloud"]')
      await stage.click('[data-testid="catalog-workflow-action"]')
      await pause(OPEN_MS * 2)
      await stage.click(`[data-testid="workflow-card-${LTX_WORKFLOW_ID}"]`)
      await stage.see('[data-testid="workflow-needs-state"]')
    }
  },
  {
    id: 'staff-apps',
    title: 'Development page for staff',
    ready: '[data-testid="staff-apps-grid"]',
    seed: (machine) => ({
      installations: everydayBuilds(machine),
      replies: { listHiddenApps: async () => ({ apps: HIDDEN_APP_CARDS }) }
    }),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-staff-apps"]')
    }
  },
  {
    id: 'staff-apps-draft',
    title: 'Development page asking to open a draft app',
    ready: '[role="alertdialog"] [data-testid="base-alert-action"]',
    seed: (machine) => ({
      installations: everydayBuilds(machine),
      replies: {
        listHiddenApps: async () => ({ apps: HIDDEN_APP_CARDS }),
        openHiddenAppDraft: async () => SAMPLE_DRAFT_QUESTION
      }
    }),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-staff-apps"]')
      await click('[data-testid="staff-app-card-sample-app-delta"]')
    }
  },
  {
    id: 'assets',
    title: 'Assets',
    ready: '[data-testid="app-sidebar-assets"][aria-current="page"]',
    seed: (machine) => ({
      installations: everydayBuilds(machine),
      replies: {
        listLocalAssets: async () => {
          const assets = localAssets()
          const count = (kind: string) => assets.filter((asset) => asset.kind === kind).length
          return {
            assets,
            total: assets.length,
            counts: {
              all: assets.length,
              image: count('image'),
              video: count('video'),
              audio: count('audio'),
              '3d': count('3d')
            }
          }
        }
      }
    }),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-assets"]')
    }
  },
  {
    id: 'cloud-storage',
    title: 'Comfy Cloud build, Storage tab',
    ready: '[data-testid="cloud-storage-output-dir"]',
    seed: (machine) => cloudStorageSeed(machine, true),
    arrange: openCloudStorageTab
  },
  {
    id: 'cloud-storage-off',
    title: 'Comfy Cloud build, Storage tab, outputs stay on Cloud',
    ready: '[data-testid="cloud-storage-outputs-stay"]',
    seed: (machine) => cloudStorageSeed(machine, false),
    arrange: openCloudStorageTab
  },
  {
    id: 'remote-storage',
    title: 'Remote build, Folders tab',
    ready: '[data-testid="cloud-storage-output-dir"]',
    seed: remoteStorageSeed,
    arrange: openRemoteStorageTab
  },
  {
    id: 'managed-builds',
    title: 'Builds page with managed and Cloud builds',
    ready: '[data-testid="managed-builds-sections"]',
    seed: (machine) => managedBuildsSeed(machine, true),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-chooser"]')
    }
  },
  {
    id: 'managed-builds-many',
    title: 'Builds page with many managed and Cloud builds',
    ready: '[data-testid="managed-builds-sections"]',
    seed: (machine) => managedBuildsSeed(machine, true, true),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-chooser"]')
    }
  },
  {
    id: 'managed-builds-loading',
    title: 'Builds page while managed builds load',
    ready: '[data-testid="managed-build-loading"]',
    seed: (machine) => {
      const seed = managedBuildsSeed(machine, true)
      return {
        ...seed,
        cloud: {
          ...seed.cloud,
          hasWorkspaceBuilds: async () => true,
          listCloudBuilds: () => new Promise(() => {})
        }
      }
    },
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-chooser"]')
    }
  },
  {
    id: 'managed-builds-flag-off',
    title: 'Builds page with managed builds, flag off',
    ready: '.chooser-view',
    seed: (machine) => managedBuildsSeed(machine, false),
    arrange: async ({ click }) => {
      await click('[data-testid="app-sidebar-chooser"]')
    }
  },
  {
    id: 'signed-in',
    title: 'Signed in to a team workspace',
    ready: '[data-testid="workspace-switcher-trigger"]',
    seed: (machine) => ({
      installations: everydayBuilds(machine),
      auth: {
        signedIn: true,
        email: 'someone@comfy.org',
        workspaceId: 'w-silverside',
        workspaceName: 'Silverside',
        workspaceType: 'team'
      },
      settings: { dashboardWorkspaceId: 'w-silverside' },
      workspaces: [
        {
          id: 'w-personal',
          name: 'Personal Workspace',
          type: 'personal',
          role: 'owner',
          subscriptionTier: null
        },
        {
          id: 'w-silverside',
          name: 'Silverside',
          type: 'team',
          role: 'owner',
          subscriptionTier: 'CREATOR'
        },
        {
          id: 'w-harbor',
          name: 'Harbor',
          type: 'team',
          role: 'member',
          subscriptionTier: 'ENTERPRISE'
        }
      ]
    })
  }
]

export const SCENARIOS = ALL_SCENARIOS.filter(
  (scenario) => !scenario.needsCatalogWorkflows || catalogWorkflowsEnabled()
)

export function findScenario(id: string | null): PreviewScenario | undefined {
  return SCENARIOS.find((scenario) => scenario.id === id)
}

const SILVERSIDE = 'w-silverside'

const MANY_BUILD_NAMES = [
  'Sticker pack',
  'Depth maps',
  'Character sheets',
  'Brand kit',
  'Room planner',
  'Logo lab',
  'Storyboard',
  'Texture forge'
]

function manyManagedBuilds(many: boolean) {
  if (!many) return { builds: [], cloudBuilds: [] }
  const builds = MANY_BUILD_NAMES.map((name, index) => ({
    id: `b-many-${index}`,
    name,
    version: String(index + 1),
    state: 'installable' as const,
    creatorName: 'Jonah',
    sizeBytes: 9_200_000_000,
    updatedAt: `2026-11-${String(20 - index).padStart(2, '0')}T10:00:00.000Z`
  }))
  const cloudBuilds = MANY_BUILD_NAMES.map((name, index) => ({
    deploymentId: `d-many-${index}`,
    buildId: `b-cloud-${index}`,
    name: `${name} on Cloud`,
    version: index + 1,
    status: index % 3 === 0 ? ('running' as const) : ('stopped' as const),
    updatedAt: `2026-11-${String(28 - index).padStart(2, '0')}T10:00:00.000Z`
  }))
  return { builds, cloudBuilds }
}

function managedBuildsSeed(machine: PreviewMachine, enabled: boolean, many = false): BridgeSeed {
  const extra = manyManagedBuilds(many)
  return {
    installations: [
      localBuild(machine, {
        name: 'Product shots',
        sourceId: 'comfybuilder',
        sourceLabel: 'Silverside',
        distributionId: 'b-product-shots',
        distributionVersion: '3',
        version: 'v0.46.3',
        workspaceId: SILVERSIDE,
        lastLaunchedAt: Date.parse('2026-12-01T19:10:00.000Z'),
        statusTag: { style: 'update', label: 'Update available', version: '4' }
      }),
      localBuild(machine, {
        name: 'ComfyUI',
        workspaceId: SILVERSIDE,
        lastLaunchedAt: Date.parse('2026-11-30T10:00:00.000Z')
      }),
      cloudBuild()
    ],
    auth: {
      signedIn: true,
      email: 'someone@comfy.org',
      workspaceId: SILVERSIDE,
      workspaceName: 'Silverside',
      workspaceType: 'team'
    },
    settings: { dashboardWorkspaceId: SILVERSIDE },
    workspaces: [
      { id: 'w-personal', name: 'Personal Workspace', type: 'personal', role: 'owner' },
      {
        id: SILVERSIDE,
        name: 'Silverside',
        type: 'team',
        role: 'owner',
        subscriptionTier: 'CREATOR'
      }
    ],
    replies: { getManagedBuildsEnabled: async () => enabled },
    cloud: {
      listBuilds: async () => [
        {
          id: 'b-product-shots',
          name: 'Product shots',
          version: '4',
          state: 'update-available',
          installedVersion: 3,
          creatorName: 'Maya'
        },
        {
          id: 'b-hunyuan-video',
          name: 'Hunyuan video',
          version: '2',
          state: 'installable',
          creatorName: 'Jonah',
          sizeBytes: 22_800_000_000
        },
        {
          id: 'b-video-upscale',
          name: 'Video upscale',
          version: '2',
          state: 'installable',
          creatorName: 'Maya',
          sizeBytes: 18_400_000_000
        },
        {
          id: 'b-flux-lora-lab',
          name: 'Flux LoRA lab',
          version: '5',
          state: 'installable',
          creatorName: 'Priya',
          sizeBytes: 31_000_000_000
        },
        ...extra.builds
      ],
      hasWorkspaceBuilds: async () => enabled,
      listCloudBuilds: async () =>
        enabled
          ? [
              {
                deploymentId: 'd-hunyuan-video',
                buildId: 'b-hunyuan-video',
                name: 'Hunyuan video',
                deploymentName: 'default',
                version: 2,
                status: 'running',
                updatedAt: '2026-12-02T03:10:00.000Z'
              },
              ...extra.cloudBuilds
            ]
          : []
    }
  }
}
