<script setup lang="ts">
import DesktopTitleBar from '../../../parts/DesktopTitleBar.vue'
import type { TitleBarState } from '../../../titleBarBridge'
import portraitSun from '../../assets/portrait-sun.jpg'
import MarTitleTabs from '../../shell/MarTitleTabs.vue'
import MarVersionPill from '../../MarVersionPill.vue'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'

const base: TitleBarState = {
  milestone: 8.6,
  home: true,
  menuOpen: false,
  front: null,
  builds: [],
  options: []
}
type Tab = NonNullable<TitleBarState['tabs']>[number]
const WORKFLOWS: Tab[] = [
  { id: 'a', name: 'Portrait relight', build: 'My Local 1', kind: 'local' },
  { id: 'b', name: 'Untitled workflow', build: 'My Local 1', kind: 'local' },
  { id: 'c', name: 'Untitled workflow 2', build: 'Comfy Cloud', kind: 'cloud' }
]
const away = { ...base, home: false }
const STATES: { label: string; state: TitleBarState; force?: string; target?: string }[] = [
  { label: 'Home in front · nothing open', state: base },
  { label: 'Home in front · workflows open', state: { ...base, tabs: WORKFLOWS, tabFront: null } },
  {
    label: 'a workflow in front · Home is an icon',
    state: { ...away, tabs: WORKFLOWS, tabFront: 'b' }
  },
  {
    label: 'New tab (Create) in front',
    state: {
      ...away,
      tabs: [WORKFLOWS[0]!, { id: 'new', name: 'New tab', build: '', kind: 'local', fresh: true }],
      tabFront: 'new'
    }
  },
  {
    label: 'a workflow and an app',
    state: {
      ...away,
      tabs: WORKFLOWS.slice(0, 1),
      tabFront: null,
      apps: [{ id: 'cs', name: 'Cinematic Studio', thumb: portraitSun }],
      appFront: 'cs'
    }
  },
  {
    label: 'a tab · hover (its close shows)',
    state: { ...away, tabs: WORKFLOWS, tabFront: 'a' },
    force: 'hover',
    target: 'nav > div:nth-of-type(2)'
  }
]
const TAB_STATES: { label: string; tab: Tab }[] = [
  { label: 'downloading models · ring and percent', tab: { ...WORKFLOWS[0]!, progress: 0.42 } },
  {
    label: 'a download failed · red dot',
    tab: { ...WORKFLOWS[0]!, progress: 0.42, alert: 'failed' }
  },
  { label: 'starting its build', tab: { ...WORKFLOWS[0]!, starting: true } },
  { label: 'build didn’t start', tab: { ...WORKFLOWS[0]!, startFailed: true } },
  { label: 'ready · models in', tab: { ...WORKFLOWS[0]!, ready: true } },
  { label: 'on Comfy Cloud', tab: WORKFLOWS[2]! }
]
const withTab = (t: Tab): TitleBarState => ({ ...away, tabs: [t], tabFront: t.id })
const BUILD_WINDOWS: { label: string; state: TitleBarState }[] = [
  {
    label: 'a Comfy Cloud window',
    state: { ...away, buildName: { name: 'Comfy Cloud', kind: 'cloud' } }
  },
  {
    label: 'a local build window',
    state: { ...away, buildName: { name: 'ComfyUI', kind: 'local' } }
  },
  {
    label: 'a long name truncates',
    state: {
      ...away,
      buildName: { name: 'Video experiments with a very long name', kind: 'local' }
    }
  }
]
</script>

<template>
  <Section
    title="Title bar"
    note="The window's top, 44px. Left: the window controls, then Home and the open tabs. Right: News, Downloads, the ☰ app menu, then the version pill and the prototype controls (prototype only). The middle stays empty."
  >
    <Cells :min="560">
      <Cell label="as the app has it · Home in front" on="bare" fill><DesktopTitleBar /></Cell>
    </Cells>
  </Section>

  <Section
    title="Tabs"
    note="Home is an icon tab, shown once something else is in front (on Home itself it hides: you are there). Then one tab per open workflow, the New tab (Create) and each open app. A tab is named after its workflow, never its build; its icon says where it runs (laptop or cloud). A new one is Untitled workflow, numbered from the second."
  >
    <Cells :min="560">
      <Cell
        v-for="s in STATES"
        :key="s.label"
        :label="s.label"
        on="bare"
        fill
        :force="s.force"
        :target="s.target"
      >
        <div class="ds-tb"><MarTitleTabs :state="s.state" /></div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="A tab's states"
    note="The icon carries the state, so the name never moves: a ring with its percent while models download (a red dot if one failed), a spinner while its build starts, a red triangle if it didn't start, a green check when it is ready. Otherwise the place icon."
  >
    <Cells :min="380">
      <Cell v-for="s in TAB_STATES" :key="s.label" :label="s.label" on="bare" fill>
        <div class="ds-tb"><MarTitleTabs :state="withTab(s.tab)" /></div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Build name (build windows)"
    note="Production, Comfy-Desktop#2509 (in review): a window opened on one build names it next to Home, with its place icon, so a Cloud window and a local one can be told apart. Muted text, not a control, truncated with …; never in the Home window or during first-use setup. Not the old centre pill."
  >
    <Cells :min="380">
      <Cell v-for="s in BUILD_WINDOWS" :key="s.label" :label="s.label" on="bare" fill>
        <div class="ds-tb"><MarTitleTabs :state="s.state" /></div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Version pill (prototype only)"
    note="Not part of the product: it picks which version the prototype shows. M3 · Latest is the default; M1 and M2 are the releases as shipped, M4 adds your own workflows. The pill shows the short name; its menu lists each version with one line."
  >
    <Cells :min="160">
      <Cell label="idle" on="bare"
        ><span class="ds-tb is-short proto-ui"><MarVersionPill /></span
      ></Cell>
      <Cell label="hover" on="bare" force="hover" target=".mar-version-pill">
        <span class="ds-tb is-short proto-ui"><MarVersionPill /></span>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="In the app"
    note="Live frames: Home, a workflow open on its build, and the New tab."
  >
    <Cells :min="520">
      <AppShot label="Home" :crop="[0, 0, 1280, 52]" />
      <AppShot label="a workflow in front" run="graph" :crop="[0, 0, 1280, 52]" />
      <AppShot label="New tab (Create)" run="create" :crop="[0, 0, 1280, 52]" />
    </Cells>
  </Section>
</template>

<style>
.ds-tb.is-short {
  width: auto;
  justify-content: flex-end;
  border-radius: 8px;
}
.ds-tb {
  display: flex;
  width: 100%;
  height: 44px;
  align-items: center;
  padding: 0 14px;
  background: var(--color-titlebar-background);
}
</style>
