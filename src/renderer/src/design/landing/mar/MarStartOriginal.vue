<script setup lang="ts">
import { ArrowRight, Cloud, Download, Laptop } from 'lucide-vue-next'
import { go, hostActions, proto } from '../useProto'
import { INSTANCES } from '../mock'
import { onCloud } from './shell/surface'
import { can } from '../milestones'
import SectionHeader from '../ui/SectionHeader.vue'
import ExampleArc from './userStates/ExampleArc.vue'
import HomeArcMix from './userStates/HomeArcMix.vue'
import { installPending } from './setup/setupFlow'
import { hasHomeSections } from './home/homeSections'
import { EXAMPLES } from './userStates/examples'
import BuildDeviceArt from './build/BuildDeviceArt.vue'
import { BUILD_TONES, deviceKindOf } from './build/buildTone'
import './setup/setup.css'

/**
 * First run: the same Home a
 * returning user gets, only emptier: under the same greeting and prompt
 * (MarHomeV10.vue), run an example on the arc, or, for those who already know ComfyUI, open the node editor on
 * Cloud or on this computer.
 */
function openCloud(): void {
  if (proto.signedIn) hostActions.launch(INSTANCES[0]!)
  else hostActions.signIn()
}
</script>

<template>
  <div v-if="can.onboarding && hasHomeSections()" class="mar-home-flow">
    <HomeArcMix full only="workflows" data-home-section="workflows" />
    <HomeArcMix full only="apps" data-home-section="apps" />
  </div>
  <div v-else-if="can.onboarding" class="mt-6">
    <HomeArcMix full />
  </div>
  <section v-else class="mt-10">
    <SectionHeader
      class="mar-sec"
      title="Run an example on Comfy Cloud"
      :link="can.explore ? 'See all' : undefined"
      @link="go('explore')"
    >
      <template #controls>
        <span
          class="inline-flex h-5 items-center rounded-full bg-secondary-background px-2 text-sm text-muted-foreground"
          >{{ EXAMPLES.length }}</span
        >
      </template>
    </SectionHeader>
    <div data-home-tour="apps-carousel"><ExampleArc /></div>
  </section>

  <section class="mt-10" data-home-tour="home-builds">
    <SectionHeader class="mar-sec" title="For ComfyUI users" />
    <!-- From Milestone 2, the same cards as a returning Home's Builds
         (MarBuildsRow.vue): the machine drawn, where it stands, its name,
         what it gives you. -->
    <div v-if="can.exploreApps" class="grid grid-cols-2 gap-3.5">
      <button
        type="button"
        class="mbr-card"
        :style="{ '--build-tint': BUILD_TONES.tide.tint }"
        data-home-tour="cloud-build"
        @click="openCloud"
      >
        <span class="mbr-device"
          ><BuildDeviceArt kind="cloud" :glow="BUILD_TONES.tide.glow"
        /></span>
        <span class="grid min-w-0 flex-1">
          <span class="mss-machine-kicker">{{ proto.signedIn ? 'Ready' : 'Sign in' }}</span>
          <span class="mbr-name">Comfy Cloud</span>
          <span class="mbr-meta">Fast GPUs, every model ready</span>
        </span>
      </button>
      <button
        v-if="!installPending"
        type="button"
        class="mbr-card"
        :style="{ '--build-tint': BUILD_TONES.iris.tint }"
        data-home-tour="local-build"
        @click="hostActions.newInstance()"
      >
        <span class="mbr-device"
          ><BuildDeviceArt :kind="deviceKindOf('local')" :glow="BUILD_TONES.iris.glow"
        /></span>
        <span class="grid min-w-0 flex-1">
          <span class="mss-machine-kicker">{{ onCloud ? 'Get the app' : 'Set up' }}</span>
          <span class="mbr-name">This computer</span>
          <span class="mbr-meta">{{
            onCloud
              ? 'Install the Desktop app, runs on your GPU'
              : 'Runs on your GPU, works offline'
          }}</span>
        </span>
      </button>
    </div>
    <div v-else class="mar-start-ways">
      <button type="button" class="mar-start-way" data-home-tour="cloud-build" @click="openCloud">
        <span class="mar-start-icon"><Cloud :size="17" /></span>
        <span class="flex min-w-0 flex-1 flex-col text-left">
          <span class="text-sm font-medium text-base-foreground">Comfy Cloud</span>
          <span class="text-xs leading-5 text-subtle-foreground">Fast GPUs, every model ready</span>
        </span>
        <ArrowRight :size="15" class="mar-start-go" />
      </button>
      <!-- Home first: the install card above already is this computer. -->
      <button
        v-if="!installPending"
        type="button"
        class="mar-start-way"
        data-home-tour="local-build"
        @click="hostActions.newInstance()"
      >
        <span class="mar-start-icon"><Laptop :size="17" /></span>
        <span class="flex min-w-0 flex-1 flex-col text-left">
          <span class="text-sm font-medium text-base-foreground">This computer</span>
          <span class="text-xs leading-5 text-subtle-foreground">{{
            onCloud
              ? 'Install the Desktop app, runs on your GPU'
              : 'Set up: runs on your GPU, works offline'
          }}</span>
        </span>
        <component :is="onCloud ? Download : ArrowRight" :size="15" class="mar-start-go" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.mar-start-ways {
  display: grid;
  width: 100%;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.mar-start-icon {
  display: inline-flex;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-muted-foreground);
}
.mar-start-go {
  margin-right: 8px;
  color: var(--color-subtle-foreground);
  transition: transform 400ms cubic-bezier(0.16, 1, 0.3, 1);
}
.mar-start-way:hover .mar-start-go {
  color: var(--color-base-foreground);
  transform: translateX(3px);
}
@media (prefers-reduced-motion: reduce) {
  .mar-start-go {
    transition: none;
  }
}
</style>

<style>
/* Global: these are buttons, past the prototype's button reset. */
:root .proto-ui.proto-ui.proto-ui .mar-start-way {
  display: flex;
  width: auto;
  height: 72px;
  align-items: center;
  gap: 14px;
  padding: 0 18px 0 16px;
  border-radius: 18px;
  background: color-mix(in oklch, var(--color-card-background) 72%, transparent);
  backdrop-filter: blur(20px);
  transition: background-color 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-start-way:hover {
  background: color-mix(in oklch, var(--color-card-background-hover) 80%, transparent);
}
</style>
