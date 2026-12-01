<script setup lang="ts">
import OptionAccountMenu from './OptionAccountMenu.vue'
import OptionBuildMeta from './OptionBuildMeta.vue'
import OptionBuildsHeader from './OptionBuildsHeader.vue'
import PlatformLinkSwitcher from './PlatformLinkSwitcher.vue'
import { buildPageVariant } from './variant'

const { place } = defineProps<{
  place: 'account' | 'builds' | 'build-meta'
}>()

const switcherShown = import.meta.env.DEV
</script>

<template>
  <OptionAccountMenu v-if="place === 'account'" />
  <OptionBuildsHeader v-else-if="place === 'builds'" />
  <template v-else-if="place === 'build-meta'">
    <PlatformLinkSwitcher v-if="switcherShown" />
    <OptionBuildMeta v-if="buildPageVariant === 'meta'" />
  </template>
</template>
