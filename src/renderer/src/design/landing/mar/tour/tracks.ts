import type { Action, Area, Branch, Callout, Step, StepState, Target, Track } from './types'
import { CATALOG_NAME as CATALOG, OWN_WORKFLOWS_NAME } from '../shell/catalogNames'

type Pin = readonly [Target, string]

const pins = (list: readonly Pin[]): Callout[] =>
  list.map(([target, label], i) => ({ n: i + 1, target, label }))

const text = (t: string, nth?: number): Target => ({ text: t, nth })
const has = (inSel: string, t: string, nth?: number): Target => ({ text: t, in: inSel, nth })
const re = (pattern: string, nth?: number): Target => ({ text: pattern, match: 'regex', nth })
const label = (t: string, scope: string): Target => ({ text: t, scope })
const ROW = (id: string): string => `[data-home-section="${id}"]`
const button = (t: string, nth?: number): Target => has('button', t, nth)

const MODELS = text('Models')
const INPUTS = text('Inputs')
const DETAILS = text('Details')
const OPEN_ON: Target = { text: '^Open\\s*on', in: '[role="dialog"] button', match: 'regex' }
const BUILD_BUTTON = '[aria-label$="Change build"]'
const MENU_ROW = (name: string): Target => has('[role="menu"] [role^="menuitem"]', name)
const HOME_SEARCH: Target = { part: 'home-search' }
const CREATE_SEARCH = 'input[placeholder^="Search workflows and apps"]'
const RING = '[aria-label$="downloads in progress"]'
const DOWNLOAD_ALL: Target = { text: '^Download ([\\d.]+) GB$', in: 'button', match: 'regex' }

const TPL = (id: string): string => `&view=explore.workflows&detail=template%3A${id}`

interface StepInit {
  action?: string
  at?: Target
  kind?: Step['kind']
  branches?: readonly Branch[]
  next?: readonly Branch[]
  seeAlso?: string
  area?: string
  was?: string
}

function step(
  id: string,
  n: string,
  title: string,
  caption: string,
  figma: string,
  state: StepState,
  callouts: readonly Pin[] = [],
  init: StepInit = {}
): Step {
  return { id, n, title, caption, figma, state, callouts: pins(callouts), ...init }
}

const decision = (
  id: string,
  title: string,
  caption: string,
  figma: string,
  from: string,
  branches: readonly Branch[],
  callouts: readonly Pin[] = [],
  init: StepInit = {}
): Step =>
  step(id, '◇', title, caption, figma, { from }, callouts, { kind: 'decision', branches, ...init })

const pickBuild = (name: string): Action => ({ run: 'pickBuild', arg: name })

const onboarding: Track = {
  id: 'onboarding',
  group: 'onboarding',
  kicker: 'Flow 1',
  title: 'First launch',
  purpose:
    'A new user opens Desktop, picks where things run, sets up this computer and the install runs in the background.',
  figma: '115:2',
  steps: [
    step(
      'home',
      '01',
      'First-run Home',
      `Nothing installed yet: the search, a ${CATALOG} row, an Apps row, and two ways to run.`,
      '115:52',
      { q: '&view=overview&user=first&local=none&setup=on' },
      [
        [re('^Welcome'), '“Welcome, Pablo.” No personal sections yet.'],
        [HOME_SEARCH, 'Search workflows and apps, or ask the agent.'],
        [label(CATALOG, ROW('workflows')), `${CATALOG}, each card with its size, then Apps.`],
        [
          label('For ComfyUI users', '[data-home-tour="home-builds"]'),
          'For ComfyUI users: two ways to run.'
        ],
        [
          '[data-home-tour="local-build"]',
          'This computer · Set up: runs on the user’s GPU, works offline.'
        ]
      ],
      { action: 'Scan Home: search, the rows and two ways to run.' }
    ),
    decision(
      'where',
      'Where should it run?',
      'Comfy Cloud runs now, nothing to install. This computer needs a one-time setup.',
      '115:55',
      'home',
      [
        { label: 'This computer › Set up', to: 'onboarding/setup' },
        { label: 'Comfy Cloud: Flow 2 or 3', to: 'flow2/apps' }
      ],
      [
        [
          '[data-home-tour="home-builds"] .mbr-card:not([data-home-tour="local-build"])',
          'Comfy Cloud · Ready.'
        ],
        ['[data-home-tour="local-build"]', 'This computer · Set up.']
      ],
      { action: 'Pick This computer to set it up, or Comfy Cloud.' }
    ),
    step(
      'setup',
      '02',
      'Set up this computer',
      'One screen, checks already run. The user accepts the terms and clicks Install.',
      '115:90',
      {
        from: 'home',
        do: [{ click: '[data-home-tour="local-build"]' }, { until: re('^Detected') }]
      },
      [
        [re('^Detected'), 'The machine is detected (Apple M3 Max).'],
        [re('^Location'), 'Location, with the free space against what the install needs.'],
        [re('^I agree to the', -1), 'Install stays off until the terms are accepted.'],
        [
          { text: '^Install', in: 'button', match: 'regex', nth: -1 },
          'Install starts it and returns to Home.'
        ]
      ],
      { action: 'Tick “I agree” to install on this computer.' }
    ),
    step(
      'installing',
      '03',
      'Install runs in the background',
      'Home turns into the workflow-first Home. The new build’s tile in Builds shows the progress.',
      '115:113',
      {
        from: 'setup',
        do: [
          { click: '.mss-terms [role="checkbox"]' },
          { click: { text: '^Install', in: 'button', match: 'regex', nth: -1 } },
          { wait: 600 },
          { run: 'installAt', arg: '32' },
          { until: re('^Installing') }
        ]
      },
      [
        [label('Builds', ROW('builds')), 'Builds row.'],
        [re('^Installing ComfyUI'), '“Installing ComfyUI · 32%” on the My Local 1 tile.']
      ],
      { action: 'Keep browsing while the tile shows the install.' }
    ),
    step(
      'ready',
      '04',
      'Ready',
      'Install finishes and the tile turns Ready. My Local 1 is ready; templates now open on it.',
      '115:140',
      {
        from: 'installing',
        do: [{ run: 'finishInstall' }, { gone: re('^Installing'), timeout: 8000 }, { wait: 600 }]
      },
      [
        [label('Builds', ROW('builds')), 'Builds row.'],
        [text('My Local 1', -1), 'My Local 1 · Ready, with its version and folder.']
      ],
      {
        action: 'See My Local 1 turn Ready, then open a template.',
        at: text('My Local 1', -1),
        next: [
          { label: 'Opens a first template: Flow 3', to: 'flow3/explore' },
          { label: 'Runs on Comfy Cloud now: Flow 2', to: 'flow2/apps' }
        ]
      }
    )
  ]
}

const main: Track = {
  id: 'main',
  group: 'main',
  kicker: 'Simple',
  title: 'Main journey',
  purpose:
    'The whole product in twelve screens: try an App, start from a template, create and find your work.',
  figma: '119:2',
  steps: [
    step(
      'first',
      '01',
      'First launch',
      `Home for a new user: search, a ${CATALOG} row and an Apps row, nothing personal yet.`,
      '119:10',
      { q: '&view=overview&user=first&local=none' },
      [],
      {
        action: `Meet Home as a new user: search, ${CATALOG}, Apps.`,
        area: '1 · Get started and try an App',
        seeAlso: 'onboarding/home'
      }
    ),
    step(
      'home',
      '02',
      'Home',
      `One ${CATALOG} row, then Apps and Builds; each card shows its download size.`,
      '119:20',
      { q: '&view=overview' },
      [],
      {
        action: 'Browse the rows; each card shows its download size.',
        area: '1 · Get started and try an App',
        seeAlso: 'home/new'
      }
    ),
    step(
      'apps',
      '03',
      'Apps',
      'Ready-made apps with animated previews.',
      '119:30',
      { same: 'flow2/apps' },
      [],
      {
        action: 'Hover an app card to play its preview.',
        area: '1 · Get started and try an App',
        seeAlso: 'flow2/apps'
      }
    ),
    step(
      'app',
      '04',
      'An App',
      'Input, Run, result. Free on a local build, credits on Cloud.',
      '119:40',
      { same: 'flow2/app' },
      [],
      {
        action: 'Add an input and press Run.',
        area: '1 · Get started and try an App',
        seeAlso: 'flow2/app'
      }
    ),
    step(
      'explore',
      '05',
      CATALOG,
      'Filters by Model and Tasks; every card shows its download size.',
      '119:49',
      { same: 'flow3/explore' },
      [],
      {
        action: 'Open MOSS-Image: Text to Image.',
        area: '2 · Start from a template',
        seeAlso: 'flow3/explore'
      }
    ),
    step(
      'details',
      '06',
      'Template details',
      'Models, Inputs and Details, then one “Open on {build}” button.',
      '119:59',
      { same: 'flow3/details' },
      [],
      {
        action: 'Check the models, then open it on a build.',
        area: '2 · Start from a template',
        seeAlso: 'flow3/details'
      }
    ),
    step(
      'issues',
      '07',
      'Missing models in Issues',
      'It opens without downloading; Issues downloads what is missing in the background.',
      '119:69',
      { same: 'flow3/downloading' },
      [],
      {
        action: 'Follow the downloads in the title bar ring.',
        area: '2 · Start from a template',
        seeAlso: 'flow3/downloading'
      }
    ),
    step(
      'result',
      '08',
      'First result',
      'Run once the models are here; the result lands on the node and in Output.',
      '119:79',
      { same: 'flow3/result' },
      [],
      {
        action: 'See the first result land on the node.',
        area: '2 · Start from a template',
        seeAlso: 'flow3/result'
      }
    ),
    step(
      'create',
      '09',
      'Create',
      'One field: search workflows and apps, or ask the agent.',
      '119:88',
      { same: 'flow4/create' },
      [],
      {
        action: 'Search, or describe what to make.',
        area: '3 · Create and find your work',
        seeAlso: 'flow4/create'
      }
    ),
    step(
      'agent',
      '10',
      'The agent builds it',
      'A plan, nodes on the canvas, then Use this workflow.',
      '119:98',
      { same: 'flow4/ready' },
      [],
      {
        action: 'Review the plan, then press Use this workflow.',
        area: '3 · Create and find your work',
        seeAlso: 'flow4/ready'
      }
    ),
    step(
      'assets',
      '11',
      'My assets',
      'Every output of a build, by type, with search.',
      '119:108',
      { same: 'flow5/assets' },
      [],
      {
        action: 'Find a past output by type or search.',
        area: '3 · Create and find your work',
        seeAlso: 'flow5/assets'
      }
    ),
    step(
      'asset',
      '12',
      'Asset details',
      'How it was made: models, where it is saved, Open workflow.',
      '119:118',
      { same: 'flow5/asset' },
      [],
      {
        action: 'See how it was made, then open its workflow.',
        area: '3 · Create and find your work',
        seeAlso: 'flow5/asset'
      }
    )
  ]
}

