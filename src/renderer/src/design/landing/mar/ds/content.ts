import { NAMES } from './names'

/**
 * What each page says around its live examples (DsApp.vue's template):
 * when to use it, the rules that matter, its tokens (read live in the
 * frame, kit/SpecsTable.vue) and a minimal snippet. Decisions only.
 */
export interface Token {
  /** A CSS variable (`--x`) or a CSS property of `selector`. */
  name: string
  use: string
  selector?: string
}

export interface Prop {
  name: string
  type: string
  default?: string
  use: string
}

export interface Content {
  /** Which section and cell make the large example (default: the first). */
  hero?: [number, number]
  /** The example's width when it isn't its own (rows, bars: the column). */
  heroWidth?: string
  when?: string[]
  whenNot?: string[]
  /** At most five. */
  rules?: string[]
  tokens?: Token[]
  /** HTML measured for tokens when the hero doesn't hold the element. */
  probe?: string
  snippet?: string
  props?: Prop[]
  /** Its Playground spec (mar/ds/play.ts), for props and usage. */
  play?: string
  /** Do / Don't pairs, drawn live in pages/DoDont.vue by `id`. */
  pairs?: { id: string; do: string; dont: string }[]
  usedIn?: string[]
  open?: string[]
  parts?: string[]
}

const fg = (n: string, use: string): Token => ({ name: n, use })

