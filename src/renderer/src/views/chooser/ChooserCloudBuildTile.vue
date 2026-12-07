<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { computed, shallowRef, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { CircleStop, Download, Ellipsis, ExternalLink, Link, Play, Trash2 } from '@lucide/vue'
import BuildDeviceArt from '../../panel/home/BuildDeviceArt.vue'
import TruncatedText from '../../components/TruncatedText.vue'
import { HOME_BUILD_TONES } from '../../panel/home/homeBuild'
import { DESTRUCTIVE_MENU_ITEM_CLASS } from '../../lib/destructiveStyles'
import { joinDistinctFacts } from '../../lib/formatting'
import type { DevPlatformCloudBuild } from '../../types/ipc'
import { isChangingStatus } from '../../lib/cloudBuildStatus'

export type CloudBuildMenuAction = 'start' | 'stop' | 'install' | 'manage' | 'copy-link' | 'delete'

interface MenuEntry {
  id: CloudBuildMenuAction
  label: string
  icon: Component
  disabled?: boolean
  separator?: boolean
  danger?: boolean
}

const {
  cloudBuild,
  installsHere = false,
  startsDeployments = true
} = defineProps<{
  cloudBuild: DevPlatformCloudBuild
  installsHere?: boolean
  startsDeployments?: boolean
}>()
const emit = defineEmits<{
  open: [cloudBuild: DevPlatformCloudBuild]
  action: [cloudBuild: DevPlatformCloudBuild, action: CloudBuildMenuAction]
}>()

const { t } = useI18n()
const tone = HOME_BUILD_TONES.tide

const statusLabel = computed(() => t(`devPlatform.managedBuilds.status.${cloudBuild.status}`))
const isRunning = computed(() => cloudBuild.status === 'running')
const isStopped = computed(() => cloudBuild.status === 'stopped')
const isChanging = computed(() => isChangingStatus(cloudBuild.status))
const STOPPED_GLOW = '#6b6b6b'
const canOpen = computed(() => startsDeployments || cloudBuild.status === 'running')
const canStart = computed(() => cloudBuild.status === 'stopped' && startsDeployments)
const canStop = computed(() => cloudBuild.status !== 'stopped' && cloudBuild.status !== 'stopping')

const metaFacts = computed(() => [
  t('devPlatform.managedBuilds.comfyCloud'),
  cloudBuild.version !== undefined
    ? t('devPlatform.build.version', { version: cloudBuild.version })
    : ''
])
const metaPrefix = computed(() => joinDistinctFacts(metaFacts.value))
const metaName = computed(() => {
  const name = cloudBuild.deploymentName?.trim() ?? ''
  const lower = name.toLocaleLowerCase()
  return metaFacts.value.some((fact) => fact.toLocaleLowerCase() === lower) ? '' : name
})
const metaLine = computed(() => joinDistinctFacts([...metaFacts.value, metaName.value]))

const startEntries = computed<MenuEntry[]>(() =>
  startsDeployments
    ? [
        {
          id: 'start',
          label: t('devPlatform.managedBuilds.menu.start'),
          icon: Play,
          disabled: !canStart.value
        }
      ]
    : []
)

const stopEntries = computed<MenuEntry[]>(() =>
  startsDeployments
    ? [
        {
          id: 'stop',
          label: t('devPlatform.managedBuilds.menu.stop'),
          icon: CircleStop,
          disabled: !canStop.value
        }
      ]
    : []
)

const deleteEntries = computed<MenuEntry[]>(() =>
  startsDeployments
    ? [
        {
          id: 'delete',
          label: t('devPlatform.managedBuilds.menu.delete'),
          icon: Trash2,
          danger: true,
          separator: true
        }
      ]
    : []
)

const menuItems = computed<MenuEntry[]>(() => [
  ...startEntries.value,
  ...stopEntries.value,
  {
    id: 'install',
    label: t('devPlatform.managedBuilds.menu.installHere'),
    icon: Download,
    disabled: !installsHere,
    separator: true
  },
  {
    id: 'manage',
    label: t('devPlatform.managedBuilds.menu.manageOnPlatform'),
    icon: ExternalLink
  },
  { id: 'copy-link', label: t('devPlatform.managedBuilds.menu.copyLink'), icon: Link },
  ...deleteEntries.value
])

const menuOpen = shallowRef(false)
const moreButton = shallowRef<HTMLElement | null>(null)
const menuAnchor = computed(() => {
  const button = moreButton.value
  return button ? { getBoundingClientRect: () => button.getBoundingClientRect() } : undefined
})

function openMenu(event: MouseEvent): void {
  moreButton.value = event.currentTarget as HTMLElement
  menuOpen.value = !menuOpen.value
}

function focusMoreButton(): void {
  const button = moreButton.value
  if (button?.isConnected) button.focus({ preventScroll: true })
}

function onCloseAutoFocus(event: Event): void {
  if (!moreButton.value?.isConnected) return
  event.preventDefault()
  const active = document.activeElement
  if (active instanceof HTMLElement && active.closest('[role="dialog"], [role="alertdialog"]')) {
    return
  }
  focusMoreButton()
}

function onMenuKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  menuOpen.value = false
}

function select(action: CloudBuildMenuAction): void {
  menuOpen.value = false
  emit('action', cloudBuild, action)
}
</script>

