<script setup lang="ts">
import { Check, ChevronRight } from 'lucide-vue-next'
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubTrigger } from 'reka-ui'
import DropdownMenuSubContent from '../../ui/DropdownMenuSubContent.vue'
import { cn } from '../../ui/cn'
import { menuItem } from '../../ui/menu.styles'

export interface FolderNode {
  id: string
  name: string
  children: FolderNode[]
}

const { nodes, picked } = defineProps<{ nodes: FolderNode[]; picked: string }>()
const emit = defineEmits<{ pick: [id: string] }>()
const holds = (n: FolderNode, id: string): boolean =>
  n.children.some((c) => c.id === id || holds(c, id))
</script>

<template>
  <template v-for="n in nodes" :key="n.id">
    <DropdownMenuSub v-if="n.children.length">
      <DropdownMenuSubTrigger
        :class="
          cn(
            menuItem,
            'w-full gap-3 data-[state=open]:bg-secondary-background',
            n.id === picked && 'bg-secondary-background'
          )
        "
        @click="emit('pick', n.id)"
      >
        <span :class="cn('min-w-0 flex-1 truncate', holds(n, picked) && 'text-base-foreground')">{{
          n.name
        }}</span>
        <Check v-if="n.id === picked" :size="14" class="shrink-0 text-base-foreground" />
        <ChevronRight :size="13" class="shrink-0 text-subtle-foreground" />
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <AssetFolderBranch :nodes="n.children" :picked="picked" @pick="emit('pick', $event)" />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    <DropdownMenuItem
      v-else
      :class="cn(menuItem, 'w-full gap-3', n.id === picked && 'bg-secondary-background')"
      @select="emit('pick', n.id)"
    >
      <span class="min-w-0 flex-1 truncate">{{ n.name }}</span>
      <Check v-if="n.id === picked" :size="14" class="shrink-0 text-base-foreground" />
    </DropdownMenuItem>
  </template>
</template>
