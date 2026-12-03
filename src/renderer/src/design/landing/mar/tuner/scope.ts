import { can } from '../../milestones'

type Version = typeof can.value

const exploration = (): boolean => false
const beforeOnboarding = (v: Version): boolean => !v.onboarding
const withAssetsExtras = (v: Version): boolean => v.assetsExtras
const beforeLibrary = (v: Version): boolean => !v.library

const IN_VERSION: Record<string, (v: Version) => boolean> = {
  createLook: exploration,
  graphHover: exploration,
  recentsCover: exploration,
  tplFeed: exploration,
  dlFooter: exploration,
  fullAssets: exploration,
  screen: exploration,
  colour: exploration,
  look: exploration,
  direction: exploration,
  homeArcMix: exploration,
  exploreRows: exploration,
  tplDetails: beforeLibrary,
  comfyTpl: beforeLibrary,
  comfyTplLook: beforeLibrary,
  appsStage: beforeOnboarding,
  appExamplesAt: beforeOnboarding,
  appToComfy: beforeOnboarding,
  openAnswer: beforeOnboarding,
  wfCase: beforeOnboarding,
  cover: beforeOnboarding,
  buildCard: beforeOnboarding,
  syncPrevious: beforeOnboarding,
  buildPage: (v) => !v.breadcrumb,
  assetsEverywhere: withAssetsExtras,
  assetFolders: withAssetsExtras,
  assetFolderLayout: withAssetsExtras,
  rating: withAssetsExtras,
  folderPicker: withAssetsExtras,
  folderView: withAssetsExtras,
  folderDepth: withAssetsExtras,
  viewerShortcut: withAssetsExtras
}

export const inVersion = (key: string): boolean =>
  key.startsWith('knob:') ? false : (IN_VERSION[key]?.(can.value) ?? true)
