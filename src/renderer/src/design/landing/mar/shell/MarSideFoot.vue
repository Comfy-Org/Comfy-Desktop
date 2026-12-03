<script setup lang="ts">
import { computed } from 'vue'
import { Server, Settings } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import { cn } from '../../ui/cn'
import { go, proto, type Page } from '../../useProto'

const { builds = true } = defineProps<{ builds?: boolean }>()
const ALL_ROWS: { page: Page; label: string; icon: typeof Server }[] = [
  { page: 'environments', label: 'Builds', icon: Server },
  { page: 'settings' as Page, label: 'Settings', icon: Settings }
]
const ROWS = computed(() => (builds ? ALL_ROWS : ALL_ROWS.filter((r) => r.page !== 'environments')))
const on = (page: Page): boolean =>
  proto.activeTab === 'home' &&
  (proto.page === page || (page === 'environments' && proto.page.startsWith('environment:')))
</script>

<template>
  <div class="flex flex-col gap-1">
    <Button
      v-for="r in ROWS"
      :key="r.label"
      variant="ghost"
      :aria-current="on(r.page) ? 'page' : undefined"
      :class="
        cn(
          'h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal',
          on(r.page) && 'bg-secondary-background-hover text-base-foreground'
        )
      "
      @click="go(r.page)"
    >
      <component :is="r.icon" :size="15" />
      <span class="sidebar-label text-left">{{ r.label }}</span>
    </Button>
  </div>
</template>
