<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Archive, MessageSquare, Pencil, Pin, PinOff, Trash2 } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import Input from '../../ui/Input.vue'
import MarItemMenu from '../pages/MarItemMenu.vue'
import type { MenuLine } from '../pages/menu'
import { homeAgentFullScreen, openSavedChat } from './homeAgent'
import {
  archiveChat,
  deleteChat,
  openDemoChat,
  renameChat,
  togglePin,
  type RecentRow
} from './recentChats'
import { subagents } from './subagents'

/**
 * One chat in the agent sidebar's Recent (milestone 12): the row opens it;
 * a ⋯ on hover or keyboard focus (and while open) has Rename, Pin,
 * Archive, Delete (Mar's MarItemMenu, its in-menu confirm for Delete).
 */
const { row } = defineProps<{ row: RecentRow }>()
const menuOpen = ref(false)
const editing = ref(false)
const draft = ref('')
const field = ref<InstanceType<typeof Input>>()

const on = computed(() => row.kind === 'open' && !subagents.shown)
function openChat(): void {
  subagents.shown = false
  if (row.kind === 'open') homeAgentFullScreen()
  else if (row.kind === 'kept') openSavedChat()
  else openDemoChat(row.key)
}
async function startRename(): Promise<void> {
  draft.value = row.title
  menuOpen.value = false
  editing.value = true
  await nextTick()
  field.value?.focus()
  field.value?.select()
}
function save(): void {
  if (!editing.value) return
  editing.value = false
  renameChat(row, draft.value)
}
const lines = computed<MenuLine[]>(() => [
  { label: 'Rename', icon: Pencil, run: () => void startRename() },
  {
    label: row.pinned ? 'Unpin' : 'Pin',
    icon: row.pinned ? PinOff : Pin,
    run: () => togglePin(row)
  },
  'sep',
  { label: 'Archive', icon: Archive, run: () => archiveChat(row) },
  {
    label: 'Delete',
    icon: Trash2,
    danger: true,
    confirm: { text: `Delete “${row.title}”? This can't be undone.`, yes: 'Delete' },
    run: () => deleteChat(row)
  }
])
</script>

<template>
  <div class="group relative">
    <Input
      v-if="editing"
      ref="field"
      v-model="draft"
      size="md"
      class="mx-1 my-px"
      :aria-label="`Rename ${row.title}`"
      @keydown.enter.prevent="save"
      @keydown.esc.prevent="editing = false"
      @blur="save"
    />
    <Button
      v-else
      variant="ghost"
      class="h-8 w-full justify-start gap-2.5 px-3 pr-9 text-sm font-normal"
      :class="on && 'bg-secondary-background-hover text-base-foreground'"
      :title="row.build ? `${row.title} · ${row.build}` : row.title"
      @click="openChat"
      ><MessageSquare :size="14" /><span class="sidebar-label truncate text-left">{{
        row.title
      }}</span></Button
    >
    <span
      v-show="!editing"
      class="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      :class="menuOpen && 'opacity-100'"
    >
      <MarItemMenu v-model:open="menuOpen" :lines :label="`More for ${row.title}`" />
    </span>
  </div>
</template>
