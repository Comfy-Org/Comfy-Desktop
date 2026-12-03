<script setup lang="ts">
import { ref } from 'vue'
import { Check, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import {
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from 'reka-ui'
import { cn } from '../../ui/cn'
import { floatingSurface, menuItem } from '../../ui/menu.styles'
import { PORTAL_TO } from '../../ui/portal'

export interface FolderNode {
  id: string
  name: string
  children: FolderNode[]
}

const { nodes, picked } = defineProps<{ nodes: FolderNode[]; picked: string }>()
const emit = defineEmits<{ pick: [id: string]; open: [id: string] }>()
const trails = ref<Record<string, FolderNode[]>>({})
const lift = ref<Record<string, number>>({})
function measure(id: string, e: MouseEvent | FocusEvent): void {
  const row = e.currentTarget as HTMLElement | null
  const menu = row?.closest('[role="menu"]')
  if (!row || !menu) return
  const top = menu.getBoundingClientRect().top + menu.clientTop
  lift.value = { ...lift.value, [id]: top - row.getBoundingClientRect().top - 1 }
}
const here = (n: FolderNode): FolderNode => trails.value[n.id]?.at(-1) ?? n
const up = (n: FolderNode): FolderNode | undefined => {
  const t = trails.value[n.id] ?? []
  return t.length ? (t.at(-2) ?? n) : undefined
}
function into(root: FolderNode, c: FolderNode, e: Event): void {
  e.preventDefault()
  trails.value = { ...trails.value, [root.id]: [...(trails.value[root.id] ?? []), c] }
  emit('open', c.id)
}
function back(root: FolderNode, e: Event): void {
  e.preventDefault()
  const t = (trails.value[root.id] ?? []).slice(0, -1)
  trails.value = { ...trails.value, [root.id]: t }
  emit('open', t.at(-1)?.id ?? root.id)
}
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
        @pointerenter="measure(n.id, $event)"
        @focus="measure(n.id, $event)"
      >
        <span class="min-w-0 flex-1 truncate">{{ n.name }}</span>
        <Check v-if="n.id === picked" :size="14" class="shrink-0 text-base-foreground" />
        <ChevronRight :size="13" class="shrink-0 text-subtle-foreground" />
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal :to="PORTAL_TO" defer>
        <DropdownMenuSubContent
          :side-offset="8"
          :align-offset="lift[n.id] ?? 0"
          :class="cn(floatingSurface, 'flex max-h-80 w-64 flex-col overflow-y-auto')"
        >
          <template v-if="up(n)">
            <DropdownMenuItem
              :class="cn(menuItem, 'w-full gap-2 text-subtle-foreground')"
              @select="back(n, $event)"
            >
              <ChevronLeft :size="14" class="shrink-0" />
              <span class="min-w-0 flex-1 truncate">{{ here(n).name }}</span>
            </DropdownMenuItem>
            <div class="afm-sep" />
          </template>
          <DropdownMenuItem
            v-for="c in here(n).children"
            :key="c.id"
            :class="cn(menuItem, 'w-full gap-3', c.id === picked && 'bg-secondary-background')"
            @select="c.children.length ? into(n, c, $event) : emit('pick', c.id)"
          >
            <span class="min-w-0 flex-1 truncate">{{ c.name }}</span>
            <Check v-if="c.id === picked" :size="14" class="shrink-0 text-base-foreground" />
            <ChevronRight
              v-if="c.children.length"
              :size="13"
              class="shrink-0 text-subtle-foreground"
            />
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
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
