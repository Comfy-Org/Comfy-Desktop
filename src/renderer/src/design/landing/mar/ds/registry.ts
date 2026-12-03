import { defineAsyncComponent, defineComponent, h, type Component } from 'vue'
import { NAMES } from './names'

/**
 * The pages, in nav order. `source` is where the component lives (paths
 * from `src/renderer/src/design/landing/`); `use` is when to reach for it.
 * A page without a component is drawn by the app itself (About).
 */
export interface DsPage {
  id: string
  label: string
  group: string
  title: string
  source?: string
  use?: string
  component?: Component
  /** Foundations: docs under Details, and a Code tab (top level). */
  doc?: Component
  code?: Component
  /** Controls for every frame, above them (pages/MotionBar.vue). */
  bar?: Component
  /** A page drawn by itself, without theme frames (the Playground). */
  custom?: Component
}

/** Where a page sits in the nav, in this order. */
export const GROUPS = ['', 'Foundations', 'Atoms', 'Molecules', 'Organisms', 'Pages'] as const

const lazy = (load: () => Promise<{ default: Component }>): Component => defineAsyncComponent(load)

/** A page of items in its four Page states (pages/LibraryPage.vue). */
const library = (page: string): Component =>
  defineAsyncComponent(async () => {
    const { default: LibraryPage } = await import('./pages/LibraryPage.vue')
    return defineComponent(() => () => h(LibraryPage, { page }))
  })

/** Materials · Blur's docs, by tab (pages/MaterialsDoc.vue). */
const part = (which: 'details' | 'code'): Component =>
  defineAsyncComponent(async () => {
    const { default: MaterialsDoc } = await import('./pages/MaterialsDoc.vue')
    return defineComponent(() => () => h(MaterialsDoc, { part: which }))
  })

/** Colour, Type and Radius (pages/FoundationTokens.vue). */
const tokens = (kind: 'colour' | 'type' | 'radius'): Component =>
  defineAsyncComponent(async () => {
    const { default: FoundationTokens } = await import('./pages/FoundationTokens.vue')
    return defineComponent(() => () => h(FoundationTokens, { kind }))
  })

const LIBRARY: { page: string; label: string; source: string; use: string }[] = [
  {
    page: 'hub-workflows',
    label: NAMES.catalog,
    source: 'mar/explore/MarExplore.vue (hub-workflows), mar/explore/ExploreTileGrid.vue',
    use: 'The workflow templates: cards in rows of 3 then 4, Filters, search and Layout in the header.'
  },
  {
    page: 'hub-apps',
    label: 'Apps',
    source: 'mar/explore/MarExplore.vue (hub-apps)',
    use: 'Apps to run without the graph, the same grid as the workflows.'
  },
  {
    page: 'assets',
    label: 'Assets',
    source: 'mar/pages/MarAssetsPage.vue',
    use: 'Every output and upload on the picked build, runs in flight first.'
  },
  {
    page: 'environments',
    label: 'Builds',
    source: 'mar/pages/MarBuildsPage.vue',
    use: 'Every build, local and Cloud, as cards: state, name, one line; New build in the header.'
  },
  {
    page: 'workflows',
    label: `${NAMES.own} (M4)`,
    source: 'mar/pages/MarWorkflowsPage.vue',
    use: 'M4 only, and open: your own saved workflows, where each runs and when it last ran.'
  },
  {
    page: 'settings',
    label: 'Settings',
    source: 'mar/pages/MarSettingsPage.vue',
    use: 'Desktop settings, opened from the workspace menu.'
  }
]

const LIBRARY_IDS: Record<string, string> = {
  'hub-workflows': 'lib-hub-workflows',
  'hub-apps': 'lib-apps'
}

