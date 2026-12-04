<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ChevronDown, Pencil } from 'lucide-vue-next'
import Input from '../../ui/Input.vue'
import Tooltip from '../../ui/Tooltip.vue'
import MarItemMenu from '../pages/MarItemMenu.vue'
import MarRunOn from '../runOn/MarRunOn.vue'
import type { MenuLine } from '../pages/menu'
import type { ProtoInstance } from '../../mock'
import HomeBuildChip from './HomeBuildChip.vue'

/**
 * The Agent page's header row (Alex 12-04): the chat's title with a chevron
 * (its menu: Rename, Pin, Archive, Delete), then its build, then the page's
 * own controls. Compact, on Mar's page grid: her titles' inset
 * (--mar-page-x) and line (10px under the page's top, 40px tall). The build
 * is picked until the first message; after that it's the chat's, shown with
 * a status dot (another build is a new chat, from the sidebar).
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
  /** The title menu's lines after Rename (Pin, Archive, Delete…). */
  lines?: MenuLine[]
  unpicked?: string
  renamable?: boolean
}>()
const emit = defineEmits<{
  picked: []
  rename: [title: string]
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
    <MarItemMenu v-else-if="menu.length" :lines="menu" label="Chat" align="start">
      <template #trigger>
        <button type="button" class="hch-title-btn" :aria-label="`${shown}, chat menu`">
          <Tooltip :content="shown" :disabled="shown.length < 40">
            <h1 class="hch-title">{{ shown }}</h1>
          </Tooltip>
          <ChevronDown :size="15" class="shrink-0 text-muted-foreground" />
        </button>
      </template>
    </MarItemMenu>
    <h1 v-else class="hch-title">{{ shown }}</h1>
    <span class="text-subtle-foreground" aria-hidden="true">·</span>
    <HomeBuildChip v-if="locked && build" :build />
    <template v-else>
      <MarRunOn data-testid="agent-build-picker" :unpicked @picked="emit('picked')" />
      <HomeBuildChip v-if="build && build.kind === 'local'" :build bare />
    </template>
    <div class="ml-auto flex shrink-0 items-center gap-2">
      <slot />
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
:root .proto-ui.proto-ui.proto-ui .hch-title-btn {
  display: inline-flex;
  min-width: 0;
  height: 32px;
  align-items: center;
  gap: 4px;
  margin-left: -8px;
  padding: 0 6px 0 8px;
  border-radius: var(--radius-control, 8px);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hch-title-btn:hover,
:root .proto-ui.proto-ui.proto-ui .hch-title-btn[data-state='open'] {
  background: var(--color-secondary-background-hover);
}
</style>
