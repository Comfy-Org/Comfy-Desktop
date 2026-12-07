<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Download } from '@lucide/vue'
import BuildDeviceArt from '../../panel/home/BuildDeviceArt.vue'
import TruncatedText from '../../components/TruncatedText.vue'
import { useLocalDeviceKind } from '../../composables/useLocalDeviceKind'
import { joinDistinctFacts } from '../../lib/formatting'
import { isCloudOnlyBuild } from '../../lib/cloudOnlyBuild'
import RunOnCloudButton from './RunOnCloudButton.vue'
import type { DevPlatformBuild } from '../../types/ipc'

const AVAILABLE_GLOW = '#6b6b6b'
const BYTES_PER_GB = 1e9

const { build, runsOnCloud = true } = defineProps<{
  build: DevPlatformBuild
  runsOnCloud?: boolean
}>()
const emit = defineEmits<{
  install: [build: DevPlatformBuild]
  'run-on-cloud': [build: DevPlatformBuild]
}>()

const { t } = useI18n()
const localDeviceKind = useLocalDeviceKind()

const installsHere = computed(() => build.state === 'installable')
const actionsPadding = computed(() => {
  if (installsHere.value && runsOnCloud) {
    return 'group-hover/tile:pr-[220px] group-focus-within/tile:pr-[220px]'
  }
  if (installsHere.value || runsOnCloud) {
    return 'group-hover/tile:pr-[128px] group-focus-within/tile:pr-[128px]'
  }
  return ''
})
const artKind = computed(() => (isCloudOnlyBuild(build) ? 'cloud' : localDeviceKind.value))

const statusLabel = computed(() =>
  t(
    installsHere.value
      ? 'devPlatform.managedBuilds.notInstalled'
      : 'devPlatform.managedBuilds.notAvailableHere'
  )
)

const metaLine = computed(() =>
  joinDistinctFacts([
    build.version ? t('devPlatform.build.version', { version: build.version }) : '',
    build.creatorName ?? '',
    installsHere.value && typeof build.sizeBytes === 'number'
      ? t('devPlatform.managedBuilds.sizeGb', {
          size: (build.sizeBytes / BYTES_PER_GB).toFixed(1)
        })
      : ''
  ])
)
</script>

<template>
  <div
    class="chooser-tile chooser-tile--available group/tile relative flex h-25 min-w-0 items-center gap-[18px] overflow-hidden rounded-2xl px-[18px] outline-1 -outline-offset-1 outline-foreground/20 outline-dashed select-none"
    :data-testid="`managed-build-available-${build.id}`"
  >
    <BuildDeviceArt
      class="chooser-tile-icon pointer-events-none relative shrink-0 opacity-40"
      :kind="artKind"
      :glow="AVAILABLE_GLOW"
    />
    <div class="chooser-tile-body relative flex min-w-0 flex-1 flex-col" :class="actionsPadding">
      <div class="flex h-4 min-w-0 items-center text-xs/4 text-muted-foreground">
        <span class="truncate">{{ statusLabel }}</span>
      </div>
      <div class="chooser-tile-name-row mt-1 flex min-w-0 items-center">
        <TruncatedText
          class="chooser-tile-name mt-0 block max-w-full min-w-0 text-[15px]/[21px] font-semibold text-muted-foreground [&.tooltip-wrap]:block"
          :text="build.name"
        />
      </div>
      <span
        v-if="metaLine"
        class="chooser-tile-meta-line mt-0.5 truncate text-xs/[17px] text-subtle-foreground"
        >{{ metaLine }}</span
      >
    </div>
    <div
      class="absolute right-[18px] flex items-center gap-2 opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 motion-reduce:transition-none"
    >
      <Button
        v-if="installsHere"
        type="button"
        variant="secondary"
        size="md"
        class="gap-1.5 px-3 text-[13px]/5"
        :aria-label="`${t('devPlatform.managedBuilds.install')} ${build.name}`"
        data-testid="managed-build-install"
        @click="emit('install', build)"
      >
        <Download :size="14" aria-hidden="true" />
        {{ t('devPlatform.managedBuilds.install') }}
      </Button>
      <RunOnCloudButton v-if="runsOnCloud" @run="emit('run-on-cloud', build)" />
    </div>
  </div>
</template>
