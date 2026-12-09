import type { WebContents } from 'electron'
import { showSplashPage } from '../lib/relaunchPage'
import type { SplashTheme } from '../lib/theme'
import type { ComfyWindowEntry } from './registry'

export const LOAD_RETRY_DELAY_MS = 2000
export const CRASH_RELOAD_DELAYS_MS: readonly number[] = [0, 2000, 8000]
export const CRASH_RELOAD_WINDOW_MS = 60_000

export type NavigationResult = 'loaded' | 'superseded'

export type CrashReloadOutcome = 'reloading' | 'gave-up' | 'not-reloadable'

export interface AttachedBuild {
  reloadUrl: () => string
  mayReload: () => boolean
}

export interface SplashReopen {
  url: string
  theme: SplashTheme
  copy: { title: string; desc: string }
  reveal: () => boolean
}

export interface BuildNavigator {
  attach(build: AttachedBuild): void
  detach(): void
  open(url: string): Promise<NavigationResult>
  startOpening(url: string): void
  refresh(): void
  reloadAfterCrash(): CrashReloadOutcome
  readonly retryPending: boolean
  retryAfterFailure(): void
  showSplash(theme: SplashTheme): Promise<void>
  reopenBehindSplash(reopen: SplashReopen): Promise<void>
  keepCurrentPage(): void
  blank(): void
}

function createBuildNavigator(entry: ComfyWindowEntry): BuildNavigator {
  let latestNavigation = 0
  let latestReopen = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let build: AttachedBuild | null = null
  let recentCrashes: number[] = []

  const contents = (): WebContents => entry.comfyView.webContents

  const cancelRetry = (): void => {
    if (!retryTimer) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

  const supersedeEarlierNavigations = (): number => {
    cancelRetry()
    return ++latestNavigation
  }

  const open = async (url: string): Promise<NavigationResult> => {
    const navigation = supersedeEarlierNavigations()
    try {
      await contents().loadURL(url)
    } catch (error) {
      if (navigation === latestNavigation) throw error
      return 'superseded'
    }
    return navigation === latestNavigation ? 'loaded' : 'superseded'
  }

  const startOpening = (url: string): void => {
    void open(url).catch(() => {})
  }

  const mayReloadNow = (): boolean =>
    build !== null && !entry.window.isDestroyed() && build.mayReload()

  const reloadBuild = (): void => {
    if (!build || !mayReloadNow()) return
    const url = build.reloadUrl()
    contents().stop()
    startOpening(url)
  }

  const noteCrash = (): number => {
    const now = Date.now()
    recentCrashes = recentCrashes.filter((at) => now - at < CRASH_RELOAD_WINDOW_MS)
    recentCrashes.push(now)
    return recentCrashes.length
  }

  return {
    attach(attached) {
      build = attached
      recentCrashes = []
    },

    detach() {
      build = null
      recentCrashes = []
      latestReopen++
      supersedeEarlierNavigations()
    },

    open,

    startOpening,

    refresh() {
      reloadBuild()
    },

    reloadAfterCrash() {
      const delay = CRASH_RELOAD_DELAYS_MS[noteCrash() - 1]
      if (delay === undefined) {
        cancelRetry()
        return 'gave-up'
      }
      if (!mayReloadNow()) return 'not-reloadable'
      cancelRetry()
      if (delay === 0) {
        reloadBuild()
        return 'reloading'
      }
      const crashedBuild = build
      retryTimer = setTimeout(() => {
        retryTimer = null
        if (build === crashedBuild) reloadBuild()
      }, delay)
      return 'reloading'
    },

    get retryPending() {
      return retryTimer !== null
    },

    retryAfterFailure() {
      if (retryTimer || !build || !build.mayReload()) return
      const failedBuild = build
      retryTimer = setTimeout(() => {
        retryTimer = null
        if (build !== failedBuild || !failedBuild.mayReload() || entry.window.isDestroyed()) return
        startOpening(failedBuild.reloadUrl())
      }, LOAD_RETRY_DELAY_MS)
    },

    async showSplash(theme) {
      supersedeEarlierNavigations()
      await showSplashPage(contents(), theme)
    },

    async reopenBehindSplash({ url, theme, copy, reveal }) {
      const reopen = ++latestReopen
      const navigation = supersedeEarlierNavigations()
      const splashed = contents()
      await showSplashPage(splashed, theme, copy).catch(() => {})
      if (reopen !== latestReopen || entry.window.isDestroyed() || splashed.isDestroyed()) return
      if (!reveal()) return
      if (navigation === latestNavigation) startOpening(url)
    },

    keepCurrentPage() {
      supersedeEarlierNavigations()
    },

    blank() {
      supersedeEarlierNavigations()
      void contents()
        .loadURL('about:blank')
        .catch(() => {})
    }
  }
}

const navigators = new WeakMap<ComfyWindowEntry, BuildNavigator>()

export function navigatorFor(entry: ComfyWindowEntry): BuildNavigator {
  let navigator = navigators.get(entry)
  if (!navigator) {
    navigator = createBuildNavigator(entry)
    navigators.set(entry, navigator)
  }
  return navigator
}