const APP = '&view=app.p-remove-background'
const BUILD_PILL = '[aria-label^="Build: "]'

const flow2: Track = {
  id: 'flow2',
  group: 'flows',
  kicker: 'Flow 2',
  title: 'Start from an app',
  purpose:
    'Get a result from a ready-made app without touching a graph: free on a local build, or on Comfy Cloud for credits.',
  figma: '124:2',
  steps: [
    step(
      'apps',
      '01',
      'Apps',
      'Apps are ready-made use cases: an input, Run, a result. Each card plays a preview.',
      '124:42',
      { q: '&view=explore.apps', do: [{ hover: text('Remove Background') }] },
      [
        [button('Apps'), `Apps has its own sidebar entry, after ${CATALOG}.`],
        [text('Remove Background'), 'Each card is an app; hover plays its preview.'],
        [button('Filters'), 'Filters.'],
        ['input[placeholder^="Search"]', 'Search apps (Ctrl /).']
      ],
      { action: 'Hover an app card to play its preview.', at: text('Remove Background') }
    ),
    step(
      'app',
      '02',
      'App page',
      'Inputs on the left with an example already in; Inspiration and History on the right.',
      '124:93',
      { q: APP, do: [{ until: BUILD_PILL }] },
      [
        ['.mar-app-editor-source', 'Input image, with an example in; Replace to use your own.'],
        [text('Describe it'), 'Describe it (optional).'],
        [{ text: '^Run', in: 'button', match: 'regex' }, 'Run: Free on a local build.'],
        [BUILD_PILL, 'Build: the compact build menu (Video Lab here).'],
        [button('Inspiration'), 'Inspiration: six starting points. History: past runs.'],
        [button('Open in ComfyUI'), 'Open in ComfyUI shows the graph behind the app.']
      ],
      { action: 'Check the example input and the build.' }
    ),
    decision(
      'where',
      'Runs where?',
      'The build menu decides: a local build runs it free, Comfy Cloud runs it for credits.',
      '124:96',
      'app',
      [
        { label: 'Local build', to: 'flow2/running' },
        { label: 'Comfy Cloud', to: 'flow2/cloud' }
      ],
      [[BUILD_PILL, 'Build: Video Lab here, or Comfy Cloud.']],
      { action: 'Press Run on Video Lab, or switch to Comfy Cloud.' }
    ),
    step(
      'running',
      '03',
      'Running',
      'Run turns into Running and History opens with a live card.',
      '124:124',
      {
        from: 'app',
        do: [
          { click: { text: '^Run', in: 'button', match: 'regex' } },
          { wait: 1200 },
          { run: 'timeScale', arg: '40' },
          { wait: 600 }
        ]
      },
      [
        [button('Running'), 'Run → Running.'],
        [button('History'), 'History opens.'],
        [
          re('^(Saving the result|Running on|Starting|Queued)'),
          'The live card shows what it is doing and its progress.'
        ]
      ],
      { action: 'Watch the live card in History.' }
    ),
    step(
      'result',
      '04',
      'Result',
      'The result lands in History. Run again, or open the graph behind the app.',
      '124:152',
      {
        q: APP,
        do: [
          { until: BUILD_PILL },
          { click: { text: '^Run', in: 'button', match: 'regex' } },
          { wait: 600 },
          { gone: button('Running'), timeout: 30000 },
          { wait: 1200 }
        ]
      },
      [
        [text('Newest first'), 'History, newest first.'],
        [button('Open in ComfyUI'), 'Open in ComfyUI.'],
        ['.mar-app-editor-when', 'The new result.']
      ],
      {
        action: 'Find the result in History, newest first.',
        next: [{ label: 'Done: result in History and Assets' }]
      }
    ),
    step(
      'cloud',
      '05',
      'On Comfy Cloud',
      'Picking a cloud build in the menu: nothing to install, Run shows what it costs.',
      '124:180',
      { q: APP, do: [{ click: BUILD_PILL }, { click: MENU_ROW('Comfy Cloud') }, { wait: 600 }] },
      [
        [{ text: '^Run', in: 'button', match: 'regex' }, 'Run shows its cost in credits (4).'],
        [BUILD_PILL, 'Build: Cloud.']
      ],
      { action: 'See what Run costs on Comfy Cloud.', area: 'On Comfy Cloud' }
    ),
    decision(
      'signed',
      'Signed in?',
      'Signed in, it runs on Cloud straight away. Signed out, Run asks to sign in first.',
      '124:183',
      'cloud',
      [
        { label: 'No: sign in', to: 'flow2/signin' },
        { label: 'Yes: runs on Cloud (as 03–04)', to: 'flow2/running' }
      ],
      [[{ text: '^Run', in: 'button', match: 'regex' }, 'Run, on Comfy Cloud.']],
      { action: 'Press Run: signed out, it asks you to sign in.' }
    ),
    step(
      'signin',
      '06',
      'Sign in, in the browser',
      'Signed out, Run opens the browser to sign in and pick a workspace. Continue returns to the app.',
      '124:218',
      {
        q: `${APP}&account=out`,
        do: [
          { click: BUILD_PILL },
          { click: MENU_ROW('Comfy Cloud') },
          { wait: 600 },
          { click: { text: '^Run', in: 'button', match: 'regex' } },
          { until: text('Comfy Desktop wants access') }
        ]
      },
      [
        [text('Comfy Desktop wants access'), '“Comfy Desktop wants access” (cloud.comfy.org).'],
        [text('Design Team'), 'Pick the workspace whose credits pay for runs.'],
        [button('Continue'), 'Continue returns to Desktop and runs.'],
        [
          re('^We opened your browser'),
          'In the app: “We opened your browser”, with Copy link and Open again.'
        ]
      ],
      {
        action: 'Pick a workspace and press Continue.',
        area: 'On Comfy Cloud',
        next: [{ label: 'Back to the app: it runs (as 03–04)', to: 'flow2/running' }]
      }
    )
  ]
}

const MOSS = 'image_moss_image_t2i'
const MOSS_TITLE = 'MOSS-Image: Text to Image'

const flow3: Track = {
  id: 'flow3',
  group: 'flows',
  kicker: 'Flow 3',
  title: 'Start from a template',
  purpose:
    'Open a template on a local build that is missing its models: it opens straight away and Issues downloads what is missing.',
  figma: '107:2',
  steps: [
    step(
      'explore',
      '01',
      CATALOG,
      `${CATALOG} as a grid. Filters group Model and Tasks; applied filters show as chips.`,
      '107:45',
      {
        q: '&view=explore.workflows',
        do: [
          { click: button('Filters') },
          { hover: '[data-filter-sub="task"]' },
          { click: text('Text to Image', -1) },
          { key: 'Escape' },
          { key: 'Escape' },
          { hover: text(MOSS_TITLE) }
        ]
      },
      [
        [button('Filters'), 'Filters: Model and Tasks, each with counts.'],
        [re('filter applied'), '“1 filter applied · Clear all filters”, with a chip per filter.'],
        [text(MOSS_TITLE), 'Each card shows its download size; a card opens the details.'],
        [button(CATALOG), `${CATALOG} in the sidebar, Apps after it. Opens on Recommended.`]
      ],
      { action: 'Open MOSS-Image: Text to Image.' }
    ),
    step(
      'details',
      '02',
      'Template details',
      'Result or Graph on the left; Models, Inputs and Details on the right. One button opens it on a build.',
      '107:89',
      { from: 'explore', do: [{ click: text(MOSS_TITLE) }, { until: MODELS }] },
      [
        [MODELS, 'Models: each file with type, size and what uses it; Download all in the header.'],
        [INPUTS, 'Inputs as badges.'],
        [DETAILS, 'Details as key-value rows (license, tutorial).'],
        [OPEN_ON, '“Open on My Local 1”: opens without downloading first.'],
        [button('Graph'), 'Result | Graph preview, with the example outputs below.']
      ],
      { action: 'Open the build menu with the chevron.' }
    ),
    step(
      'build',
      '03',
      'Pick a build (optional)',
      'The chevron opens the compact build menu, the same one as Create’s. Here the user picks My Local 1.',
      '107:119',
      { from: 'details', do: [{ click: BUILD_BUTTON }, { until: '[role="menu"]' }] },
      [
        [
          MENU_ROW('Video Lab'),
          'Local builds without the models get an attention icon; hover says “Models missing”.'
        ],
        [MENU_ROW('Comfy Cloud'), 'Comfy Cloud and other cloud builds: nothing to download.'],
        [
          OPEN_ON,
          'The default build: last picked, else a running local with the models, else a local with them, else Cloud.'
        ]
      ],
      { action: 'Hover a build to see its state.' }
    ),
    decision(
      'where',
      'Cloud or this computer?',
      'On Comfy Cloud it opens with nothing to download and runs now. On My Local 1 the models are missing.',
      '107:122',
      'build',
      [
        { label: 'My Local 1', to: 'flow3/canvas' },
        { label: 'Comfy Cloud', note: 'Opens on Comfy Cloud: nothing to download, runs now.' }
      ],
      [[MENU_ROW('My Local 1'), 'My Local 1: the models are missing.']],
      { action: 'Pick My Local 1 to open it there.' }
    ),
    step(
      'canvas',
      '04',
      'Opens on the canvas',
      'ComfyUI starts on demand and the workflow opens straight away. A notice says what is missing.',
      '107:159',
      {
        from: 'build',
        do: [
          { click: MENU_ROW('My Local 1') },
          { wait: 500 },
          { click: { text: '^Open\\s*on My Local 1', in: 'button', match: 'regex' } },
          { until: button('See issues'), timeout: 25000 },
          { wait: 600 }
        ]
      },
      [
        [
          re('models? missing ·'),
          '“3 models missing · 22.2 GB” with See issues and Download 22.2 GB.'
        ],
        [
          re('missing models$'),
          'The node that needs them is outlined, “3 missing models” at its foot.'
        ],
        [button('See issues'), 'See issues opens the Issues panel.'],
        ['.mg-run', 'Run shows a warning until the models are here.']
      ],
      { action: 'Press See issues.' }
    ),
    step(
      'issues',
      '05',
      'Issues panel',
      'Everything blocking a run, in one panel: here, three missing models.',
      '107:196',
      { from: 'canvas', do: [{ click: button('See issues') }, { until: text('Setup required') }] },
      [
        [text('Setup required'), '“Setup required”: download 22.2 GB to run this workflow.'],
        [DOWNLOAD_ALL, 'Download all at once…'],
        [re('_vae\\.safetensors$'), '…or one model at a time; the target icon finds its node.'],
        [
          text('Run unlocks when every missing model is here.'),
          'Run unlocks when every missing model is here.'
        ]
      ],
      { action: 'Press Download to get all three models.' }
    ),
    step(
      'downloading',
      '06',
      'Downloading',
      'Each row shows its progress, with pause and cancel. The title bar shows the overall percent.',
      '107:226',
      { from: 'issues', do: [{ click: DOWNLOAD_ALL }, { until: RING }, { wait: 1800 }] },
      [
        [re('_fp8\\.safetensors$'), 'A model downloading; the next ones wait.'],
        [RING, 'Title bar: Downloads ring with the overall percent.'],
        [re('^Downloading model'), 'The node’s foot: “Downloading model · 10%”.']
      ],
      { action: 'Open the Downloads ring in the title bar.' }
    ),
    step(
      'downloads',
      '07',
      'Keep working',
      'The ring opens every download, from any screen. Nothing blocks the user meanwhile.',
      '107:256',
      { from: 'downloading', do: [{ click: RING }, { until: text('View all') }] },
      [
        [RING, 'The Downloads ring in the title bar.'],
        [text('Downloads'), 'Each file with speed and time left; pause or cancel.'],
        [text('View all'), 'View all opens Builds › Downloads.']
      ],
      { action: 'Keep working; downloads go on in the background.' }
    ),
    step(
      'ready',
      '08',
      'Ready to run',
      'Models finish and Issues says “No issues”. The workflow opens with its example inputs; a hint points at Run.',
      '107:297',
      {
        from: 'downloads',
        do: [
          { key: 'Escape' },
          { run: 'finishDownloads' },
          { until: text('No issues'), timeout: 20000 },
          { wait: 600 }
        ]
      },
      [
        [text('No issues'), 'Issues: “No issues · This workflow is ready to run.”'],
        [re('^Press Run to make your first'), '“Press Run to make your first image.”'],
        ['.mg-run', 'Run is enabled.'],
        ['[data-node] textarea', 'The example prompt is already filled in.']
      ],
      { action: 'Press Run to make your first image.', at: '.mg-run' }
    ),
    step(
      'result',
      '09',
      'First result',
      'The model runs on the local build; the image lands on the node and in Output.',
      '107:325',
      {
        from: 'ready',
        do: [
          { click: '[aria-label="Close issues"]' },
          { click: '.mg-run' },
          { wait: 2000 },
          { gone: re('^Running'), timeout: 40000 },
          { wait: 1200 }
        ]
      },
      [
        [text('Latest'), 'The result on the node, marked Latest.'],
        [button('Save to Assets'), 'Save to Assets keeps it in the library.'],
        ['[data-testid="downloads-trigger"]', 'The ring shows the downloads finished.']
      ],
      {
        action: 'Save the result to My assets, or run again.',
        next: [{ label: 'Done: first result on this computer' }]
      }
    ),
    step(
      'comfy',
      '02b',
      'Same panel inside ComfyUI',
      `ComfyUI › ${CATALOG} opens the same details panel, with the same Open on {build} button.`,
      '107:362',
      { q: `&view=comfy.local-1.templates.${MOSS}`, do: [{ until: MODELS, timeout: 20000 }] },
      [
        [has('.ctd-desk-back button', CATALOG), `← ${CATALOG} goes back to the grid.`],
        [MODELS, 'The same Models, Inputs and Details.'],
        [BUILD_BUTTON, 'Open on My Local 1, with the build menu.']
      ],
      { action: 'Open it on a build, the same as in Desktop.', area: 'Alternatives' }
    )
  ]
}

