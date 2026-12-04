<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ChevronDown, Pencil, Plus } from 'lucide-vue-next'
import Input from '../../ui/Input.vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import Tooltip from '../../ui/Tooltip.vue'
import MarItemMenu from '../pages/MarItemMenu.vue'
import MarRunOn from '../runOn/MarRunOn.vue'
import type { MenuLine } from '../pages/menu'
import type { ProtoInstance } from '../../mock'
import { instances } from '../../useProto'

/**
 * The Agent page's header row (Alex 12-04): the chat's title, then the
 * build it runs on, then the page's own controls and the chat's ⋯ menu.
 * Compact (the chat needs the height), on Mar's page grid: her titles'
 * left inset (--mar-page-x) and line (10px under the page's top, 40px tall). The build can be picked until the first message;
 * after that it's the chat's (a chat stays on one build), and its menu
 * starts a new chat on another build instead.
 */
const {
  title,
  build,
  locked = false,
  lines = [],
  unpicked,
  renamable = true
} = defineProps<{
  title: string
  build?: ProtoInstance
  locked?: boolean
  /** The chat's ⋯ lines after Rename (Pin, Archive, Delete…). */
  lines?: MenuLine[]
  unpicked?: string
  renamable?: boolean
}>()
const emit = defineEmits<{
  picked: []
  rename: [title: string]
  newOn: [id: string]
}>()

const shown = computed(() => title.trim() || 'New chat')
const editing = ref(false)
const draft = ref('')
const field = ref<InstanceType<typeof Input>>()
async function startRename(): Promise<void> {
  draft.value = shown.value
  editing.value = true
  await nextTick()
  field.value?.focus()
  field.value?.select()
}
function save(): void {
  if (!editing.value) return
  editing.value = false
  if (draft.value.trim() && draft.value.trim() !== title) emit('rename', draft.value.trim())
}
const menu = computed<MenuLine[]>(() =>
  title && renamable
    ? [{ label: 'Rename', icon: Pencil, run: () => void startRename() }, ...lines]
    : []
)
const others = computed(() => instances.value.filter((i) => i.id !== build?.id))
const buildMenu = computed<MenuLine[]>(() => [
  {
    label: 'New chat on another build',
    icon: Plus,
    sub: others.value.map((i) => ({ label: i.name, run: () => emit('newOn', i.id) }))
  }
])
</script>

<template>
  <header class="hch" data-testid="chat-header">
    <slot name="lead" />
    <Input
      v-if="editing"
      ref="field"
      v-model="draft"
      size="md"
      class="max-w-80"
      aria-label="Rename chat"
      @keydown.enter.prevent="save"
      @keydown.esc.prevent="editing = false"
      @blur="save"
    />
    <Tooltip v-else :content="shown" :disabled="shown.length < 40">
      <h1 class="hch-title">{{ shown }}</h1>
    </Tooltip>
    <span class="text-subtle-foreground" aria-hidden="true">·</span>
    <MarItemMenu v-if="locked && build" :lines="buildMenu" label="Chat's build" align="start">
      <template #trigger>
        <button type="button" class="hch-build" :aria-label="`Runs on ${build.name}`">
          <LocationIcon :kind="build.kind" :size="14" />{{ build.name }}<ChevronDown :size="13" />
        </button>
      </template>
    </MarItemMenu>
    <MarRunOn v-else data-testid="agent-build-picker" :unpicked @picked="emit('picked')" />
    <div class="ml-auto flex shrink-0 items-center gap-2">
      <slot />
      <MarItemMenu v-if="menu.length" :lines="menu" label="Chat actions" />
    </div>
  </header>
</template>

<style scoped>
.hch {
  display: flex;
  height: 40px;
  min-width: 0;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 0 var(--mar-page-x, 44px);
}
.hch-title {
  min-width: 0;
  max-width: 28rem;
  margin: 0;
  overflow: hidden;
  font-size: var(--text-base);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hch-build {
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border-radius: var(--radius-control, 8px);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .hch-build:hover,
:root .proto-ui.proto-ui.proto-ui .hch-build[data-state='open'] {
  background: var(--color-secondary-background-hover);
  color: var(--color-base-foreground);
}
</style>
