<script setup lang="ts">
import { onBeforeUpdate, useTemplateRef, type ComponentPublicInstance } from 'vue'
import ChooserInstallTile from './ChooserInstallTile.vue'
import ChooserAvailableBuildTile from './ChooserAvailableBuildTile.vue'
import ChooserSkeletonTile from './ChooserSkeletonTile.vue'
import ChooserCloudBuildTile, { type CloudBuildMenuAction } from './ChooserCloudBuildTile.vue'
import { useAutoStartBuild } from '../../composables/useAutoStartBuild'
import type { DevPlatformBuild, DevPlatformCloudBuild, Installation } from '../../types/ipc'

export interface ManagedBuildsGridContext {
  badgeFor: (installation: Installation) => { name: string; tier: string | null } | undefined
  runsOnCloud: (installation: Installation) => boolean
  installsHere: (buildId: string) => boolean
  startsDeployments: boolean
  workspaceBadge: { name: string; tier: string | null } | undefined
}

const props = withDefaults(
  defineProps<{
    installations: Installation[]
    cloudBuilds?: DevPlatformCloudBuild[]
    availableBuilds?: DevPlatformBuild[]
    managed?: ManagedBuildsGridContext
    loadingTiles?: number
    showFreeRunsPill?: boolean
    showWhyCloud?: boolean
    loggedOut?: boolean
  }>(),
  {
    cloudBuilds: () => [],
    availableBuilds: () => [],
    managed: undefined,
    loadingTiles: 0,
    showFreeRunsPill: false,
    showWhyCloud: false,
    loggedOut: false
  }
)

const emit = defineEmits<{
  pick: [installation: Installation]
  'open-details': [installation: Installation]
  'why-cloud': []
  'run-installation-on-cloud': [installation: Installation]
  'run-build-on-cloud': [build: DevPlatformBuild]
  'install-build': [build: DevPlatformBuild]
  'open-cloud-build': [cloudBuild: DevPlatformCloudBuild]
  'cloud-build-action': [cloudBuild: DevPlatformCloudBuild, action: CloudBuildMenuAction]
}>()

const autoStart = useAutoStartBuild()

interface TileBox {
  left: number
  top: number
  width: number
  height: number
}

const grid = useTemplateRef<ComponentPublicInstance>('grid')
let boxesBeforeChange = new WeakMap<Element, TileBox>()

onBeforeUpdate(() => {
  const gridEl = grid.value?.$el
  if (!(gridEl instanceof HTMLElement)) return
  boxesBeforeChange = new WeakMap()
  for (const tile of gridEl.children) {
    if (!(tile instanceof HTMLElement)) continue
    boxesBeforeChange.set(tile, {
      left: tile.offsetLeft,
      top: tile.offsetTop,
      width: tile.offsetWidth,
      height: tile.offsetHeight
    })
  }
})

function lockLeavingTileSize(el: Element): void {
  const node = el as HTMLElement
  const box = boxesBeforeChange.get(node) ?? {
    left: node.offsetLeft,
    top: node.offsetTop,
    width: node.offsetWidth,
    height: node.offsetHeight
  }
  node.style.position = 'absolute'
  node.style.width = `${box.width}px`
  node.style.height = `${box.height}px`
  node.style.left = `${box.left}px`
  node.style.top = `${box.top}px`
}

function unlockTileSize(el: Element): void {
  const node = el as HTMLElement
  node.style.removeProperty('position')
  node.style.removeProperty('width')
  node.style.removeProperty('height')
  node.style.removeProperty('left')
  node.style.removeProperty('top')
}
</script>

<template>
  <div class="@container/builds w-full">
    <TransitionGroup
      ref="grid"
      tag="div"
      name="tile"
      enter-active-class="tile-enter-active [transition:opacity_200ms_ease,transform_200ms_cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:duration-[1ms]"
      enter-from-class="tile-enter-from opacity-0 [transform:translateY(8px)_scale(0.98)] motion-reduce:transform-none"
      leave-active-class="tile-leave-active [transition:opacity_140ms_ease,transform_140ms_cubic-bezier(0.32,0.72,0,1)] motion-reduce:duration-[1ms]"
      leave-to-class="tile-leave-to opacity-0 [transform:scale(0.98)] motion-reduce:transform-none"
      move-class="tile-move [transition:transform_220ms_cubic-bezier(0.32,0.72,0,1)] motion-reduce:duration-[1ms]"
      class="chooser-family-grid relative grid w-full grid-cols-2 gap-[15px] @max-[40rem]/builds:grid-cols-1"
      @before-leave="lockLeavingTileSize"
      @leave-cancelled="unlockTileSize"
    >
      <ChooserInstallTile
        v-for="installation in props.installations"
        :key="`install:${installation.id}`"
        :installation="installation"
        :show-free-runs-pill="props.showFreeRunsPill && installation.sourceCategory === 'cloud'"
        :show-why-cloud="props.showWhyCloud && installation.sourceCategory === 'cloud'"
        :auto-start="autoStart.startsOnOpen(installation.id)"
        :logged-out="props.loggedOut"
        :workspace-badge="props.managed?.badgeFor(installation)"
        :run-on-cloud="props.managed?.runsOnCloud(installation) ?? false"
        @why-cloud="emit('why-cloud')"
        @pick="emit('pick', $event)"
        @open-details="emit('open-details', $event)"
        @run-on-cloud="emit('run-installation-on-cloud', $event)"
      />
      <ChooserCloudBuildTile
        v-for="cloudBuild in props.cloudBuilds"
        :key="`cloud-build:${cloudBuild.deploymentId}`"
        :cloud-build="cloudBuild"
        :installs-here="props.managed?.installsHere(cloudBuild.buildId) ?? false"
        :starts-deployments="props.managed?.startsDeployments ?? true"
        :workspace-badge="props.managed?.workspaceBadge"
        @open="emit('open-cloud-build', $event)"
        @action="(target, action) => emit('cloud-build-action', target, action)"
      />
      <ChooserAvailableBuildTile
        v-for="build in props.availableBuilds"
        :key="`available-build:${build.id}`"
        :build="build"
        :runs-on-cloud="props.managed?.startsDeployments ?? true"
        @install="emit('install-build', $event)"
        @run-on-cloud="emit('run-build-on-cloud', $event)"
      />
      <ChooserSkeletonTile
        v-for="slot in props.loadingTiles"
        :key="`loading:${slot}`"
        :class="slot > 1 && '@max-[40rem]/builds:hidden'"
      />
    </TransitionGroup>
  </div>
</template>