const CREATE = '&view=create'

const flow4: Track = {
  id: 'flow4',
  group: 'flows',
  kicker: 'Flow 4',
  title: 'Create',
  purpose:
    'Describe what to make: search opens the best match, the agent builds a workflow when nothing fits, or start blank.',
  figma: '108:2',
  steps: [
    step(
      'create',
      '01',
      'Create, in a new tab',
      'One field to search workflows and apps or ask the agent; native templates.',
      '108:44',
      { q: CREATE },
      [
        [CREATE_SEARCH, 'Search workflows and apps, or ask the agent (max 640 px wide).'],
        [text(CATALOG), `${CATALOG}: native only, with their download size.`],
        [text('New tab'), 'Create opens as a New tab.'],
        ['[data-create-close]', 'Close: lands on the empty canvas, dimmed behind until then.']
      ],
      { action: 'Type what you want to make.' }
    ),
    decision(
      'how',
      'Search, or start blank?',
      'Typing searches workflows and apps; with no strong match the agent builds it; the blank canvas link starts empty.',
      '108:47',
      'create',
      [
        { label: 'Types', to: 'flow4/results' },
        { label: 'No match', to: 'flow4/nomatch' },
        { label: 'Blank canvas', to: 'flow4/blank' }
      ],
      [[CREATE_SEARCH, 'Search workflows and apps, or ask the agent.']],
      { action: 'Type to search, or start with a blank canvas.' }
    ),
    step(
      'results',
      '02',
      'Search results',
      'Results update as the user types. A strong match leads, labelled Best match; Enter opens it.',
      '108:84',
      {
        from: 'create',
        do: [{ type: 'remove background', into: CREATE_SEARCH }, { until: text('Best match') }]
      },
      [
        [
          has('[role="option"]', 'Remove Background'),
          'The best match (here an app), then workflows with their size and needs.'
        ],
        [text('Best match'), '“Best match”, quiet, on the right, with one ↵ hint.'],
        [text('See all results'), 'See all results.'],
        [has('[role="option"]', 'Ask the agent'), 'Ask the agent, with the typed text.']
      ],
      { action: 'Press Enter to open the best match.' }
    ),
    step(
      'match',
      '03',
      'A workflow result opens its details',
      'A workflow result (here Image Upscale: SeedVR2) opens the details panel, on the build that has its model.',
      '108:112',
      {
        from: 'create',
        do: [
          { type: 'upscale an image', into: CREATE_SEARCH },
          { click: text('Image Upscale: SeedVR2') },
          { until: MODELS }
        ]
      },
      [
        [MODELS, 'Models: Installed.'],
        [INPUTS, 'Inputs: Image.'],
        [OPEN_ON, 'Open on the default build.']
      ],
      {
        action: 'Open it on the build that has its model.',
        at: OPEN_ON,
        next: [{ label: 'Opens on the canvas, ready to run (as Flow 3 · 04)', to: 'flow3/canvas' }]
      }
    ),
    step(
      'nomatch',
      '04',
      'No strong match',
      'Only weak matches: the agent row carries the typed request.',
      '108:140',
      {
        from: 'create',
        do: [
          { type: 'turn my sketch into a claymation video', into: CREATE_SEARCH },
          { until: text('SDR to HDR') }
        ]
      },
      [
        [text('SDR to HDR'), 'A weak match (an app, 19%).'],
        [has('[role="option"]', 'Ask the agent'), 'Ask the agent.']
      ],
      { action: 'Press Ask the agent to build it.', area: 'No strong match: the agent' }
    ),
    step(
      'building',
      '05',
      'The agent builds it',
      'The agent says its plan and checks off each step as nodes land on the canvas.',
      '108:161',
      {
        from: 'nomatch',
        do: [
          { click: has('[role="option"]', 'Ask the agent') },
          { until: 'aside.ca-agent' },
          { wait: 400 }
        ]
      },
      [
        ['aside.ca-agent .ca-agent-head', 'Agent panel.'],
        ['aside.ca-agent .ca-agent-log', 'Steps: photo input, prompt, MiniMax, wiring.']
      ],
      { action: 'Watch the agent check off each step.', area: 'No strong match: the agent' }
    ),
    step(
      'ready',
      '06',
      'Ready to use',
      'A summary of what it built and what it needs. Keep it, or ask for a change.',
      '108:198',
      {
        from: 'building',
        do: [{ until: button('Use this workflow'), timeout: 20000 }, { wait: 400 }]
      },
      [
        [
          re('^(Image to Video) · \\d+ nodes'),
          'Image to Video · 4 nodes · Needs 18.6 GB · ~4 min.'
        ],
        [button('Use this workflow'), 'Use this workflow, or Change something.'],
        ['input[placeholder^="Ask for a change"]', 'Ask for a change.'],
        [text('MiniMax'), 'Nodes wired on the canvas.']
      ],
      { action: 'Press Use this workflow.', area: 'No strong match: the agent' }
    ),
    step(
      'used',
      '07',
      'Use this workflow',
      'It opens the matching template’s details, on a build that has its model.',
      '108:219',
      {
        from: 'ready',
        do: [{ click: button('Use this workflow') }, { until: MODELS, timeout: 8000 }]
      },
      [
        [MODELS, 'Models: Installed on Video Lab.'],
        [OPEN_ON, 'Open on Video Lab.']
      ],
      {
        action: 'Open it on Video Lab.',
        at: OPEN_ON,
        area: 'No strong match: the agent',
        next: [{ label: 'Opens on the canvas (as Flow 3 · 04)', to: 'flow3/canvas' }]
      }
    ),
    step(
      'blank',
      '08',
      'Blank canvas',
      'An empty canvas: double-click to add a node, or ask the agent to build a workflow.',
      '108:245',
      {
        from: 'create',
        do: [
          { click: '[data-create-blank]' },
          { until: re('^Double-click to add a node'), timeout: 15000 }
        ]
      },
      [
        [re('^Double-click to add a node'), 'Double-click anywhere to add a node.'],
        ['.mg-run', 'Run.']
      ],
      {
        action: 'Double-click the canvas to add a node.',
        area: 'Start blank',
        next: [{ label: 'Done: builds it node by node' }]
      }
    )
  ]
}

