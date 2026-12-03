<script setup lang="ts">
import { onMounted } from 'vue'
import LandingPrototypes from '../../../LandingPrototypes.vue'
import { goIn, type Mode, type Page } from '../../../useProto'
import { pageState, type PageState } from '../../pages/pageState'
import { APP_ACTIONS, type AppAction } from '../appActions'
import { SIDEBAR_SECTIONS, sidebarSections } from '../../shell/sidebarSections'
import { homeUser } from '../../home/homeUser'

/** The whole prototype, routed and set up from the URL (kit/AppShot.vue). */
const url = new URLSearchParams(location.search)
const page = url.get('page') as Page | null
const mode = (url.get('mode') ?? 'create') as Mode
const state = url.get('pageState') as PageState | null
const run = APP_ACTIONS[url.get('run') as AppAction]

const sidebar = SIDEBAR_SECTIONS.find((s) => s.value === url.get('sidebar'))
if (sidebar) sidebarSections.id = sidebar.value
if (url.get('homeUser') === 'returning') homeUser.id = 'returning'
if (page) goIn(mode, page)
if (state) pageState.id = state
// Opened once the app is up, the way a person would open it.
onMounted(() => setTimeout(() => run?.(), 300))
</script>

<template>
  <LandingPrototypes standalone />
</template>
