<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, Rocket } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import CloudSignInCta from '../../parts/CloudSignInCta.vue'
import { deployments } from '../../parts/env/env'
import { deployEnv, instances, proto } from '../../useProto'
import { PROJECTS } from '../../mock'
import { SPACES } from '../../spaces'
import MarPage from '../pages/MarPage.vue'
import MarSeg from '../pages/MarSeg.vue'
import MarSearchField from '../pages/MarSearchField.vue'
import ExploreFilterMenu from '../explore/ExploreFilterMenu.vue'
import type { FilterGroup } from '../explore/hubBrowse'
import DeploymentsTable from './DeploymentsTable.vue'

/**
 * Deployments (Mar's proposal): the library page frame every Create page
 * uses (MarPage): title and one primary action, the filters as the
 * toolbar (state on the left, filters and search on the right, as on
 * Workflows), then the one table.
 */
const firstLocal = computed(() => instances.value.find((i) => i.kind === 'local'))
type State = 'all' | 'running' | 'idle'
const live = ref<State>('all')
const query = ref('')
const projectsPicked = ref<string[]>([])
const spacesPicked = ref<string[]>([])
const spaceOf = (d: { spaceId?: string }): string => d.spaceId ?? 'none'
const projectsOf = (envId: string): string[] =>
  PROJECTS.filter((p) => p.envId === envId).map((p) => p.name)
const STATES = computed(() => [
  { value: 'all' as const, label: 'All', count: deployments.value.length },
  {
    value: 'running' as const,
    label: 'Running',
    count: deployments.value.filter((d) => d.status === 'running').length
  },
  {
    value: 'idle' as const,
    label: 'Scaled to zero',
    count: deployments.value.filter((d) => d.status !== 'running').length
  }
])
const list = computed(() =>
  deployments.value.filter(
    (d) =>
      (live.value === 'all' || (live.value === 'running') === (d.status === 'running')) &&
      d.name.toLowerCase().includes(query.value.trim().toLowerCase()) &&
      (!proto.projects ||
        !projectsPicked.value.length ||
        projectsPicked.value.some((p) => projectsOf(d.envId).includes(p))) &&
      (!proto.spaces || !spacesPicked.value.length || spacesPicked.value.includes(spaceOf(d)))
  )
)
const FILTERS = computed<FilterGroup[]>(() => [
  ...(proto.projects
    ? [
        {
          key: 'project',
          title: 'Project',
          list: projectsPicked,
          items: PROJECTS.map((p) => ({
            value: p.name,
            label: p.name,
            count: deployments.value.filter((d) => projectsOf(d.envId).includes(p.name)).length
          }))
        }
      ]
    : []),
  ...(proto.spaces
    ? [
        {
          key: 'space',
          title: 'Space',
          list: spacesPicked,
          items: [
            ...SPACES.map((s) => ({ value: s.id, label: s.name })),
            { value: 'none', label: 'Not in a space' }
          ].map((o) => ({
            ...o,
            count: deployments.value.filter((d) => spaceOf(d) === o.value).length
          }))
        }
      ]
    : [])
])
function clearFilters(): void {
  projectsPicked.value = []
  spacesPicked.value = []
}
const deploy = (): void => {
  if (firstLocal.value) deployEnv(firstLocal.value.id)
}
</script>

<template>
  <MarPage
    title="Deployments"
    skeleton="list"
    :state="proto.signedIn && !deployments.length ? 'empty' : undefined"
    :empty="{
      icon: Rocket,
      title: 'No deployments yet',
      text: 'Pick a build, freeze a version and get an endpoint that scales with traffic.',
      action: 'Deploy a build'
    }"
    @action="deploy"
  >
    <template #actions="{ state }">
      <Button
        v-if="firstLocal && proto.signedIn && (state === 'live' || state === 'loading')"
        variant="primary"
        @click="deploy"
        ><Plus :size="15" />Deployment</Button
      >
    </template>

    <template v-if="proto.signedIn" #toolbar>
      <MarSeg v-model="live" :options="STATES" label="State" />
      <div class="mar-bar-end">
        <ExploreFilterMenu v-if="FILTERS.length" :groups="FILTERS" @clear="clearFilters" />
        <MarSearchField v-model="query" shortcut placeholder="Search deployments" />
      </div>
    </template>

    <CloudSignInCta
      v-if="!proto.signedIn"
      title="Deploy ComfyUI as an API"
      body="Log in to deploy a build behind an endpoint."
    />
    <DeploymentsTable v-else :list :projects-of="projectsOf" />
  </MarPage>
</template>