const flow5: Track = {
  id: 'flow5',
  group: 'flows',
  kicker: 'Flow 5',
  title: 'Come back',
  purpose:
    'A returning user continues a workflow, finds a past output in My assets and opens the workflow behind it, or manages builds.',
  figma: '109:2',
  steps: [
    step(
      'home',
      '01',
      'Home, returning',
      `Returning users see a compact Recently used under the search, then ${CATALOG} and Apps.`,
      '109:35',
      { q: '&view=overview&homeUser=returning&m=8.7' },
      [
        [re('^Welcome'), 'Welcome back, with the search.'],
        [label('Recently used', ROW('recents')), 'Recently used: one click reopens a workflow.'],
        [label(CATALOG, ROW('workflows')), `${CATALOG}, then Apps and Builds.`]
      ],
      {
        action: 'Reopen a workflow from Recently used.',
        at: label('Recently used', ROW('recents'))
      }
    ),
    decision(
      'what',
      'Continue, or find an output?',
      'Continue a workflow, find a past output in My assets, or manage builds.',
      '109:38',
      'home',
      [
        { label: 'Continue', to: 'flow5/workflows' },
        { label: 'Find an output', to: 'flow5/assets' },
        { label: 'Manage builds', to: 'flow5/builds' }
      ],
      [[label('Recently used', ROW('recents')), 'Recently used.']],
      { action: 'Continue a workflow, find an output, or manage builds.' }
    ),
    step(
      'workflows',
      '02',
      OWN_WORKFLOWS_NAME,
      `My work › ${OWN_WORKFLOWS_NAME}: every saved workflow, wherever it lives.`,
      '109:82',
      { q: '&view=workflows&m=8.7' },
      [
        [button('Everywhere'), 'Everywhere ▾: This computer or Comfy Cloud, with counts.'],
        [button('Image'), 'Type tabs: All, Image, Video.'],
        [text('hero-shot-v4'), 'Cards like Recently used: state, where it runs, when.'],
        [button('Import'), 'Import (tonal; only the sidebar Create is white).'],
        ['input[placeholder^="Search"]', 'Search workflows (Ctrl /).']
      ],
      { action: 'Open hero-shot-v4.' }
    ),
    step(
      'reopened',
      '03',
      'Workflow reopened',
      'The workflow opens in its own tab, last results still on the nodes.',
      '109:117',
      {
        from: 'workflows',
        do: [{ click: text('hero-shot-v4') }, { until: '.mg-run', timeout: 15000 }, { wait: 800 }]
      },
      [
        [has('nav[aria-label="Tabs"] button', 'hero-shot-v4'), 'Its own tab.'],
        [text('Latest'), 'The last results are still on the nodes.'],
        [text('Latest', -1), 'Output keeps the latest image.'],
        ['.mg-run', 'Run again.']
      ],
      {
        action: 'Pick up where you left off and run again.',
        next: [{ label: 'Done: picks up where they left off' }]
      }
    ),
    step(
      'assets',
      '04',
      'My assets',
      'Every output of a build, by type. Same cards as the app; “No preview” when a file has none.',
      '109:159',
      { q: '&view=assets&m=8.7' },
      [
        [button('Video Lab'), 'Build ▾ (Video Lab), the compact build menu.'],
        [button('Images'), 'Type tabs: All, Images, Videos, 3D, Audio.'],
        ['input[placeholder^="Search"]', 'Search assets (Ctrl /).'],
        [text('neon_alley_dolly_00007.mp4'), 'Double-click an asset to open it.']
      ],
      { action: 'Double-click an asset to open it.', area: 'Find an output' }
    ),
    step(
      'asset',
      '05',
      'Asset details',
      'Aligned with the template panel: filename as the title, one meta line, shared Models rows.',
      '109:196',
      {
        from: 'assets',
        do: [{ dblclick: text('neon_alley_dolly_00007.mp4') }, { until: text('Saved in') }]
      },
      [
        [MODELS, 'Models: same rows as the template panel.'],
        [text('Saved in'), 'Saved in: build and folder, in one row.'],
        [button('Open workflow'), 'Open workflow.'],
        [{ css: '[aria-label="More"]', nth: -1 }, '⋯ menu: Open, Delete.']
      ],
      {
        action: 'Press Open workflow to see how it was made.',
        at: button('Open workflow'),
        area: 'Find an output',
        next: [{ label: 'Open workflow: back to 03', to: 'flow5/reopened' }]
      }
    ),
    step(
      'builds',
      '06',
      'My builds',
      'Library › My builds: every build on this computer and in the cloud, with its state.',
      '109:243',
      { q: '&view=environments&m=8.7' },
      [
        [button('New build'), 'New build (split, tonal).'],
        [button('This computer'), 'Tabs: All, This computer, Cloud.'],
        [text('My Local 1'), 'Local build: Ready, with Update.'],
        [text('Comfy Cloud'), 'Comfy Cloud: Always on.'],
        [text('Flux Sandbox'), 'A build in Error.']
      ],
      {
        action: 'Start, update or open a build.',
        area: 'Builds',
        next: [{ label: 'Done: starts, updates or opens a build' }]
      }
    )
  ]
}

interface CaseInit {
  id: string
  title: string
  action: string
  at?: Target
  figma: string
  area: string
  trigger: string
  can: string
  back: string
  state: StepState
  callouts: readonly Pin[]
  was?: string
}

const edgeCase = (c: CaseInit): Step =>
  step(c.id.toLowerCase(), c.id, c.title, `${c.trigger}. ${c.can}`, c.figma, c.state, c.callouts, {
    action: c.action,
    at: c.at,
    area: c.area,
    seeAlso: c.back,
    was: c.was
  })

const MODELS_OR_DETAILS: Target = re('^(Models|Inputs)$')
const tpl = (id: string, build: string, extra = '', more: readonly Action[] = []): StepState => ({
  q: `${TPL(id)}${extra}`,
  do: [{ until: MODELS_OR_DETAILS }, ...(build ? [pickBuild(build)] : []), ...more]
})

const NET = 'network'
const DISK = 'downloads'
const TSTATES = 'template'
const BUILDS = 'builds'
const MINE = 'mine'
const ASSETS = 'assets'
const SEARCH = 'search'

const AREAS: Area[] = [
  {
    id: NET,
    title: 'Network & account',
    figma: '110:3',
    intro: 'Offline, Cloud out of reach, and sign-in problems. Local builds keep working.'
  },
  {
    id: DISK,
    title: 'Downloads & disk',
    figma: '114:2',
    intro: 'Template details panel while models download, stop or don’t fit.'
  },
  {
    id: TSTATES,
    title: 'Template details states',
    figma: '111:2',
    intro: 'One template panel, every state a template can be in on the chosen build.'
  },
  {
    id: BUILDS,
    title: 'My builds',
    figma: '112:2',
    intro: 'Installing, starting and running a build: what happens when it can’t.'
  },
  {
    id: MINE,
    title: 'My workflows',
    figma: '112:175',
    intro: 'Opening the user’s own workflows when the build or models don’t match.'
  },
  {
    id: ASSETS,
    title: 'My assets',
    figma: '112:288',
    intro: 'My assets match the app: what shows when there is nothing, an error, or no preview.'
  },
  { id: SEARCH, title: 'Search', figma: '112:427', intro: 'Search with no good match.' }
]

const FAILED: readonly Pin[] = [
  [MODELS, 'Models: stopped.'],
  [re('stopped at'), '“Download stopped at 60%”.'],
  [button('Try again'), 'Try again.'],
  [OPEN_ON, 'Open on My Local 1.']
]