export const CONTENT: Record<string, Content> = {
  buttons: {
    pairs: [
      { id: 'primary', do: 'One primary per surface.', dont: 'Two primaries compete.' },
      {
        id: 'centred',
        do: 'A full-width button centres its label, the icon before it.',
        dont: 'A label starting at the left: that’s a menu row.'
      },
      { id: 'square', do: 'An icon button hovers square (radius 8).', dont: 'A round hover.' }
    ],
    when: ['An action on this surface.', 'Ghost for rows, toolbars and icon-only actions.'],
    whenNot: ['Going to another page: a nav row or a link.', 'Picking one of a few options: tabs.'],
    rules: [
      'Primary is white, never blue: one per screen. Stand out with the white primary, order and size, not colour.',
      'Labels are centred in every full-width button, an icon before the label. Only menu rows and pickers start at the left.',
      'Icon buttons hover square (radius 8), never a circle, and have a tooltip.',
      'One tool per header: + when you can add, ⋯ when there’s more; no + beside a ⋯ that has Add.',
      'Destructive only for what can’t be undone, and muted. Pressed scales to 0.98.'
    ],
    tokens: [
      { name: 'height', selector: 'button', use: 'md; sm 28, lg 36' },
      { name: 'border-radius', selector: 'button', use: '--radius-control' },
      { name: 'padding-inline', selector: 'button', use: 'md' },
      { name: 'font-size', selector: 'button', use: '--text-sm' },
      fg('--color-inverted-background', 'Primary fill'),
      fg('--color-border-focus', 'Focus ring, 2px')
    ],
    play: 'button'
  },
  tooltip: {
    pairs: [
      { id: 'tip', do: 'Name an icon-only button.', dont: 'Repeat a label already on screen.' }
    ],
    when: ['Naming an icon-only control.', 'Saying why something is disabled.'],
    whenNot: ['Text already on screen.', 'Help longer than a line or two: a popover.'],
    rules: [
      'A small glass label, 8px corners (dark in dark mode, light in light).',
      'Wraps at 256px.',
      'Fades in over 160ms; never moves.'
    ],
    probe: '<div class="mar-tip">Open in Cloud</div>',
    tokens: [
      { name: 'padding', selector: '.mar-tip', use: '' },
      { name: 'border-radius', selector: '.mar-tip', use: '' },
      { name: 'font-size', selector: '.mar-tip', use: '' },
      { name: 'backdrop-filter', selector: '.mar-tip', use: 'Glass · tooltip' },
      { name: 'background-color', selector: '.mar-tip', use: '' }
    ],
    play: 'tooltip'
  },
  status: {
    pairs: [{ id: 'run', do: 'Production’s run states.', dont: 'Percentages on items.' }],
    when: ['The state of a run, build or item, next to its name or on its picture.'],
    whenNot: ['Progress percentages: they live in the queue.', 'Decoration or categories.'],
    rules: [
      'Running spins, Queued a clock, Completed a check, Failed an octagon, Unsaved a hollow dot.',
      'Colour means status; nothing else is coloured.',
      'On a picture: dark glass in both themes, bottom left on a card.'
    ],
    tokens: [
      { name: 'height', selector: '.mar-status', use: '' },
      { name: 'padding', selector: '.mar-status', use: '' },
      { name: 'border-radius', selector: '.mar-status', use: '' },
      { name: 'font-size', selector: '.mar-status', use: '' },
      fg('--color-status-running', 'Running'),
      fg('--color-status-danger', 'Failed, over a limit'),
      fg('--color-media-overlay', 'Chip on a picture')
    ],
    play: 'status'
  },
  tables: {
    heroWidth: '100%',
    when: ['A list people compare across: builds, workflows, assets, members, usage.'],
    whenNot: [
      'Builds (Build card) or templates (Workflow card).',
      'Any other table style: there is only this one.'
    ],
    rules: [
      'Head: 12px medium, sentence case, lightly tracked; sticky, filled only once it sticks.',
      'One grid for head and rows (--mar-grid): a header always sits over its cells.',
      'Rows 48px, inset hairlines, no zebra; hover and selected fill the row and hide its lines.',
      'Numbers right-aligned in tabular figures; the last column ends on the right.',
      'A two-line name: other cells sit on its first line (rows with selects or switches centre). Tags share the state chip’s shape.'
    ],
    tokens: [
      { name: 'height', selector: '.mar-table-head', use: 'Head' },
      { name: 'font-size', selector: '.mar-table-head', use: 'Head' },
      { name: 'min-height', selector: '.mar-table-row', use: 'Row' },
      { name: 'padding-inline', selector: '.mar-table-row', use: 'Row' },
      { name: 'column-gap', selector: '.mar-table-row', use: 'Columns' },
      { name: 'font-size', selector: '.mar-table-cell', use: 'Cell' },
      fg('--color-subtle-foreground', 'Head, sub line, quiet cells'),
      fg('--color-muted-foreground', 'Cells')
    ],
    snippet: `<div class="mar-table" style="--mar-grid: 32px minmax(0, 1fr) 120px 88px">
  <div class="mar-table-head">
    <span style="grid-column: span 2">Build</span><span>Runs on</span><span>Version</span>
  </div>
  <div class="mar-table-row" tabindex="0">
    <span class="is-center"><InstanceGlyph /></span>
    <span class="mar-table-name">
      <span class="mar-table-title">My Local 1</span><span class="mar-table-sub">On this computer</span>
    </span>
    <span class="mar-table-cell">This computer</span>
    <span class="mar-table-cell">v0.37.4</span>
  </div>
</div>
<!-- Pages of items: <div class="mar-table is-items" style="--mar-cols: …"> + MarItem layout="list" -->`
  },
  items: {
    heroWidth: '280px',
    pairs: [{ id: 'hover', do: 'Hover lightens the surface.', dont: 'The card grows on hover.' }],
    when: ['One thing in a page of items, as a card or a list row.'],
    whenNot: [`A workflow template (${NAMES.catalogOne} card).`, 'A build (Build card).'],
    rules: [
      'Single click opens; hover lightens the surface and shows ⋯, the card never grows.',
      'No picture yet: the canvas’s dot grid and the kind’s icon.',
      `Where a page can select (${NAMES.own}, M4), the check shows on hover and a bar of actions rises at the foot.`
    ],
    usedIn: ['Assets (cards).', `Builds and ${NAMES.own} (M4) as list rows.`],
    tokens: [
      { name: 'border-radius', selector: '.mar-item', use: '--radius-card' },
      { name: 'padding', selector: '.mar-item', use: 'Grid' },
      { name: 'background-color', selector: '.mar-item', use: 'Solid surface' },
      { name: 'transition', selector: '.mar-item', use: 'Hover' }
    ],
    play: 'item'
  },
  menus: {
    pairs: [
      { id: 'one', do: 'A menu for several choices.', dont: 'A menu with one option.' },
      {
        id: 'ask',
        do: 'Ask inside the menu: it turns into the question.',
        dont: 'A box in the page to confirm.'
      },
      {
        id: 'red',
        do: 'The red line last, under a divider.',
        dont: 'A red line among the others.'
      }
    ],
    when: ['A list of actions or choices that opens from a trigger.'],
    whenNot: ['One option: a button or plain text.', 'Two or three always-visible choices: tabs.'],
    rules: [
      'One family: radius 14 around 6 of padding, items at 8, a step lighter than the page; it grows from its trigger in 180ms. The prototype draws it in smoked glass; Desktop ships the solid popover look until every menu moves together.',
      'A menu of groups is rows with values: the uppercase name, what’s picked, a chevron. One level, one submenu open at a time.',
      'A single choice fills the picked row; Desktop also puts a check at its end (UI-RULES).',
      'Red lines last, under a divider. One that asks first turns the menu into the question.',
      'A summary (workspace, credits) on a raised panel at the top.'
    ],
    probe:
      '<div role="menu" data-state="open"><div role="menuitem">Open in Cloud</div><div role="menuitem">Duplicate</div></div>',
    tokens: [
      { name: 'border-radius', selector: "[role='menu']", use: '--mar-menu-radius' },
      { name: 'padding', selector: "[role='menu']", use: '--mar-menu-pad' },
      { name: 'backdrop-filter', selector: "[role='menu']", use: 'Glass · menu' },
      { name: 'background-color', selector: "[role='menu']", use: '' },
      { name: 'box-shadow', selector: "[role='menu']", use: 'Ring and drop' }
    ]
  },
  'tabs-filters': {
    heroWidth: '100%',
    pairs: [
      { id: 'corner', do: 'Controls share one corner.', dont: 'Fully rounded controls.' },
      {
        id: 'chips',
        do: 'The Filters field and its badge say what’s on.',
        dont: 'A row of filter chips under the toolbar.'
      }
    ],
    when: ['Narrowing a page: its scopes as tabs; Filters, search and Layout on the right.'],
    whenNot: ['Moving between pages: the sidebar.', 'Settings: a select or a switch.'],
    rules: [
      'Tabs left (where a page has scopes); Filters, search and Layout grouped right, Layout last. All share one corner.',
      'No filter chips: the Filters menu and its badge say what’s on; Clear filters (⌘⌫) is its last line.',
      'Sort lives in the Layout menu (Size, Sort by), not a select of its own.'
    ],
    parts: ['tabs', 'form-controls', 'menus'],
    tokens: [
      fg('--mar-tab-radius', 'Track and controls'),
      fg('--mar-tab-item-radius', 'What sits in a track')
    ],
    usedIn: [`Assets, Builds, ${NAMES.catalog}, Apps, ${NAMES.own} (M4).`]
  },
  empty: {
    heroWidth: '100%',
    pairs: [{ id: 'one', do: 'One action fills it.', dont: 'A row of competing actions.' }],
    when: ['A place with nothing in it yet, no results, or an error.'],
    whenNot: ['A loading state: skeletons in the content’s shape.'],
    rules: [
      'The place’s icon on a small round badge, a title, one line. No pictures.',
      'At most one action, the one that fills it; none when there is nothing to do.',
      'No results and errors use the same layout; an error retries.'
    ],
    play: 'empty',
    usedIn: [
      'Empty tabs and pages (Assets, Builds), no results, couldn’t load; production’s EmptyState.'
    ],
    open: [
      'The prototype’s full-page empty states (MarPage: Assets, Workflows in M4) still draw three fanned pictures over the badge; production and this reference do not.'
    ]
  },
  'title-bar': {
    heroWidth: '100%',
    pairs: [
      {
        id: 'named',
        do: 'A tab named after its workflow.',
        dont: 'A tab named after its build.'
      }
    ],
    when: ['The window’s top: Home, the open tabs, the app’s icons.'],
    rules: [
      'Home is an icon tab, hidden while Home is in front; then one tab per open workflow, the New tab and each app.',
      'A tab is named after its workflow, never its build; its icon says where it runs and carries its state (download ring, starting, failed, ready).',
      'A build window names its build next to Home, muted, with its place icon: text, not a control (Comfy-Desktop#2509).'
    ],
    tokens: [
      fg('--color-titlebar-background', 'Bar'),
      fg('--color-secondary-background-hover', 'Tab in front'),
      fg('--color-muted-foreground', 'Tabs at rest, build name')
    ],
    usedIn: ['Every window: Home, a workflow’s tab, the New tab, an app.'],
    open: ['Production names the Home tab with text (“Home”); the prototype draws it as an icon.'],
    parts: ['buttons', 'tooltip', 'icons']
  },
  sidebar: {
    heroWidth: '300px',
    when: ['Moving between the app’s pages and builds.'],
    rules: [
      `Home, ${NAMES.catalog} and Apps; then the ${NAMES.myWork} caption with Assets and Builds, Builds keeping its list of builds. M4 adds ${NAMES.own} (your own) first in the group.`,
      'Rows of 32, 14px (text-sm), 15px icons; the current page and hover fill the row a step lighter.',
      'Collapsed to the rail, the caption becomes a thin line so no icon moves; every row keeps a tooltip.'
    ],
    usedIn: ['The Home window, on every page.'],
    open: [
      `Names follow one place, catalogName in mar/shell/sidebarSections.ts: the catalog is ${NAMES.catalog}, your own are ${NAMES.own} (M4).`
    ],
    parts: ['buttons', 'split-button', 'tooltip', 'menus-summary']
  },
  search: {
    heroWidth: '100%',
    when: ['Finding a workflow or an app to start from, on Home or in Create.'],
    whenNot: ['Narrowing one page: its own search field in the toolbar.'],
    rules: [
      'Results as you type, after a short pause; the first one is highlighted, so Enter opens it.',
      'Rows: picture, name, what it is and what it needs. Grouped under small uppercase headers, the best match on top.',
      'The footer: See all results on the left, Ask the agent on the right. Never empty: with no match, Ask the agent, a blank canvas and Browse all templates.'
    ],
    tokens: [
      { name: 'border-radius', selector: '.hsd', use: 'Results panel' },
      { name: 'padding', selector: '.hsd', use: 'Panel padding' },
      { name: 'backdrop-filter', selector: '.hsd', use: 'Menu glass' },
      { name: 'min-height', selector: '.hsd-row', use: 'Result row' },
      { name: 'min-height', selector: '.hsd-all', use: 'Footer row' }
    ],
    usedIn: ['Home, under the greeting.', 'Create (the New tab), under the title.'],
    open: ['Recent (your own workflows) in the results is M4.'],
    parts: ['form-controls', 'menus', 'icons']
  },
  icons: {
    pairs: [
      { id: 'workflow', do: 'Production’s workflow icon.', dont: 'A look-alike from Lucide.' }
    ],
    when: ['Where production has the concept, its icon.'],
    whenNot: ['Inventing a new glyph for a known concept.'],
    rules: [
      'Workflow: the Comfy graph icon. App: panels-top-left.',
      'Agent: a chat with a corner sparkle. Credits: coins in gold.',
      'Lucide for the rest.'
    ]
  },
  toast: {
    heroWidth: '100%',
    when: ['Something changed state on the page you stay on: Restored, Stopped, a build updated.'],
    whenNot: [
      'After a redirect: the page you land on shows the change.',
      'Opening things, or a pick in a picker.',
      'Repeating what the screen already says.'
    ],
    rules: [
      'Only when you stay on the page and something changes state.',
      'Top right, under the title bar; one at a time.',
      'Undo when it can be undone.',
      'Glass in its tone, no border.'
    ]
  },
  'asset-view': {
    rules: [
      'The picture fits the stage; zoomed, it fills it up to its rounded edges, never a box inside it.',
      'Zoom bottom right in the menu glass; the percentage opens the slider and its shortcuts.',
      'The details are a panel a step lighter, 14px corners, no stroke, no shadow.',
      'More (⋯) and × at the top right by the name; the foot keeps Show in Finder (primary) and Open workflow.',
      'A file name wraps only after _, -, . or /, two lines at most, the full name on hover.'
    ]
  },
  'media-badge': {
    heroWidth: '320px',
    pairs: [
      {
        id: 'badge',
        do: 'A badge that tells something: a video’s length.',
        dont: 'A badge on a plain image.'
      }
    ],
    when: ['A video’s length, or what a tile is, over its picture.'],
    whenNot: ['A plain image in Assets: the picture says it.', 'A run’s state: Status chips.'],
    rules: [
      'Bottom left, 8px in: the light dark glass pill (rgb(14 14 16 / 0.28), blur 14px).',
      'A video: its icon and length, counting while it plays on hover; the bar along the bottom scrubs.'
    ],
    tokens: [
      { name: 'height', selector: '.mar-asset-len', use: 'Pill' },
      { name: 'padding', selector: '.mar-asset-len', use: '' },
      { name: 'border-radius', selector: '.mar-asset-len', use: '' },
      { name: 'background-color', selector: '.mar-asset-len', use: 'Glass over pictures' },
      { name: 'backdrop-filter', selector: '.mar-asset-len', use: '' }
    ]
  },
  'file-tile': {
    heroWidth: '240px',
    when: ['A file with no picture of its own: sound, 3D, text, data.'],
    whenNot: ['Anything with a picture: its picture.', 'An output still running: Status chips.'],
    rules: [
      'It draws its kind: the kind’s icon or a hint of what is inside, and the extension, on a soft tile.',
      'Hue and strength are fixed per kind and mixed into the theme, so a wall of files sits at one level.',
      'The same on Desktop and in ComfyUI.',
      'Small tiles (a list row) keep the wash and the icon.'
    ]
  },
  create: {
    heroWidth: '100%',
    when: ['Starting something new, from the sidebar’s Create or a new tab.'],
    rules: [
      'Create opens a New tab, for every user.',
      'Blank canvas is a quiet link under the search, never a card or a button; Esc does the same.',
      'Recent searches drop down from the focused, empty field.'
    ],
    usedIn: ['The New tab.'],
    open: ['The Recents row (your own workflows) is M4.'],
    parts: ['search', 'workflow-card']
  },
  'workflow-card': {
    heroWidth: '100%',
    pairs: [
      {
        id: 'crown',
        do: 'The crown alone, top left, on what costs credits.',
        dont: 'A crown on a free workflow, or in the arrow’s corner.'
      }
    ],
    when: [`A workflow template in a grid: the ${NAMES.catalog} page, ComfyUI’s Templates dialog.`],
    whenNot: ['Your own recent work (Home’s Recently used, M4).', 'A file in Assets (Items).'],
    rules: [
      'The whole card opens Workflow details; it never grows: the picture zooms 4% inside, the arrow fades in.',
      'Name, then one line: what it makes · the model. A local one shows its download size on the right.',
      'Premium (runs with credits): the crown, top left, icon only. Free ones get nothing.'
    ],
    tokens: [
      { name: 'border-radius', selector: '.mar-rt', use: '--radius-card' },
      { name: 'font-size', selector: '.mar-rt-name', use: 'Name' },
      { name: 'font-size', selector: '.mar-rt-meta', use: 'Make · model' },
      { name: 'width', selector: '.mar-crown', use: 'Crown square' },
      { name: 'color', selector: '.mar-crown', use: 'Credits gold' },
      { name: 'backdrop-filter', selector: '.mar-crown', use: 'Glass over pictures' }
    ],
    usedIn: [
      `The ${NAMES.catalog} page (M3, M4).`,
      'ComfyUI’s Templates dialog.',
      'Home’s rows use the same picture with the name and size only.'
    ],
    parts: ['icons', 'tooltip']
  },
  'build-card': {
    heroWidth: '100%',
    when: ['A build, on Home’s Builds row and on the Builds page.'],
    rules: [
      'No buttons: the whole card is the action (start, open, view logs); the hover hint says which.',
      'State on top, the name, one line; an update waiting is a grey note. Everything else in ⋯ (and right-click).',
      'One height in every state; progress is the bar along the bottom.'
    ],
    tokens: [
      { name: 'height', selector: '.mbr-card', use: 'Card' },
      { name: 'border-radius', selector: '.mbr-card', use: '' },
      { name: 'font-size', selector: '.mbr-name', use: 'Name' },
      { name: 'font-size', selector: '.mbr-meta', use: 'Line' }
    ],
    usedIn: ['Home › Builds (up to three, New build last while there is room).', 'Builds page.'],
    parts: ['menus', 'status', 'tooltip']
  },
  'split-button': {
    when: ['One main action with a few close relatives: New build, Open on a build, Create.'],
    whenNot: ['Nothing to pick: a plain button.', 'Several equal actions: a menu.'],
    rules: [
      'Main half px-12, no arrow in the label; chevron half 30px, a full-height divider; each half hovers on its own.',
      'The menu opens 6px below (above at a foot), never narrower than the button; the build menu is exactly its width.',
      'One primary per surface; a card whose page has its primary elsewhere uses the secondary tone.'
    ],
    tokens: [
      { name: 'height', selector: '.mar-split-main', use: 'Both halves' },
      { name: 'padding-inline', selector: '.mar-split-main', use: 'Main half' },
      { name: 'width', selector: '.mar-split-more', use: 'Chevron half' },
      { name: 'border-radius', selector: '.mar-split-main', use: '--radius-control' },
      fg('--color-inverted-background', 'Primary fill')
    ],
    usedIn: ['Sidebar › Create.', 'Builds › New build.', 'Workflow details › Open on a build.'],
    parts: ['buttons', 'menus', 'tooltip']
  },
  'template-modal': {
    heroWidth: '100%',
    rules: [
      'One panel in both places: the Workflow details modal and ComfyUI’s Templates dialog.',
      'Readiness lives here, never on cards: each model’s state and action on its row; Download all when more than one is missing.',
      'One status line above Open when needed (offline, signed out, a problem); info lines are muted, amber only for real problems.'
    ],
    usedIn: ['Workflow cards, search results and Home’s rows open it.', 'ComfyUI › Templates.'],
    parts: ['split-button', 'buttons', 'tooltip', 'status']
  },
  tabs: {
    heroWidth: '100%',
    when: ['Switching a page’s scope or type: All, This computer, Cloud; Images, Videos.'],
    whenNot: ['Moving between pages: the sidebar.', 'A setting: a select or a switch.'],
    rules: [
      'One tab control everywhere (MarSeg); the pill slides to the pick.',
      'Every tab always shows, empty or not; an empty one says what lands there.',
      'No counts on tabs, and none beside the page title.'
    ],
    tokens: [
      fg('--mar-tab-radius', 'Track'),
      fg('--mar-tab-item-radius', 'Pill and tabs'),
      { name: 'height', selector: '.mar-pseg-btn', use: 'Tab' },
      { name: 'padding', selector: '.mar-pseg', use: 'Track' }
    ],
    play: 'tabs',
    usedIn: ['Assets (type), Builds (where), the Filters bar on every page with scopes.']
  },
  'form-controls': {
    when: ['Typing a name or a value, picking one of a few, turning a setting on.'],
    whenNot: [
      'Searching Home or Create: Search.',
      'More than about seven options, or options with pictures: a menu.'
    ],
    rules: [
      'One shell for every field: 32px, the control corner, a 6% fill; focus is a ring on the shell.',
      'A switch acts at once; a checkbox picks, or agrees before a button runs.',
      'A select’s pick fills its row in the list.'
    ],
    tokens: [
      fg('--radius-control', 'Field corner'),
      fg('--color-secondary-background', 'Field fill'),
      fg('--color-border-focus', 'Focus ring')
    ],
    usedIn: [
      'Dialogs (New build, rename), Settings, build settings.',
      'Page toolbars (the search field).'
    ]
  }
}