export const PAGES: DsPage[] = [
  { id: 'about', label: 'About', group: '', title: 'Comfy Desktop · Design system' },
  {
    id: 'rules',
    label: 'UI rules',
    group: '',
    title: 'UI rules',
    source: 'mar/UI-RULES.md',
    use: 'The rules every screen follows, as written: the file itself, so it never drifts.',
    component: lazy(() => import('./pages/RulesPage.vue'))
  },
  {
    id: 'colour',
    label: 'Colour',
    group: 'Foundations',
    title: 'Colour',
    source:
      'ui/tokens.css (light: ui/looks/light.css; the New UI overrides in mar/shell/marShell.css)',
    use: 'Grey scale UI; colour only for status and progress.',
    component: tokens('colour')
  },
  {
    id: 'type',
    label: 'Type',
    group: 'Foundations',
    title: 'Type',
    source: 'ui/tokens.css',
    use: 'Today: Desktop’s own sizes (13px for body). Proposed, pending confirmation: the design system’s scale (12, 14, 16…), no 13px, never text-[Npx].',
    component: tokens('type')
  },
  {
    id: 'radius',
    label: 'Radius',
    group: 'Foundations',
    title: 'Radius',
    source: 'ui/tokens.css, mar/uiTuner.ts (Corners)',
    use: 'Soft corners; inner = outer − padding.',
    component: tokens('radius')
  },
  {
    id: 'theme-playground',
    label: 'Theme playground',
    group: 'Foundations',
    title: 'Theme playground',
    source: 'ComfyUI_frontend packages/design-system/src/css/_palette.css, theme.css',
    use: 'Its own page, full screen: tokens for dark and light, edited on the real New Home and ComfyUI.',
    custom: lazy(() => import('./pages/ThemePlaygroundLink.vue'))
  },
  {
    id: 'materials-blur',
    label: 'Materials · Blur',
    group: 'Foundations',
    title: 'Materials · Blur',
    source:
      'mar/menus/layers.css, mar/shell/marShell.css, mar/create/looks/HomeSearchDrop.vue, mar/templateModal/templateModal.css, mar/pages/ (MarStatus, MarItem, MarSelectBar), ui/tokens.css',
    use: 'How blur is used, level by level, so it can be built exactly: the values, who uses them, the rules and the CSS.',
    component: lazy(() => import('./pages/MaterialsPage.vue')),
    doc: part('details'),
    code: part('code')
  },
  {
    id: 'surfaces',
    label: 'Surfaces',
    group: 'Foundations',
    title: 'Surfaces',
    source:
      'mar/assets/AssetDetail.vue (.mad-side), mar/graph/MarGraph.vue (.mg-assets-nav), mar/shell/MarSidebar.vue, mar/templateModal/templateModal.css, mar/menus/layers.css',
    use: 'What separates things: space and a fill, never a line. Panels a step lighter, sidebars that float, text in a box, glass only over pictures.',
    component: lazy(() => import('./pages/SurfacesPage.vue'))
  },
  {
    id: 'motion',
    label: 'Motion',
    group: 'Foundations',
    title: 'Motion',
    source:
      'mar/motion/motion.css, ui/tokens.css, and each component’s own transitions (named on each)',
    use: 'Every animation in the default view: trigger, duration, easing, what moves, and what reduced motion does.',
    component: lazy(() => import('./pages/MotionPage.vue')),
    bar: lazy(() => import('./pages/MotionBar.vue'))
  },
  {
    id: 'interactions',
    label: 'Interactions',
    group: 'Foundations',
    title: 'Interactions',
    source:
      'mar/pages/library.ts, collection.ts, undo.ts, MarItem.vue, MarItemMenu.vue, MarSeg.vue; mar/create/SmartSearch.vue',
    use: 'Keyboard and pointer: focus, tabs, menus, selection, rename, undo, search.',
    component: lazy(() => import('./pages/InteractionsPage.vue'))
  },
  {
    id: 'brand-imagery',
    label: 'Brand imagery',
    group: 'Foundations',
    title: 'Brand imagery',
    source:
      'mar/brand/imagery.ts, GradedImage.vue, WorkflowGradient.vue; mar/shell/MarWires.vue, homeBackgrounds.css',
    use: 'Any picture we make (tiles, covers, Home backgrounds): one grade, the link colours, one grain.',
    component: lazy(() => import('./pages/BrandImageryPage.vue'))
  },
  {
    id: 'title-bar',
    label: 'Title bar',
    group: 'Organisms',
    title: 'Title bar',
    source:
      'mar/shell/MarTitleTabs.vue (titleBarBridge.ts, titleTabs.ts), parts/DesktopTitleBar.vue, mar/MarVersionPill.vue',
    use: 'The window’s top: Home and the open tabs on the left, the app’s icons on the right.',
    component: lazy(() => import('./pages/TitleBarPage.vue'))
  },
  {
    id: 'sidebar',
    label: 'Sidebar',
    group: 'Organisms',
    title: 'Sidebar',
    source:
      'parts/env/ModeNav.vue (mar/shell/sidebarSections.ts), variants/VariantModes.vue, mar/shell/MarPanelsHead.vue, mar/create/MarCreateSquare.vue, parts/WorkspaceMenu.vue',
    use: `Home, ${NAMES.catalog} and Apps, then My work (Assets, Builds and its builds); credits and the workspace at the foot.`,
    component: lazy(() => import('./pages/SidebarPage.vue'))
  },
  {
    id: 'default-view',
    label: 'Home',
    group: 'Organisms',
    title: 'Home',
    source:
      'mar/MarHomeV10.vue, mar/HomeSectionHeader.vue, mar/home/AppStrip.vue, mar/WorkflowCard.vue',
    use: `The greeting, the search, a ${NAMES.catalog} row and an Apps row (each with See all), then Builds.`,
    component: lazy(() => import('./pages/DefaultViewPage.vue'))
  },
  {
    id: 'search',
    label: 'Search',
    group: 'Molecules',
    title: 'Search',
    source:
      'mar/create/SmartSearch.vue, mar/create/looks/HomeSearchDrop.vue, HomeSearchStart.vue, CreateComposer.vue (routerSearch.ts, homeSearch.ts)',
    use: 'One field on Home and in Create: results as you type, Enter opens the first, a footer with See all results and Ask the agent.',
    component: lazy(() => import('./pages/SearchPage.vue'))
  },
  {
    id: 'create',
    label: 'Create',
    group: 'Organisms',
    title: 'Create',
    source: 'mar/create/looks/V15.vue (createScreen.ts, newTabOpens.ts)',
    use: 'The New tab, for every user: what to make, the search, a link to start with a blank canvas.',
    component: lazy(() => import('./pages/CreatePage.vue'))
  },
  {
    id: 'tabs',
    label: 'Tabs',
    group: 'Atoms',
    title: 'Tabs',
    source: 'mar/pages/MarSeg.vue (motion/tabSlide.ts)',
    use: 'Switch a page’s scope or type; the pill slides to the pick.',
    component: lazy(() => import('./pages/TabsPage.vue'))
  },
  {
    id: 'form-controls',
    label: 'Form controls',
    group: 'Atoms',
    title: 'Form controls',
    source:
      'ui/Input.vue, ui/Select.vue, ui/Switch.vue, ui/Checkbox.vue, mar/pages/MarSearchField.vue (ui/field.variants.ts)',
    use: 'Text field, search field, select, switch and checkbox: one field shell.',
    component: lazy(() => import('./pages/FormControlsPage.vue'))
  },
  {
    id: 'workflow-card',
    label: `${NAMES.catalogOne[0]!.toUpperCase()}${NAMES.catalogOne.slice(1)} card`,
    group: 'Molecules',
    title: `${NAMES.catalogOne[0]!.toUpperCase()}${NAMES.catalogOne.slice(1)} card`,
    source:
      'mar/apps/AppRhythmTile.vue, mar/PremiumCrown.vue (explore/hubBrowse.ts, ExploreTileGrid.vue)',
    use: `A workflow template on the ${NAMES.catalog} page and in ComfyUI’s Templates dialog: picture, name, what it makes, its size or the premium crown.`,
    component: lazy(() => import('./pages/WorkflowCardPage.vue'))
  },
  {
    id: 'build-card',
    label: 'Build card',
    group: 'Molecules',
    title: 'Build card',
    source:
      'mar/build/BuildTile.vue, mar/build/NewBuildTile.vue (BuildDeviceArt.vue, buildMenu.ts, setup/setup.css)',
    use: 'One build on Home and on Builds: the whole card is the action, ⋯ for the rest. New build is the same size.',
    component: lazy(() => import('./pages/BuildCardPage.vue'))
  },
  {
    id: 'split-button',
    label: 'Split button',
    group: 'Molecules',
    title: 'Split button',
    source: 'mar/pages/MarSplitButton.vue, mar/builds/MarBuildSelect.vue (BuildMenuRow.vue)',
    use: 'One action and its close relatives: New build, Open on a build, Create.',
    component: lazy(() => import('./pages/SplitButtonPage.vue'))
  },
  {
    id: 'tooltip',
    label: 'Tooltip',
    group: 'Atoms',
    title: 'Tooltip',
    source: 'ui/Tooltip.vue (.mar-tip in mar/shell/marShell.css)',
    use: 'Name an icon-only control or explain a state; never for text already on screen.',
    component: lazy(() => import('./pages/TooltipPage.vue'))
  },
  {
    id: 'toast',
    label: 'Toast',
    group: 'Molecules',
    title: 'Toast',
    source: 'mar/pages/MarUndoToast.vue, mar/pages/undo.ts',
    use: 'Say that something changed on the page you stay on. Never after a redirect, on opening things, or for pickers.',
    component: lazy(() => import('./pages/ToastPage.vue'))
  },
  {
    id: 'icons',
    label: 'Icons',
    group: 'Foundations',
    title: 'Production icons',
    source: 'mar/icons/ (comfyIcons.ts, kindIcons.ts, agentChat.ts)',
    use: 'Where production already has the concept, use its icon; otherwise lucide.',
    component: lazy(() => import('./pages/IconsPage.vue'))
  },
  {
    id: 'buttons',
    label: 'Buttons',
    group: 'Atoms',
    title: 'Buttons',
    source: 'ui/Button.vue, ui/button.variants.ts',
    use: 'Primary once per surface; ghost for rows and icons; link for section links.',
    component: lazy(() => import('./pages/ButtonsPage.vue'))
  },
  {
    id: 'menus',
    label: 'Menus',
    group: 'Atoms',
    title: 'Menus',
    source:
      'mar/pages/MarItemMenu.vue (menu.ts), ui/DropdownMenuContent.vue, ui/DropdownMenuItem.vue, mar/assets/AssetLayoutMenu.vue, ui/Select.vue (menu family in mar/shell/marShell.css, layers in mar/menus/layers.css)',
    use: 'Any list of actions or choices that opens from a trigger.',
    component: lazy(() => import('./pages/MenusPage.vue'))
  },
  {
    id: 'status',
    label: 'Status chips',
    group: 'Atoms',
    title: 'Status chips',
    source: 'mar/pages/MarStatus.vue',
    use: 'The state of a run, build or item, next to its name or on its picture.',
    component: lazy(() => import('./pages/StatusPage.vue'))
  },
  {
    id: 'items',
    label: 'Items',
    group: 'Molecules',
    title: 'Items',
    source: 'mar/pages/MarItem.vue (MarItemMenu.vue, MarStatus.vue, FavoriteStar.vue)',
    use: 'One thing on a page of items, as a card or a list row: open, rename; select in M4.',
    component: lazy(() => import('./pages/ItemsPage.vue'))
  },
  {
    id: 'tables',
    label: 'Tables',
    group: 'Molecules',
    title: 'Tables',
    source: 'mar/table/table.css (MarItem list rows, is-mar-* hooks in shared parts)',
    use: `The one table: every list view (Builds, ${NAMES.own} in M4, build settings).`,
    component: lazy(() => import('./pages/TablesPage.vue'))
  },
  {
    id: 'media-badge',
    label: 'Media badges',
    group: 'Atoms',
    title: 'Media badges',
    source:
      'mar/pages/MarAssetsPage.vue (.mar-asset-len, .mar-asset-seek), mar/explore/hub (Apps tiles)',
    use: 'A video’s length over its picture, bottom left; only where it tells something.',
    component: lazy(() => import('./pages/MediaBadgePage.vue'))
  },
  {
    id: 'file-tile',
    label: 'Files without a picture',
    group: 'Atoms',
    title: 'Files without a picture',
    source: 'mar/assets/AssetCover.vue',
    use: 'Sound, 3D, text and data files: the kind drawn on a soft tile, the same on Desktop and in ComfyUI.',
    component: lazy(() => import('./pages/FileTilePage.vue'))
  },

  {
    id: 'background',
    label: 'Home spotlight',
    group: 'Organisms',
    title: 'Home spotlight',
    source: 'mar/shell/MarBackdrop.vue, .is-spotlight in mar/shell/marShell.css',
    use: 'Behind Home only; other pages stay plain or take their page photo.',
    component: lazy(() => import('./pages/BackgroundPage.vue'))
  },
  {
    id: 'user',
    label: 'User',
    group: 'Pages',
    title: 'First-time and Returning',
    source: 'mar/userStates/ (userState.ts)',
    use: 'Check every page for someone who has made nothing yet.',
    component: lazy(() => import('./pages/UserPage.vue'))
  },
  {
    id: 'tabs-filters',
    label: 'Filters bar',
    group: 'Organisms',
    title: 'Filters bar',
    source:
      'mar/pages/MarSeg.vue, mar/graph/AssetFilterMenu.vue, mar/assets/AssetLayoutMenu.vue, mar/pages/MarSearchField.vue, mar/explore/MarExplore.vue',
    use: 'Narrow a page: tabs for its scopes on the left; Filters, search and Layout on the right.',
    component: lazy(() => import('./pages/TabsFiltersPage.vue'))
  },
  {
    id: 'empty',
    label: 'Empty states',
    group: 'Molecules',
    title: 'Empty states',
    source: 'mar/pages/MarEmpty.vue (pictures in mar/pages/emptyArt.ts)',
    use: 'Every place with nothing in it, no results, or an error: one design everywhere.',
    component: lazy(() => import('./pages/EmptyPage.vue'))
  },
  {
    id: 'cards-grid',
    label: 'Cards grid',
    group: 'Organisms',
    title: 'Cards grid',
    source: 'mar/pages/MarItem.vue in mar/pages/MarWorkflowsPage.vue, MarAssetsPage.vue',
    use: 'A page of items’s items as a grid of cards, the toolbar above.',
    component: lazy(() => import('./pages/CardsGridPage.vue'))
  },
  {
    id: 'menus-summary',
    label: 'Menus with summary',
    group: 'Molecules',
    title: 'Menus with summary',
    source: 'mar/MarWorkspaceMenu.vue, mar/MarCreditsFlyout.vue (mar/menus/layers.css)',
    use: 'A menu that first says where you are or what you have, then offers what to do.',
    component: lazy(() => import('./pages/MenusSummaryPage.vue'))
  },
  {
    id: 'asset-view',
    label: 'Asset view',
    group: 'Organisms',
    title: 'Asset view',
    source: 'mar/assets/AssetDetail.vue (ZoomControl.vue, CompareSplit.vue, GenerationInfo.vue)',
    use: 'One asset, full screen: the picture or clip on the stage, its details beside it.',
    component: lazy(() => import('./pages/AssetViewPage.vue'))
  },
  {
    id: 'template-modal',
    label: 'Workflow details',
    group: 'Organisms',
    title: 'Workflow details',
    source:
      'mar/templateModal/TplM3Panel.vue in MarTemplateModal.vue and mar/graph/panels/TemplateDetailM3.vue (tplRequirements.ts, tplM3State.ts)',
    use: 'Before a workflow opens: what it makes, the models and inputs it needs, and Open on a build. One panel, in the modal and in ComfyUI’s Templates dialog.',
    component: lazy(() => import('./pages/TemplateModalPage.vue'))
  },
  ...LIBRARY.map((l) => ({
    id: LIBRARY_IDS[l.page] ?? `lib-${l.page}`,
    label: `Page · ${l.label}`,
    group: 'Pages',
    title: l.label,
    source: `${l.source} (shell: mar/pages/MarPage.vue, pageState.ts)`,
    use: l.use,
    component: library(l.page)
  }))
]

export const ALIASES: Record<string, string> = {
  cards: 'default-view',
  'row-cards': 'build-card',
  prompt: 'search',
  banner: 'default-view',
  'select-bar': 'items'
}