const edge: Track = {
  id: 'edge',
  group: 'edge',
  kicker: 'Edge cases',
  title: 'Edge cases',
  purpose: 'Every edge case by area: what triggers it, what the user sees and what they can do.',
  figma: '110:2',
  noun: 'cases',
  areas: AREAS,
  steps: [
    edgeCase({
      id: 'E1',
      title: 'Offline at first launch',
      action: 'Reconnect, then press Try again.',
      figma: '110:41',
      area: NET,
      trigger: 'No connection while setting up this computer',
      can: 'Sees why the install can’t start and tries again; it continues on its own when the connection comes back.',
      back: 'onboarding/setup',
      state: {
        q: '&edge=e1',
        do: [{ until: re('Installing needs a connection') }, { wait: 2500 }]
      },
      callouts: [
        [re('Installing needs a connection'), '“You’re offline. Installing needs a connection.”'],
        [button('Try again'), 'Try again.'],
        [text('Set up'), 'The two ways to run, still visible.']
      ]
    }),
    edgeCase({
      id: 'N1',
      title: 'Offline while browsing',
      action: `Press Try again, or open ${OWN_WORKFLOWS_NAME}.`,
      figma: '110:72',
      area: NET,
      was: 'Nov: E1 · Offline',
      trigger: `No connection on ${CATALOG}`,
      can: `Tries again, or goes to ${OWN_WORKFLOWS_NAME}: local workflows still open.`,
      back: 'flow3/explore',
      state: { q: '&net=offline&view=explore.workflows&m=8.7' },
      callouts: [
        [
          re(`^Can.t load\\s${CATALOG}`),
          `“Can’t load ${CATALOG.toLowerCase()}”: ${CATALOG.toLowerCase()} come from the internet.`
        ],
        [button('Try again'), 'Try again.']
      ]
    }),
    edgeCase({
      id: 'E12',
      title: 'Login fails',
      action: 'Press Try again to sign in.',
      figma: '110:109',
      area: NET,
      trigger: 'The browser sign-in is rejected',
      can: 'Tries again; everything local still works while signed out.',
      back: 'flow2/signin',
      state: { q: '&edge=e12', do: [{ until: re('^Couldn.t log in') }] },
      callouts: [
        [re('^Couldn.t log in'), '“Couldn’t log in” in the title bar.'],
        [button('Try again'), 'Try again.'],
        [text('Log in to Comfy'), 'Log in to Comfy stays in the sidebar.']
      ]
    }),
    edgeCase({
      id: 'E16',
      title: 'My Cloud workflow while offline',
      action: 'Try again once online, or open a local workflow.',
      figma: '110:146',
      area: NET,
      trigger: 'Opens terraces-i2v-cloud with no connection',
      can: 'Tries again once online, or opens a workflow saved on this computer.',
      back: 'flow5/workflows',
      state: { q: '&edge=e16&m=8.7', do: [{ until: re('needs a connection') }] },
      callouts: [
        [re('needs a connection'), '“Comfy Cloud needs a connection.”'],
        [button('Try again'), 'Try again.'],
        [text('terraces-i2v-cloud'), 'The Cloud workflow it tried to open.']
      ]
    }),
    edgeCase({
      id: 'W1',
      title: 'Can’t reach Comfy Cloud',
      action: 'Press Try again; local workflows still open.',
      figma: '110:176',
      area: NET,
      trigger: `${OWN_WORKFLOWS_NAME} can’t load the Cloud list`,
      can: 'Tries again; workflows on this computer still open from their build.',
      back: 'flow5/workflows',
      state: { q: '&pageState=error&view=workflows&m=8.7' },
      callouts: [
        [re('reach Comfy Cloud$'), '“Can’t reach Comfy Cloud”: Cloud workflows are out of reach.'],
        [button('Try again'), 'Try again.']
      ]
    }),
    edgeCase({
      id: 'D1',
      title: 'Downloading',
      action: 'Open it now, or keep browsing while it downloads.',
      figma: '114:40',
      area: DISK,
      trigger: 'Download all in the Models header',
      can: 'Opens it right away, or keeps browsing; progress is in the Downloads ring.',
      back: 'flow3/downloading',
      state: tpl(MOSS, 'My Local 1', '', [{ click: button('Download all') }, { wait: 2000 }]),
      callouts: [
        [MODELS, 'Models: “3 downloading · 22.2 GB”.'],
        [
          { css: '[role="dialog"] [data-model-row] .mar-model-end', nth: 0 },
          'A spinner on each model.'
        ],
        [OPEN_ON, 'Open on My Local 1: opens now, finishes on the canvas.']
      ]
    }),
    edgeCase({
      id: 'D2',
      title: 'Paused, then Resume',
      action: 'Resume the downloads, or open it now.',
      figma: '114:77',
      area: DISK,
      trigger: 'The user pauses it from the Downloads ring',
      can: 'Resumes from the panel or the ring, or opens it and finishes from the canvas.',
      back: 'flow3/downloads',
      state: tpl(MOSS, 'My Local 1', '', [
        { click: button('Download all') },
        { wait: 1500 },
        { key: 'Escape' },
        { wait: 600 },
        { click: '[aria-label$="in progress"]' },
        { click: '[aria-label^="Pause"]' },
        { click: '[aria-label^="Pause"]' },
        { click: '[aria-label^="Pause"]' },
        { key: 'Escape' },
        { wait: 400 },
        { click: text(MOSS_TITLE) },
        { until: MODELS }
      ]),
      callouts: [
        [MODELS, 'Models: “3 paused · 22.2 GB”.'],
        [re('paused', -1), 'Each model: Paused, with ▷ to resume.'],
        [OPEN_ON, 'Open on My Local 1: still opens; it finishes from the canvas.']
      ]
    }),
    edgeCase({
      id: 'D3',
      title: 'Slow download',
      action: 'Let it finish, or switch to Comfy Cloud.',
      figma: '114:108',
      area: DISK,
      was: 'Nov: E4 · Slow download',
      trigger: 'A slow connection',
      can: 'Opens it now and lets it finish, or picks Comfy Cloud in the build menu.',
      back: 'flow3/downloading',
      state: tpl(MOSS, 'My Local 1', '&download=slow', [
        { click: button('Download all') },
        { wait: 3000 },
        { key: 'Escape' },
        { wait: 600 },
        { click: '[aria-label$="in progress"]' },
        { until: text('View all') }
      ]),
      callouts: [
        [text('Downloads'), 'Downloads.'],
        [re('min left', 0), 'Each file with its speed and time left.']
      ]
    }),
    edgeCase({
      id: 'E2a',
      title: 'Download fails · signed out',
      action: 'Press Try again, or log in to use Cloud.',
      figma: '114:153',
      area: DISK,
      was: 'Nov: E2 · Download fails',
      trigger: 'The download stalls and fails, signed out',
      can: 'Tries again; Log in to Comfy in the sidebar offers Cloud instead.',
      back: 'flow3/issues',
      state: { q: '&edge=e2-out', do: [{ until: re('stopped at') }] },
      callouts: FAILED
    }),
    edgeCase({
      id: 'E2b',
      title: 'Download fails · no credits',
      action: 'Press Try again, or add credits for Cloud.',
      figma: '114:197',
      area: DISK,
      trigger: 'Fails while the workspace has 0 credits',
      can: 'Tries again; Cloud isn’t a way out until credits are added.',
      back: 'flow3/issues',
      state: { q: '&edge=e2-credits', do: [{ until: re('stopped at') }] },
      callouts: FAILED
    }),
    edgeCase({
      id: 'E2c',
      title: 'Download fails · local only',
      action: 'Press Try again, or pick another local build.',
      figma: '114:241',
      area: DISK,
      trigger: 'Fails on a workflow Cloud can’t run',
      can: 'Tries again, or picks another local build in the menu.',
      back: 'flow3/build',
      state: { q: '&edge=e2-pick', do: [{ until: re('stopped at') }] },
      callouts: FAILED
    }),
    edgeCase({
      id: 'E3',
      title: 'Disk full',
      action: 'Free up space and press Try again.',
      figma: '114:286',
      area: DISK,
      was: 'Nov: E3 · Disk full',
      trigger: 'The disk fills up mid-download',
      can: 'Frees space and tries again, or opens it on Comfy Cloud.',
      back: 'flow3/issues',
      state: { q: '&edge=e3', do: [{ until: re('disk space') }] },
      callouts: [
        [MODELS, 'Models: stopped.'],
        [re('disk space'), '“Not enough disk space”, with how much is free.'],
        [button('Try again'), 'Try again.'],
        [OPEN_ON, 'Open on My Local 1.']
      ]
    }),
    edgeCase({
      id: 'T1',
      title: 'Not enough disk space, before it starts',
      action: 'Press Use Comfy Cloud, or free up space.',
      figma: '114:323',
      area: DISK,
      trigger: 'Opens LTX-2.5 on My Local 1',
      can: 'Runs it on Cloud, or frees space and picks My Local 1 again.',
      back: 'flow3/build',
      state: tpl('video_ltx2_5_t2v', 'My Local 1'),
      callouts: [
        [MODELS, 'Models: 53.2 GB to download.'],
        [re('only ([\\d.]+) GB free'), '“Needs ~53.7 GB, only 18.4 GB free.”'],
        [
          has('[role="dialog"] button', 'Use Comfy Cloud'),
          'Use Comfy Cloud becomes the main button.'
        ]
      ]
    }),
    edgeCase({
      id: 'T2',
      title: 'Node packs missing',
      action: 'Open it, then install the packs with Manager.',
      figma: '111:40',
      area: TSTATES,
      trigger: 'Wan2.2 Animate on Video Lab',
      can: 'Opens it and installs the packs with Manager.',
      back: 'flow3/canvas',
      state: tpl('template_purz_wan22_animate_auto_character_replace', 'Video Lab'),
      callouts: [
        [MODELS, 'Models: Installed.'],
        [
          re('missing node packs'),
          '“2 missing node packs”: install them with Manager once it opens.'
        ],
        [OPEN_ON, 'Open on Video Lab.']
      ]
    }),
    edgeCase({
      id: 'T3',
      title: 'Needs a newer ComfyUI',
      action: 'Press Update and start.',
      figma: '111:77',
      area: TSTATES,
      trigger: 'Qwen Image 2.1 Edit on My Local 1',
      can: 'Updates and starts the build in one click, or picks another build.',
      back: 'flow3/canvas',
      state: tpl('image_qwen_image_2_1_image_edit', 'My Local 1'),
      callouts: [
        [MODELS, 'Models: Installed.'],
        [re('updates .+ to ComfyUI'), '“Updates My Local 1 to ComfyUI v0.38.0, then opens”.'],
        [{ text: '^Update and', in: '[role="dialog"] button', match: 'regex' }, 'Update and start.']
      ]
    }),
    edgeCase({
      id: 'T4',
      title: 'Models and node packs missing',
      action: 'Open it; Issues lists what is missing.',
      figma: '111:114',
      area: TSTATES,
      trigger: 'Lip Sync Video on Video Lab',
      can: 'Opens it; Issues lists the models and the packs.',
      back: 'flow3/issues',
      state: tpl('templates-wan2_1_infinitetalk_music', 'Video Lab'),
      callouts: [
        [MODELS, 'Models: 10.7 GB, Download all.'],
        [re('^Downloads [\\d.]+ GB once'), '“Downloads 10.7 GB once, then opens”.'],
        [OPEN_ON, 'Open on Video Lab.']
      ]
    }),
    edgeCase({
      id: 'T5',
      title: 'Memory warning',
      action: 'Open it anyway, or press Use Cloud.',
      figma: '111:158',
      area: TSTATES,
      trigger: 'MiniMax H3 Text to Video on Video Lab',
      can: 'Opens it anyway (smaller sizes help), or switches to Cloud.',
      back: 'flow3/canvas',
      state: tpl('video_minimax_h3_t2v', 'Video Lab'),
      callouts: [
        [MODELS, 'Models: Installed.'],
        [re('may run out'), '“36 of 48 GB memory · may run out”.'],
        [text('Use Cloud'), 'Use Cloud.'],
        [OPEN_ON, 'Open on Video Lab.']
      ]
    }),
    edgeCase({
      id: 'T6',
      title: 'Build needs a repair',
      action: 'Press Repair and start.',
      figma: '111:188',
      area: TSTATES,
      trigger: 'Krea-2 on My Local 1',
      can: 'Repairs and starts in one click; models and workflows are kept.',
      back: 'flow3/canvas',
      state: tpl('image_krea2_turbo_t2i', 'My Local 1'),
      callouts: [
        [
          re('Didn.t start last time'),
          '“Didn’t start last time”: repairs the Python environment, then opens.'
        ],
        [has('[role="dialog"] button', 'Repair and start'), 'Repair and start.']
      ]
    }),
    edgeCase({
      id: 'T7',
      title: 'Signed out · Cloud promo',
      action: 'Press Log in to Comfy Cloud.',
      figma: '111:226',
      area: TSTATES,
      was: 'Nov: E7 · Signed out',
      trigger: 'Nano Banana Pro, signed out',
      can: 'Logs in (free credits for new accounts), then opens it on Cloud.',
      back: 'flow2/signin',
      state: tpl('api_nano_banana_pro', 'Comfy Cloud', '&account=out'),
      callouts: [
        [MODELS, 'Models: a partner model, nothing to download.'],
        [
          re('need a Comfy account'),
          '“Partner models need a Comfy account. New accounts get free credits.”'
        ],
        [has('[role="dialog"] button', 'Log in to Comfy Cloud'), 'Log in to Comfy Cloud.']
      ]
    }),
    edgeCase({
      id: 'E11',
      title: 'No Cloud credits',
      action: 'Press Get credits.',
      figma: '111:263',
      area: TSTATES,
      trigger: 'Seedance 2.5 with 0 credits',
      can: 'Adds credits; it then opens on Comfy Cloud.',
      back: 'flow3/details',
      state: tpl('api_seedance2_5_i2v_1080p', 'Comfy Cloud', '&credits=out'),
      callouts: [
        [MODELS, 'Models: partner model on Cloud.'],
        [re('Out of credits'), '“Out of credits. Add credits to run it.”'],
        [has('[role="dialog"] button', 'Get credits'), 'Get credits.']
      ]
    }),
    edgeCase({
      id: 'T8',
      title: 'Needs a Cloud plan',
      action: 'Press See plans, or pick a local build.',
      figma: '111:300',
      area: TSTATES,
      trigger: 'LTX-2.3 Image Audio to Video on Cloud',
      can: 'Subscribes, or picks a local build in the menu.',
      back: 'flow3/build',
      state: tpl('video_ltx2_3_ia2v', 'Comfy Cloud'),
      callouts: [
        [MODELS, 'Models: nothing to download on Cloud.'],
        [re('free plan'), '“Your free plan can’t run workflows.”'],
        [has('[role="dialog"] button', 'See plans'), 'See plans.']
      ]
    }),
    edgeCase({
      id: 'T9',
      title: 'Partner model, Cloud only',
      action: 'Open it on Comfy Cloud.',
      figma: '111:330',
      area: TSTATES,
      trigger: 'Eleven v4 Text to Speech',
      can: 'Opens it on Cloud; local builds are disabled in the menu (B1).',
      back: 'flow3/build',
      state: tpl('api_elevenlabs_v4_text_to_speech', 'Comfy Cloud'),
      callouts: [
        [MODELS, 'Models: a partner model, nothing to download.'],
        [OPEN_ON, 'Open on Comfy Cloud: the only build that runs it.']
      ]
    }),
    edgeCase({
      id: 'T10',
      title: 'Model licence to accept',
      action: 'Open it; accept the licence in Issues.',
      figma: '111:367',
      area: TSTATES,
      trigger: 'FLUX.2 Dev on My Local 1',
      can: 'Opens it; Issues asks to accept the licence before the download.',
      back: 'flow3/issues',
      state: tpl('image_flux2', 'My Local 1'),
      callouts: [
        [MODELS, 'Models: 1 to download.'],
        [re('non-commercial'), 'Licence: FLUX.2 Dev non-commercial.'],
        [OPEN_ON, 'Open on My Local 1: opens now, the model downloads from the canvas.']
      ]
    }),
    edgeCase({
      id: 'T11',
      title: 'Input image missing',
      action: 'Open it, then pick an image in Load Image.',
      figma: '111:397',
      area: TSTATES,
      trigger: 'Remove Background (Qwen) on Video Lab',
      can: 'Opens it and picks an image in Load Image.',
      back: 'flow3/canvas',
      state: tpl('image_qwen_image_2_1_background_removal', 'Video Lab'),
      callouts: [
        [
          re('input folder'),
          '“portrait.png isn’t in this build’s input folder. Pick an image before you run it.”'
        ],
        [OPEN_ON, 'Open on Video Lab.']
      ]
    }),
    edgeCase({
      id: 'T12',
      title: 'Node pack not on Cloud',
      action: 'Press Pick another build.',
      figma: '111:427',
      area: TSTATES,
      trigger: 'Skin Enhancer + Upscaler on Comfy Cloud',
      can: 'Picks a local build that has the pack.',
      back: 'flow3/build',
      state: tpl('templates_hellorob_facegen_skindetail_upscale', 'Comfy Cloud'),
      callouts: [
        [re('node pack isn'), '“Its node pack isn’t on Cloud yet.”'],
        [has('[role="dialog"] button', 'Pick another build'), 'Pick another build.']
      ]
    }),
    edgeCase({
      id: 'T13',
      title: 'Offline',
      action: 'Reconnect, then press Try again.',
      figma: '111:457',
      area: TSTATES,
      trigger: 'ACE-Step on My Local 1, offline',
      can: 'Opens it now; the download waits for the connection.',
      back: 'flow3/canvas',
      state: tpl('audio_ace_step1_5_xl_turbo', 'My Local 1', '&net=offline'),
      callouts: [
        [re('re offline'), '“You’re offline. Downloads and Comfy Cloud need a connection.”'],
        [has('[role="dialog"] button', 'Try again'), 'Try again replaces Open.']
      ]
    }),
    edgeCase({
      id: 'B1',
      title: 'Build menu · disabled rows',
      action: 'Hover a disabled build to see why.',
      figma: '111:487',
      area: TSTATES,
      trigger: 'Open ▾ on a partner template',
      can: 'Picks a cloud build; the disabled rows say why on hover.',
      back: 'flow3/build',
      state: tpl('api_elevenlabs_v4_text_to_speech', '', '', [
        { click: BUILD_BUTTON },
        { until: '[role="menu"]' }
      ]),
      callouts: [
        [
          MENU_ROW('Video Lab'),
          'Local builds: disabled, attention icon; hover says “Partner model”.'
        ],
        [MENU_ROW('Comfy Cloud'), 'Cloud builds: available.']
      ]
    }),
    edgeCase({
      id: 'B2',
      title: 'Build menu · GPU not supported',
      action: 'Hover a local build, then pick Comfy Cloud.',
      figma: '111:517',
      area: TSTATES,
      trigger: 'Open ▾ on RTX Video Enhance (Mac)',
      can: 'Runs it on Cloud.',
      back: 'flow3/build',
      state: tpl('utility_nvidia_rtx_video_enhance', '', '', [
        { click: BUILD_BUTTON },
        { until: '[role="menu"]' }
      ]),
      callouts: [
        [MENU_ROW('Video Lab'), 'Local builds: disabled; hover says “Needs an NVIDIA GPU”.'],
        [MENU_ROW('Comfy Cloud'), 'Cloud builds: available.']
      ]
    }),
    edgeCase({
      id: 'E5',
      title: 'ComfyUI fails to start',
      action: 'Press Repair build, or copy the error report.',
      figma: '112:48',
      area: BUILDS,
      was: 'Nov: E5 · ComfyUI fails to start',
      trigger: 'A build fails to start twice',
      can: 'Repairs the build, copies the error report, or goes back to Home.',
      back: 'flow3/canvas',
      state: {
        q: '&edge=e5',
        do: [{ until: text('ComfyUI still could not start'), timeout: 25000 }]
      },
      callouts: [
        [text('ComfyUI still could not start'), '“ComfyUI still could not start” after Restart.'],
        [button('Restart ComfyUI'), 'Restart ComfyUI.'],
        [button('Repair build'), 'Repair build (keeps models, workflows, outputs).'],
        [re('Back to Home'), 'Back to Home, Copy error report, Open Terminal.']
      ]
    }),
    edgeCase({
      id: 'E6',
      title: 'Models not downloadable',
      action: 'Press See issues to see where to get it.',
      figma: '112:86',
      area: BUILDS,
      was: 'Nov: E6 · Missing models',
      trigger: 'Opens krea-street with a model that needs the user',
      can: 'Downloads what it can; Issues says where to get the other model.',
      back: 'flow3/issues',
      state: { q: '&edge=e6', do: [{ until: button('See issues'), timeout: 20000 }] },
      callouts: [
        [re('models? missing'), '“2 models missing”: one can’t download on its own.'],
        [re('missing models$'), 'The node that needs it.'],
        [button('See issues'), 'See issues.']
      ]
    }),
    edgeCase({
      id: 'E9',
      title: 'Install fails',
      action: 'Press Try again, or Use Cloud instead.',
      figma: '112:130',
      area: BUILDS,
      trigger: 'The install stops halfway',
      can: 'Tries again, copies the log, or runs on Cloud.',
      back: 'onboarding/setup',
      state: { q: '&edge=e9', do: [{ until: re('didn.t install') }, { wait: 2500 }] },
      callouts: [
        [re('didn.t install'), '“ComfyUI didn’t install” and why, in plain words.'],
        [re('^ERROR'), 'The log, with the error.'],
        [button('Try again'), 'Try again.'],
        [button('Use Cloud instead'), 'Use Cloud instead.']
      ]
    }),
    edgeCase({
      id: 'E10',
      title: 'Can’t run locally',
      action: 'Press Use Comfy Cloud, or Install anyway.',
      figma: '112:174',
      area: BUILDS,
      trigger: 'Set up on an Intel Mac',
      can: 'Uses Comfy Cloud, or installs anyway knowing it will be slow.',
      back: 'onboarding/setup',
      state: { q: '&edge=e10', do: [{ until: re('run models locally') }, { wait: 2500 }] },
      callouts: [
        [re('run models locally'), '“This Mac can’t run models locally.”'],
        [re('Intel processor'), 'Intel processor detected.'],
        [button('Use Comfy Cloud'), 'Use Comfy Cloud.'],
        [button('Install anyway'), 'Install anyway.']
      ]
    }),
    edgeCase({
      id: 'E13',
      title: 'Own workflow · missing models',
      action: 'Press See issues to download the model.',
      figma: '112:213',
      area: MINE,
      trigger: `Opens krea-street from ${OWN_WORKFLOWS_NAME}`,
      can: 'Downloads it from the notice or Issues; Run unlocks after.',
      back: 'flow3/issues',
      state: { q: '&edge=e13&m=8.7', do: [{ until: button('See issues'), timeout: 20000 }] },
      callouts: [
        [re('models? missing ·'), '“1 model missing · 11.9 GB”, with See issues and Download.'],
        [re('Missing model$'), 'The node that needs it.'],
        [button('See issues'), 'See issues.']
      ]
    }),
    edgeCase({
      id: 'E14',
      title: 'Own workflow · build removed',
      action: 'Pick another build to open it on.',
      figma: '112:250',
      area: MINE,
      trigger: 'Opens hero-shot-v4; its build is gone',
      can: 'Picks another build and opens it there.',
      back: 'flow5/reopened',
      state: { q: '&edge=e14&m=8.7', do: [{ until: re('^Open (hero-shot-v4) on') }] },
      callouts: [
        [re('^Open (hero-shot-v4) on'), '“Open hero-shot-v4 on”: pick another build.'],
        [re('no longer on this computer'), 'Why: the build it was saved in is gone.'],
        [label('Video Lab', '[role="dialog"]'), 'Every other build, with its version.']
      ]
    }),
    edgeCase({
      id: 'E15',
      title: 'Own workflow · needs newer ComfyUI',
      action: 'Update My Local 1, or open it on another build.',
      figma: '112:287',
      area: MINE,
      trigger: 'Opens hero-shot-v4 on an older build',
      can: 'Updates the build, or opens it on another one.',
      back: 'flow5/reopened',
      state: { q: '&edge=e15&m=8.7', do: [{ until: re('needs a newer ComfyUI') }] },
      callouts: [
        [
          re('needs a newer ComfyUI'),
          '“hero-shot-v4 needs a newer ComfyUI” (v0.38.0; My Local 1 has v0.37.4).'
        ],
        [{ text: '^Update (My Local 1)$', in: 'button', match: 'regex' }, 'Update My Local 1.'],
        [button('Open on another build'), 'Open on another build.']
      ]
    }),
    edgeCase({
      id: 'E17',
      title: 'A preview doesn’t load',
      action: 'Open the asset anyway; its file is fine.',
      figma: '112:320',
      area: ASSETS,
      was: 'Nov: E11 · A preview doesn’t load',
      trigger: 'Two assets whose preview fails',
      can: 'Opens the asset anyway; the file and its details are fine.',
      back: 'flow5/assets',
      state: { q: '&edge=e17', do: [{ until: text('No preview') }] },
      callouts: [
        [text('No preview', 0), 'Image: type, .png and “No preview”.'],
        [text('No preview', 1), 'Video: .mp4 and “No preview”.']
      ]
    }),
    edgeCase({
      id: 'A1',
      title: 'Couldn’t load assets',
      action: 'Check the output folder, then press Try again.',
      figma: '112:351',
      area: ASSETS,
      was: 'Nov: E9 · Assets can’t load',
      trigger: 'The build’s output folder is gone',
      can: 'Checks the folder and tries again, or picks another build.',
      back: 'flow5/assets',
      state: { q: '&pageState=error&view=assets' },
      callouts: [
        [re('^Couldn.t load assets'), '“Couldn’t load assets”: check the output folder.'],
        [button('Try again'), 'Try again.']
      ]
    }),
    edgeCase({
      id: 'A2',
      title: 'Nothing matches',
      action: 'Clear the search, or show all types.',
      figma: '112:389',
      area: ASSETS,
      was: 'Nov: E10 · Nothing matches in Assets',
      trigger: 'Search “zebra” on Videos',
      can: 'Clears the search or shows all types.',
      back: 'flow5/assets',
      state: {
        q: '&view=assets',
        do: [
          { click: button('Videos') },
          { type: 'zebra', into: 'input[placeholder^="Search assets"]' },
          { until: re('^Nothing matches') }
        ]
      },
      callouts: [
        [re('^Nothing matches'), '“Nothing matches”.'],
        [button('Clear search'), 'Clear search.'],
        [button('all types'), 'Show all types.']
      ]
    }),
    edgeCase({
      id: 'A3',
      title: 'Nothing made yet',
      action: 'Press Run a template, or upload files.',
      figma: '112:426',
      area: ASSETS,
      trigger: 'A build with no outputs',
      can: 'Runs a template, or uploads files.',
      back: 'flow3/explore',
      state: { q: '&pageState=empty&view=assets' },
      callouts: [
        [re('^Nothing made on'), '“Nothing made on Video Lab yet.”'],
        [button('Run a template'), 'Run a template.'],
        [button('Upload files'), 'Upload files.']
      ]
    }),
    edgeCase({
      id: 'S1',
      title: 'No strong match in Create',
      action: 'Press Ask the agent to build it.',
      figma: '112:459',
      area: SEARCH,
      was: 'Nov: E8 · No results',
      trigger: 'Type something no template does',
      can: 'Asks the agent to build it.',
      back: 'flow4/nomatch',
      state: { same: 'flow4/nomatch' },
      callouts: [
        [text('SDR to HDR'), 'A weak match only (19%).'],
        [has('[role="option"]', 'Ask the agent'), 'Ask the agent, with the typed request.']
      ]
    }),
    edgeCase({
      id: 'S2',
      title: `No results in ${CATALOG}`,
      action: 'Clear the search or the filters.',
      figma: '112:482',
      area: SEARCH,
      trigger: `Search “zebra” in ${CATALOG}`,
      can: 'Clears the search or filters.',
      back: 'flow3/explore',
      state: {
        q: '&view=explore.workflows',
        do: [
          { type: 'zebra', into: `input[placeholder^="Search ${CATALOG.toLowerCase()}"]` },
          { until: re('^(No |Nothing)') }
        ]
      },
      callouts: [[re('^(No |Nothing)'), 'No results for the search.']]
    })
  ]
}

