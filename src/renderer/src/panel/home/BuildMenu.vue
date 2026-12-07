<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import { DESTRUCTIVE_MENU_ITEM_CLASS } from '../../lib/destructiveStyles'
import { useBuildMenu } from './useBuildMenu'
import type { Installation } from '../../types/ipc'

export interface BuildMenuAnchor {
  getBoundingClientRect: () => DOMRect
}

const {
  build,
  anchor,
  align = 'start',
  returnFocus = null,
  whyCloud = false
} = defineProps<{
  build: Installation
  anchor: BuildMenuAnchor
  align?: 'start' | 'end'
  returnFocus?: HTMLElement | null
  whyCloud?: boolean
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ 'why-cloud': [] }>()

const { items, run } = useBuildMenu(() => build, { whyCloud: () => whyCloud })

const reference = computed(() => anchor)

function focusTrigger(): void {
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
}

const FOCUS_MOVES_ON = new Set(['rename'])
let focusMovesOn = false

function select(id: string): void {
  if (id === 'why-cloud') return emit('why-cloud')
  if (id === 'delete') focusTrigger()
  focusMovesOn = FOCUS_MOVES_ON.has(id)
  void run(id)
}

function onCloseAutoFocus(event: Event): void {
  if (focusMovesOn) {
    focusMovesOn = false
    event.preventDefault()
    return
  }
  if (!returnFocus?.isConnected) return
  event.preventDefault()
  const active = document.activeElement
  if (active instanceof HTMLElement && active.closest('[role="dialog"], [role="alertdialog"]')) {
    return
  }
  focusTrigger()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  open.value = false
}

function onWindowBlur(): void {
  if (open.value) open.value = false
}
onMounted(() => window.addEventListener('blur', onWindowBlur))
onBeforeUnmount(() => window.removeEventListener('blur', onWindowBlur))
</script>

<template>
  <Menu
    v-model:open="open"
    :modal="false"
    :reference="reference"
    :align="align"
    :collision-padding="4"
    :side-offset="4"
    class="z-[10000] w-[232px]"
    data-testid="build-menu"
    :data-build-id="build.id"
    @keydown.capture="onKeydown"
    @close-auto-focus="onCloseAutoFocus"
  >
    <template #trigger><span hidden aria-hidden="true" /></template>
    <template v-for="item in items" :key="item.id">
      <MenuSeparator v-if="item.separator" />
      <MenuItem
        :class="item.danger && DESTRUCTIVE_MENU_ITEM_CLASS"
        :disabled="item.disabled"
        :text-value="item.label"
        :title="item.disabled ? item.title : item.hint"
        :data-testid="`build-menu-${item.id}`"
        @select="select(item.id)"
      >
        <component
          :is="item.icon"
          v-if="item.icon"
          :size="15"
          class="shrink-0"
          aria-hidden="true"
        />
        {{ item.label }}
      </MenuItem>
    </template>
  </Menu>
</template>
