<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import OptionAccountMenu from './OptionAccountMenu.vue'
import OptionBuildMeta from './OptionBuildMeta.vue'
import OptionBuildsHeader from './OptionBuildsHeader.vue'
import CloudBuildDialog from './CloudBuildDialog.vue'
import PlatformLinkSwitcher from './PlatformLinkSwitcher.vue'
import { buildPagesOpen, buildPageVariant } from './variant'

const { place } = defineProps<{
  place: 'account' | 'builds' | 'build-meta' | 'overlays'
}>()

const switcherShown = import.meta.env.DEV

onMounted(() => {
  if (place === 'build-meta') buildPagesOpen.value++
})
onUnmounted(() => {
  if (place === 'build-meta') buildPagesOpen.value--
})
</script>

<template>
  <OptionAccountMenu v-if="place === 'account'" />
  <OptionBuildsHeader v-else-if="place === 'builds'" />
  <OptionBuildMeta v-else-if="place === 'build-meta' && buildPageVariant === 'meta'" />
  <template v-else-if="place === 'overlays'">
    <PlatformLinkSwitcher v-if="switcherShown" />
    <CloudBuildDialog />
  </template>
</template>