const home: Track = {
  id: 'home',
  group: 'reference',
  kicker: 'Home',
  title: 'Home · New vs returning',
  purpose: `Workflow-first Home: one curated ${CATALOG} row and Apps for new users, a compact Recently used first for returning ones.`,
  figma: '105:2',
  steps: [
    step(
      'new',
      '01',
      'New user',
      `Workflow-first Home. No personal sections yet: search, then ${CATALOG} (set in CCC) and Apps.`,
      '116:60',
      { q: '&view=overview&homeUser=new' },
      [
        [re('^Welcome'), '“Welcome, Pablo. Let’s create!” No Recently used yet.'],
        [HOME_SEARCH, 'Search workflows and apps, or ask the agent.'],
        [
          label(CATALOG, ROW('workflows')),
          `${CATALOG}: 3 new models, then small recommended ones, each with its size. See all opens the page.`
        ],
        [label('Apps', ROW('apps')), 'Apps, its own row.'],
        [label('Builds', ROW('builds')), 'Builds, with + to add one.']
      ],
      { action: `Search, or browse ${CATALOG} and Apps.` }
    ),
    step(
      'returning',
      '02',
      'Returning user',
      'The same rows, with a compact Recently used first. One click reopens a workflow.',
      '116:116',
      { q: '&view=overview&homeUser=returning&m=8.7' },
      [
        [re('^Welcome'), '“Welcome back, Pablo.”'],
        [
          label('Recently used', ROW('recents')),
          'Recently used: the last workflows, where they run and when.'
        ],
        [label(CATALOG, ROW('workflows')), `${CATALOG}.`],
        [label('Apps', ROW('apps')), 'Apps.'],
        [label('Builds', ROW('builds')), 'Builds.']
      ],
      {
        action: 'Reopen a workflow from Recently used.',
        at: label('Recently used', ROW('recents'))
      }
    ),
    step(
      'search',
      '03',
      'Search from Home',
      'The same search as Create. The top result says Best match, with one ↵ hint.',
      '116:144',
      {
        q: '&view=overview&homeUser=new',
        do: [
          { type: 'remove background', into: 'input[placeholder^="Search workflows and apps"]' },
          { until: text('Best match') }
        ]
      },
      [
        [text('Best match'), '“Best match”, quiet, on the right, with one ↵ hint.'],
        [text('See all results'), 'See all results.'],
        [has('[role="option"]', 'Ask the agent'), 'Ask the agent.']
      ],
      { action: 'Press Enter to open the best match.' }
    ),
    step(
      'collection',
      '04',
      `See all opens ${CATALOG}`,
      `“See all” on the ${CATALOG} row opens the ${CATALOG} page; Newest and Popular are its sorts.`,
      '116:165',
      {
        q: '&view=overview&homeUser=new',
        do: [{ click: label('See all', ROW('workflows')) }, { until: button('Filters') }]
      },
      [
        ['[aria-label="Layout"]', 'Layout menu: sort by Recommended, Popular or Newest.'],
        [button('Filters'), 'Filters, with Collection: New models, Trending, Popular.']
      ],
      { action: 'Filter the page by collection or sort it.' }
    )
  ]
}

