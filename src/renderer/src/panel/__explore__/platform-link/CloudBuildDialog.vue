<script setup lang="ts">
import { ref, watch } from 'vue'
import { ChevronRight, X } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import BaseInput from '../../../components/ui/BaseInput.vue'
import DesktopDialogSurface from '../../../components/ui/DesktopDialogSurface.vue'
import BuildDeviceArt from '../../home/BuildDeviceArt.vue'
import { HOME_BUILD_TONES } from '../../home/homeBuild'
import { MODAL_TITLE_CLASS } from '../../../lib/modalTitle'
import { cloudBuildDialogOpen } from './surface'

const BUILD_PARTS = ['Custom nodes', 'Models'] as const

const name = ref('')

watch(cloudBuildDialogOpen, (open) => {
  if (open) name.value = ''
})

function close(): void {
  cloudBuildDialogOpen.value = false
}
</script>

<template>
  <DesktopDialogSurface
    :open="cloudBuildDialogOpen"
    aria-label="Create a cloud build"
    data-testid="explore-cloud-build-dialog"
    overlay-class="fixed inset-0 z-[1000] grid place-items-center bg-media-overlay p-[clamp(16px,4vw,48px)]"
    content-class="relative grid w-[min(760px,100%)] grid-cols-[2fr_3fr] overflow-hidden rounded-panel border border-solid border-border bg-card text-foreground shadow-[var(--modal-surface-shadow)] max-[640px]:grid-cols-1"
    @close="close"
  >
    <div class="flex flex-col justify-between gap-10 bg-background p-8 max-[640px]:hidden">
      <BuildDeviceArt kind="cloud" :glow="HOME_BUILD_TONES.tide.glow" class="h-auto w-30" />
      <div>
        <p class="m-0 text-lg font-semibold">Comfy Cloud</p>
        <p class="m-0 mt-1 text-sm text-muted-foreground">Runs on a cloud GPU</p>
      </div>
    </div>
    <div class="relative flex min-h-110 flex-col p-8">
      <Button
        variant="muted-textonly"
        size="icon"
        class="absolute top-4 right-4"
        aria-label="Close"
        @click="close"
      >
        <X :size="18" aria-hidden="true" />
      </Button>
      <h2 class="m-0 pr-10" :class="MODAL_TITLE_CLASS">Create a cloud build</h2>
      <p class="m-0 mt-2 text-sm text-muted-foreground">
        Start small. Add only the nodes and models you need.
      </p>
      <p class="m-0 mt-7 mb-2 text-[13px]/5 font-medium">Name</p>
      <BaseInput
        v-model="name"
        class="h-10"
        placeholder="Name your build"
        aria-label="Name"
        data-initial-focus
      />
      <div
        class="mt-5 flex flex-col divide-y divide-solid divide-border rounded-lg border border-solid border-border"
      >
        <Button
          v-for="part in BUILD_PARTS"
          :key="part"
          variant="textonly"
          size="unset"
          class="h-12 justify-between rounded-none px-4 text-sm font-normal first:rounded-t-lg last:rounded-b-lg"
        >
          {{ part }}
          <span class="flex items-center gap-2 text-muted-foreground">
            None yet
            <ChevronRight :size="15" aria-hidden="true" />
          </span>
        </Button>
      </div>
      <div class="mt-auto flex justify-end pt-8">
        <Button variant="inverted" size="lg" class="gap-1.5" @click="close">
          Choose a GPU
          <ChevronRight :size="15" aria-hidden="true" />
        </Button>
      </div>
    </div>
  </DesktopDialogSurface>
</template>
