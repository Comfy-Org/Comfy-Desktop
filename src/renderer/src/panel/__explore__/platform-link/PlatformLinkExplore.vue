<script setup lang="ts">
import OptionAccountMenu from './OptionAccountMenu.vue'
import OptionBuildsHeader from './OptionBuildsHeader.vue'
import OptionSidebarRow from './OptionSidebarRow.vue'
import PlatformLinkSwitcher from './PlatformLinkSwitcher.vue'
import { platformVariant } from './variant'

const { place, collapsed = false } = defineProps<{
  place: 'sidebar' | 'account' | 'builds'
  collapsed?: boolean
}>()

const switcherShown = import.meta.env.DEV
</script>

<template>
  <PlatformLinkSwitcher v-if="switcherShown && place === 'sidebar'" />
  <OptionSidebarRow
    v-if="place === 'sidebar' && platformVariant === 'sidebar'"
    :collapsed="collapsed"
  />
  <OptionAccountMenu v-else-if="place === 'account' && platformVariant === 'account'" />
  <OptionBuildsHeader v-else-if="place === 'builds' && platformVariant === 'builds'" />
</template>