const cccTrack: Track = {
  id: 'ccc',
  group: 'reference',
  kicker: 'CCC',
  title: 'CCC · Home workflows (mock)',
  purpose:
    'Comfy Control Center mock: where the Home rows are curated, then Home as a new user sees it.',
  figma: '105:3',
  steps: [
    step(
      'workflows',
      '01',
      'CCC › Home workflows',
      `Mock for reference: the lists behind Home’s ${CATALOG} row and the Recommended sort. Native workflows only.`,
      '116:221',
      { q: '&view=ccc.workflows' },
      [
        [button('Trending'), 'Lists: New models (first 3 on Home), Trending (next 4), Popular.'],
        [
          'section.ccc-panel[aria-label^="Add to"] .ccc-panel-head',
          'Add to New models: search native workflows.'
        ],
        [button('Preview Home'), 'Preview Home.'],
        [button('Reset'), 'Reset.']
      ],
      { action: 'Edit the rows, then press Preview Home.' }
    ),
    step(
      'preview',
      '02',
      'Preview Home',
      'Back in the prototype, Home as a new user sees it, with the rows just edited.',
      '116:228',
      { from: 'workflows', do: [{ click: button('Preview Home') }, { wait: 1200 }] },
      [],
      { action: 'See the edited rows as a new user sees them.', at: re('^Welcome') }
    )
  ]
}

const WAN = 'video_wan2_2_14B_i2v'

const details: Track = {
  id: 'details',
  group: 'reference',
  kicker: 'Workflow details',
  title: 'Workflow details · Dec 1',
  purpose:
    'The template details panel: before and after, its states, and how it lines up with Asset details.',
  figma: '83:2',
  steps: [
    step(
      'after',
      '01',
      'Before → After',
      'Same template (Wan 2.2 14B Image to Video) on Flux Sandbox: models missing, low memory. This is the after.',
      '85:6',
      { ...tpl(WAN, 'Flux Sandbox') },
      [
        [MODELS, 'Models: count, then state · total size. “Installed” shows in green.'],
        [INPUTS, 'Inputs as compact badges: a type icon and the name.'],
        [DETAILS, 'Details as key-value rows (License, Tutorial), like Assets.'],
        [re('may run out'), 'The memory warning is one line, with Use Cloud next to it.'],
        [OPEN_ON, '“Open on {build}”; the chevron opens the same build menu as Apps and Assets.']
      ],
      { action: 'Compare Models, Inputs and Details.' }
    ),
    step(
      'installed',
      '02',
      'States · Installed',
      'Video Lab. All models installed: a check on each row, “Installed · 28.6 GB” in green in the header.',
      '85:110',
      tpl(WAN, 'Video Lab'),
      [
        [MODELS, '“Installed · 28.6 GB” in green.'],
        [OPEN_ON, 'Open on Video Lab.']
      ],
      { action: 'Open it on Video Lab; nothing to download.', at: OPEN_ON }
    ),
    step(
      'cloud',
      '02',
      'States · Comfy Cloud',
      'Nothing to download. “Open on Comfy Cloud”.',
      '85:110',
      tpl(WAN, 'Comfy Cloud'),
      [
        [MODELS, 'Models: nothing to download.'],
        [OPEN_ON, 'Open on Comfy Cloud.']
      ],
      { action: 'Open it on Comfy Cloud.', at: OPEN_ON }
    ),
    step(
      'menu',
      '02',
      'States · Build menu',
      'The Open chevron opens the shared build menu.',
      '85:110',
      { from: 'after', do: [{ click: BUILD_BUTTON }, { until: '[role="menu"]' }] },
      [[{ css: '[role="menu"]' }, 'The shared build menu, with a state on each build.']],
      { action: 'Pick a build from the shared menu.' }
    ),
    step(
      'aligned',
      '03',
      'Aligned with Asset detail',
      'The template panel uses the same pieces as the Asset detail panel: Models rows, section headers, key-value details.',
      '85:144',
      { same: 'flow5/asset' },
      [
        [MODELS, 'Same Models row component and section headers.'],
        [text('Saved in'), 'Details as key-value rows in the same style.'],
        [
          text('neon_alley_dolly_00007.mp4', -1),
          'The name is the title, with one meta line under it.'
        ]
      ],
      { action: 'Compare it with the template panel.' }
    )
  ]
}

