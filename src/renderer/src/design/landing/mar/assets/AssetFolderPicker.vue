<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, Folder, Search } from 'lucide-vue-next'
import { DropdownMenuItem, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import { menuItem } from '../../ui/menu.styles'
import AssetFolderBranch from './AssetFolderBranch.vue'
import type { FolderNode } from './AssetFolderBranch.vue'

const model = defineModel<string>({ required: true })
const { folders } = defineProps<{
  folders: { id: string; name: string; above: string; depth: number; count: number }[]
}>()
const open = ref(false)
const q = ref('')
const searching = computed(() => !!q.value.trim())
const match = (s: string): boolean => s.toLowerCase().includes(q.value.trim().toLowerCase())
const ALL = 'All files'
const found = computed(() => folders.filter((f) => match(`${f.above} / ${f.name}`)))
const allShown = computed(() => match(ALL))
const here = computed(() => folders.find((f) => f.id === model.value))
const tree = computed<FolderNode[]>(() => {
  const roots: FolderNode[] = []
  const stack: { depth: number; node: FolderNode }[] = []
  for (const f of folders) {
    const node: FolderNode = { id: f.id, name: f.name, children: [] }
    while (stack.length && stack[stack.length - 1]!.depth >= f.depth) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parent.node.children.push(node)
    else roots.push(node)
    stack.push({ depth: f.depth, node })
  }
  return roots
})
function pick(id: string): void {
  model.value = id
  open.value = false
}
</script>

<template>
  <DropdownMenuRoot v-model:open="open" :modal="false" @update:open="(o) => !o && (q = '')">
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        :class="
          cn(
            fieldVariants({}),
            'mar-asset-folder w-auto max-w-60 min-w-0 cursor-pointer gap-2 pr-2 outline-none focus-visible:border-border-focus data-[state=open]:border-border-strong'
          )
        "
        aria-label="Folder"
        :title="here ? [here.above, here.name].filter(Boolean).join(' / ') : ALL"
      >
        <Folder :size="14" class="shrink-0 text-subtle-foreground" />
        <span class="min-w-0 truncate">{{ here?.name ?? ALL }}</span>
        <ChevronDown :size="13" class="ml-auto shrink-0 text-subtle-foreground" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="flex max-h-80 w-64 min-w-0 flex-col overflow-y-auto">
      <label class="afm-search" style="padding-inline: 10px">
        <Search :size="14" />
        <input
          v-model="q"
          placeholder="Find a folder..."
          aria-label="Find a folder"
          @keydown.stop
        />
      </label>
      <div class="afm-sep" />
      <DropdownMenuItem
        v-if="allShown"
        :class="cn(menuItem, 'w-full gap-3', model === '' && 'bg-secondary-background')"
        @select="pick('')"
      >
        <span class="min-w-0 flex-1 truncate">{{ ALL }}</span>
        <Check v-if="model === ''" :size="14" class="shrink-0 text-base-foreground" />
      </DropdownMenuItem>
      <AssetFolderBranch
        v-if="!searching"
        :nodes="tree"
        :picked="model"
        @pick="pick"
        @open="(id) => (model = id)"
      />
      <template v-else>
        <DropdownMenuItem
          v-for="f in found"
          :key="f.id"
          :class="cn(menuItem, 'w-full gap-3', f.id === model && 'bg-secondary-background')"
          @select="pick(f.id)"
        >
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="min-w-0 truncate">{{ f.name }}</span>
            <span v-if="f.above" class="min-w-0 truncate text-xs text-subtle-foreground">{{
              f.above
            }}</span>
          </span>
          <Check v-if="f.id === model" :size="14" class="shrink-0 text-base-foreground" />
        </DropdownMenuItem>
        <p v-if="!allShown && !found.length" class="afm-none">No matching folders</p>
      </template>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>