<template>
  <div
    class="chooser-tile chooser-tile--cloud-build group/tile relative flex h-25 min-w-0 items-center gap-[18px] overflow-hidden rounded-2xl bg-card bg-[linear-gradient(180deg,var(--build-card-sheen),transparent_40%)] [box-shadow:var(--build-card-highlight)] px-[18px] transition-colors select-none"
    :class="canOpen && 'cursor-pointer hover:bg-(--build-card-hover)'"
    :data-testid="`managed-build-cloud-${cloudBuild.deploymentId}`"
  >
    <button
      v-if="canOpen"
      type="button"
      class="absolute inset-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      :aria-label="`${cloudBuild.name}, ${t('chooser.openInstall')}`"
      data-testid="managed-build-cloud-open"
      @click.stop="emit('open', cloudBuild)"
    />
    <span
      v-if="!isStopped"
      class="pointer-events-none absolute inset-0 origin-[8%_0%] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/tile:scale-[2.6] group-has-[:focus-visible]/tile:scale-[2.6] motion-reduce:transition-none"
      :style="{
        background: `radial-gradient(60% 130% at 8% 0%, rgb(${tone.tint} / 0.3), rgb(${tone.tint} / 0) 70%)`
      }"
      aria-hidden="true"
    />
    <BuildDeviceArt
      class="chooser-tile-icon pointer-events-none relative shrink-0"
      kind="cloud"
      :glow="isStopped ? STOPPED_GLOW : tone.glow"
    />
    <div
      class="chooser-tile-body pointer-events-none relative flex min-w-0 flex-1 flex-col"
      :class="
        isStopped
          ? ['group-hover/tile:pr-32 group-focus-within/tile:pr-32', menuOpen && 'pr-32']
          : ['group-hover/tile:pr-10 group-focus-within/tile:pr-10', menuOpen && 'pr-10']
      "
    >
      <div class="flex h-4 min-w-0 items-center gap-1.5 text-xs/4 text-muted-foreground">
        <span
          v-if="isRunning"
          class="size-1.5 shrink-0 rounded-full bg-[#59d38c] shadow-[0_0_0_3px_rgb(89_211_140/0.36)]"
          aria-hidden="true"
        />
        <span
          v-else-if="isChanging"
          class="size-1.5 shrink-0 animate-status-starting rounded-full bg-status-starting shadow-[0_0_0_3px_rgb(245_158_11/0.36)] motion-reduce:animate-none"
          data-testid="managed-build-cloud-changing"
          aria-hidden="true"
        />
        <span class="truncate" data-testid="managed-build-cloud-status">{{ statusLabel }}</span>
      </div>
      <div class="chooser-tile-name-row mt-1 flex min-w-0 items-center">
        <TruncatedText
          class="chooser-tile-name mt-0 block max-w-full min-w-0 text-[15px]/[21px] font-semibold text-foreground [&.tooltip-wrap]:block"
          :text="cloudBuild.name"
        />
      </div>
      <span
        class="chooser-tile-meta-line mt-0.5 flex min-w-0 text-xs/[17px] text-subtle-foreground"
        :title="metaLine"
        data-testid="managed-build-cloud-meta"
      >
        <span class="min-w-0 truncate">{{ metaPrefix }}</span>
        <span v-if="metaName" class="max-w-full min-w-0 shrink-0 truncate"
          ><span v-if="metaPrefix" aria-hidden="true">&nbsp;·&nbsp;</span>{{ metaName }}</span
        >
      </span>
    </div>
    <Button
      v-if="isStopped && startsDeployments"
      type="button"
      variant="secondary"
      size="md"
      class="absolute top-1/2 right-[50px] -translate-y-1/2 gap-1.5 px-3 text-[13px]/5 opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none"
      :class="menuOpen && 'opacity-100'"
      data-testid="managed-build-cloud-start"
      @click.stop="emit('action', cloudBuild, 'start')"
    >
      <Play :size="14" aria-hidden="true" />
      {{ t('devPlatform.managedBuilds.menu.start') }}
    </Button>
    <Button
      type="button"
      variant="muted-textonly"
      size="unset"
      class="chooser-tile-kebab absolute top-1/2 right-2.5 size-8 -translate-y-1/2 rounded-lg p-0 opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100 motion-reduce:transition-none"
      :class="menuOpen && 'opacity-100'"
      :title="t('chooser.moreActions')"
      :aria-label="t('chooser.moreActions')"
      data-testid="managed-build-cloud-menu"
      @click.stop="openMenu"
    >
      <Ellipsis :size="15" aria-hidden="true" />
    </Button>
    <Menu
      v-if="menuAnchor"
      v-model:open="menuOpen"
      :modal="false"
      :reference="menuAnchor"
      align="end"
      :collision-padding="4"
      :side-offset="4"
      class="z-[10000] w-[232px]"
      data-testid="cloud-build-menu"
      @keydown.capture="onMenuKeydown"
      @close-auto-focus="onCloseAutoFocus"
    >
      <template #trigger><span hidden aria-hidden="true" /></template>
      <template v-for="(item, index) in menuItems" :key="item.id">
        <MenuSeparator v-if="item.separator && index > 0" />
        <MenuItem
          :class="item.danger && DESTRUCTIVE_MENU_ITEM_CLASS"
          :disabled="item.disabled"
          :text-value="item.label"
          :data-testid="`cloud-build-menu-${item.id}`"
          @select="select(item.id)"
        >
          <component :is="item.icon" :size="15" class="shrink-0" aria-hidden="true" />
          {{ item.label }}
        </MenuItem>
      </template>
    </Menu>
  </div>
</template>