const inspectTrack: Track = {
  id: 'inspect',
  group: 'reference',
  kicker: 'How to use the prototype',
  title: 'Inspect',
  purpose:
    'Tap any outlined part of the prototype to see and change its options, without the Playground.',
  figma: '125:2',
  steps: [
    step(
      'hint',
      '01',
      'First-time hint',
      'On the first visit a hint points at the sliders icon. It goes away once the menu opens.',
      '125:21',
      { q: '&view=overview', do: [{ run: 'inspectHint' }, { until: '[data-ins-hint]' }] },
      [['[data-ins-hint]', '“Tap Inspect, then any outlined part to see its options.”']],
      { action: 'Click the sliders icon to open the menu.', at: '[data-proto-entry]' }
    ),
    step(
      'menu',
      '02',
      'Entry menu',
      'Inspect comes first; Playground is the classic panel with every option.',
      '125:51',
      {
        q: '&view=overview',
        do: [{ click: '[data-proto-entry]' }, { until: '[data-proto-entry-item]' }]
      },
      [
        ['[data-proto-entry]', 'The sliders icon in the title bar.'],
        ['[data-proto-entry-item="inspect"]', 'Inspect · Tap a part, see its options (I).'],
        ['[data-proto-entry-item="playground"]', 'Playground · Every option in one panel (⌘.).']
      ],
      { action: 'Pick Inspect to turn it on.', at: '[data-proto-entry-item="inspect"]' }
    ),
    step(
      'bar',
      '03',
      'Inspect bar',
      'Inspect · click an outlined part · Esc to exit, then the context, Changes and Exit.',
      '125:101',
      {
        q: '&view=overview&homeUser=returning',
        do: [{ run: 'inspectOn' }, { until: '[data-ins-bar]' }]
      },
      [
        ['.ins-bar-title', 'Inspect is on.'],
        ['.ins-bar-tip', '“click an outlined part · Esc to exit”.'],
        [
          '[data-ins-context]',
          'Context summary: M3 · Dark · Online · Returning · Signed in (opens Context).'
        ],
        ['[data-ins-changes]', 'Changes (n): options off their default (opens Changes).'],
        ['[data-ins-exit]', 'Exit.']
      ],
      { action: 'Click an outlined part to see its options.' }
    ),
    step(
      'hover',
      '04',
      'Template details · 29',
      'Hover over the template details panel: an outline, and a chip with its name and number of options.',
      '125:124',
      {
        q: TPL(MOSS),
        do: [
          { until: MODELS },
          { run: 'inspectOn' },
          { wait: 300 },
          { hover: MODELS },
          { until: '[data-ins-chip]' }
        ]
      },
      [
        ['[data-ins-chip]', 'Chip: the part’s name and its number of options.'],
        ['[data-ins-outline]', 'Outline around the part under the pointer.']
      ],
      { action: 'Hover a part to see its name and options.' }
    ),
    step(
      'row',
      '05',
      'Recently used row · 2',
      'The same on any part: a Home row, the sidebar, a card, a menu.',
      '125:138',
      {
        q: '&view=overview&homeUser=returning&m=8.7',
        do: [
          { run: 'inspectOn' },
          { wait: 300 },
          { hover: '[data-home-section="recents"]' },
          { until: '[data-ins-chip]' }
        ]
      },
      [['[data-ins-chip]', 'Chip and outline on the Recently used row.']],
      { action: 'Hover any part: a row, a card, a menu.' }
    ),
    step(
      'card',
      '06',
      'Card: Design and State',
      'Template details: its options, grouped. Picking an option applies it live.',
      '125:184',
      {
        q: TPL(MOSS),
        do: [
          { until: MODELS },
          { run: 'inspectOn' },
          { wait: 300 },
          { click: MODELS },
          { until: '[data-ins-card]' }
        ]
      },
      [
        ['.ins-card-head', 'Title and the number of options; a dot sits on a changed row.'],
        [
          '[data-ins-card] section[aria-label="Design"]',
          'Design: how the part looks (Template details, Workflow details).'
        ],
        [
          '[data-ins-card] section[aria-label="State"]',
          'State: what the app is going through (Model download, Connection, Account, Credits).'
        ],
        ['[data-ins-reset-part]', 'Reset this part.'],
        ['[data-ins-copy]', 'Copy link: a share link to exactly this state.']
      ],
      { action: 'Pick an option to apply it live.' }
    ),
    step(
      'cases',
      '07',
      'Card: Edge cases',
      'Build menu: the menu stays open while its card is open.',
      '125:221',
      {
        q: '&view=overview',
        do: [
          { click: '[aria-label="Choose the build to open"]' },
          { until: '[role="menu"]' },
          { run: 'inspectOn' },
          { wait: 300 },
          { click: { part: 'build-menu' } },
          { until: '[data-ins-card]' }
        ]
      },
      [
        [{ part: 'build-menu' }, 'The part stays open while you inspect it.'],
        ['[data-ins-card] section[aria-label="State"]', 'State: Build start, Account.'],
        [
          '[data-ins-card] section[aria-label="Edge cases"]',
          'Edge cases, each with Show case →: it opens the case and keeps Inspect on.'
        ],
        ['[data-ins-copy]', 'Reset this part · Copy link.']
      ],
      { action: 'Press Show case to open an edge case.' }
    ),
    step(
      'changes',
      '08',
      'Changes',
      'Every option off its default, with its value. Reset one, Reset all, or copy the link.',
      '125:267',
      {
        q: '&net=offline&pageState=loading',
        do: [
          { run: 'inspectOn' },
          { click: '[data-ins-changes]' },
          { until: '[data-ins-pop="changes"]' }
        ]
      },
      [
        ['[data-ins-changes]', 'Changes (2) in the bar.'],
        ['[data-ins-pop="changes"] .ins-changes', 'Each changed option and its value.'],
        [{ css: '[data-ins-pop="changes"] [aria-label^="Reset "]' }, 'Reset one.'],
        ['[data-ins-reset-all]', 'Reset all.'],
        [{ css: '[data-ins-pop="changes"] .ins-card-foot button', nth: -1 }, 'Copy link.']
      ],
      { action: 'Reset one change, or Reset all.' }
    ),
    step(
      'context',
      '09',
      'Context',
      'Settings that apply everywhere, not to one part.',
      '125:318',
      {
        q: '&view=overview',
        do: [
          { run: 'inspectOn' },
          { click: '[data-ins-context]' },
          { until: '[data-ins-pop="context"]' }
        ]
      },
      [
        ['[data-ins-context]', 'The context summary in the bar.'],
        ['[data-ins-key="version"]', 'Version: M1, M2, M3, other versions.'],
        ['[data-ins-key="theme"]', 'Theme.'],
        ['[data-ins-key="connection"]', 'Connection, User, Account.'],
        ['[data-ins-key="credits"]', 'Credits.'],
        [
          '[data-ins-pop="context"] section[aria-label="Edge cases"]',
          'Edge cases (E1, E9, E10, E12) and More options.'
        ]
      ],
      { action: 'Pick a version, a theme or a user.' }
    )
  ]
}

export const TRACKS: readonly Track[] = [
  onboarding,
  main,
  flow2,
  flow3,
  flow4,
  flow5,
  edge,
  home,
  cccTrack,
  details,
  inspectTrack
]

export const GROUPS: readonly { id: Track['group']; title: string; figma: string }[] = [
  { id: 'onboarding', title: 'Onboarding', figma: '115:2' },
  { id: 'main', title: 'Main journey', figma: '119:2' },
  { id: 'flows', title: 'Flows', figma: '121:2' },
  { id: 'edge', title: 'Edge cases', figma: '119:169' },
  { id: 'reference', title: 'Reference', figma: '105:2' }
]

export const trackById = (id: string): Track | undefined => TRACKS.find((t) => t.id === id)

export interface IndexSection {
  id: 'journeys' | 'edge' | 'reference'
  title: string
  tracks: readonly string[]
}

export const INDEX_SECTIONS: readonly IndexSection[] = [
  {
    id: 'journeys',
    title: 'Journeys',
    tracks: ['main', 'onboarding', 'flow2', 'flow3', 'flow4', 'flow5']
  },
  { id: 'edge', title: 'Edge cases', tracks: ['edge'] },
  { id: 'reference', title: 'Reference', tracks: ['home', 'ccc', 'details', 'inspect'] }
]

export const OVERVIEW_TRACK = 'main'

export function nextTrack(id: string): Track | undefined {
  const section = INDEX_SECTIONS.find((s) => s.tracks.includes(id))
  const list = section?.tracks ?? []
  const next = list[list.indexOf(id) + 1]
  return next ? trackById(next) : undefined
}

export interface StepRef {
  track: Track
  index: number
  step: Step
  key: string
}

export function stepRef(key: string): StepRef | undefined {
  const [trackId = '', stepId = ''] = key.split('/')
  const track = trackById(trackId)
  const index = track?.steps.findIndex((s) => s.id === stepId) ?? -1
  const step = track?.steps[index]
  return track && step ? { track, index, step, key: `${track.id}/${step.id}` } : undefined
}

export const keyOf = (track: Track, index: number): string =>
  `${track.id}/${track.steps[index]?.id ?? ''}`

const absolute = (track: Track, ref: string): string =>
  ref.includes('/') ? ref : `${track.id}/${ref}`

export function stateKey(key: string): string {
  const ref = stepRef(key)
  if (!ref) return key
  const s = ref.step.state
  if (s.same) return stateKey(absolute(ref.track, s.same))
  if (s.from && !s.do?.length && !s.q) return stateKey(absolute(ref.track, s.from))
  return ref.key
}

export function chainOf(key: string): StepRef[] {
  const ref = stepRef(stateKey(key))
  if (!ref) return []
  const s = ref.step.state
  if (s.q !== undefined || !s.from) return [ref]
  return [...chainOf(absolute(ref.track, s.from)), ref]
}

export const rootQuery = (key: string): string => chainOf(key)[0]?.step.state.q ?? ''

export function actionsAfter(key: string, applied: string): readonly Action[] | null {
  const chain = chainOf(key)
  const at = chain.findIndex((r) => r.key === stateKey(applied))
  if (at < 0) return null
  return chain.slice(at + 1).flatMap((r) => r.step.state.do ?? [])
}

export const allActions = (key: string): readonly Action[] =>
  chainOf(key).flatMap((r) => r.step.state.do ?? [])

export const resolveRef = (track: Track, ref: string): string => absolute(track, ref)
