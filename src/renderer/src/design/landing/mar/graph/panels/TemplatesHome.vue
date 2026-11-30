<script setup lang="ts">
import { computed, ref } from 'vue'
import { SearchX } from 'lucide-vue-next'
import { TEMPLATES, type Template } from '../../../mock'
import CreateComposer from '../../create/looks/CreateComposer.vue'
import MarSeg from '../../pages/MarSeg.vue'
import MarEmpty from '../../pages/MarEmpty.vue'
import AppRhythmTile from '../../apps/AppRhythmTile.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import { hubById, hubLine, workflowThumb } from '../../explore/hubWorkflows'
import { mediaFor } from '../../templateModal/templateData'

const emit = defineEmits<{ pick: [t: Template] }>()

type Category = 'all' | Template['category']
const CATEGORIES: { value: Category; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' },
  { value: '3d', label: '3D' }
]
const POPULAR_COUNT = 5

const category = ref<Category>('all')
const query = ref('')

const usage = (t: Template): number => hubById(t.id)?.usage ?? 0
const searchText = (t: Template): string => {
  const hub = hubById(t.id)
  return `${t.title} ${hub?.description ?? ''} ${hub?.family ?? ''}`.toLowerCase()
}
const lineOf = (t: Template): string => {
  const hub = hubById(t.id)
  return hub ? hubLine(hub) : (CATEGORIES.find((c) => c.value === t.category)?.label ?? '')
}
const previewOf = (t: Template): string | undefined => {
  const out = mediaFor(t).output
  return out !== workflowThumb(t.id) ? out : undefined
}

const matches = computed(() => {
  const q = query.value.trim().toLowerCase()
  return TEMPLATES.filter(
    (t) =>
      (category.value === 'all' || t.category === category.value) &&
      (!q || searchText(t).includes(q))
  ).sort((a, b) => usage(b) - usage(a))
})

interface Section {
  key: string
  title: string
  category?: Category
  items: Template[]
}
const sections = computed<Section[]>(() => {
  if (query.value.trim() || category.value !== 'all')
    return [{ key: 'results', title: '', items: matches.value }]
  const popular = matches.value.slice(0, POPULAR_COUNT)
  return [
    { key: 'popular', title: 'Popular', items: popular },
    ...CATEGORIES.filter((c) => c.value !== 'all').map((c) => ({
      key: c.value,
      title: c.label,
      category: c.value,
      items: matches.value.filter((t) => t.category === c.value)
    }))
  ].filter((s) => s.items.length)
})
const emptyTitle = computed(() =>
  query.value.trim()
    ? 'Nothing matches'
    : `No ${CATEGORIES.find((c) => c.value === category.value)?.label} templates yet`
)
function clearFilters(): void {
  query.value = ''
  category.value = 'all'
}
</script>

<template>
  <div class="tdh" data-comfy-tpl-home>
    <CreateComposer
      v-model="query"
      mode="search"
      hero
      placeholder="Search templates"
      class="tdh-search"
    />
    <div class="tdh-bar">
      <MarSeg v-model="category" :options="CATEGORIES" label="Template category" />
    </div>
    <div v-if="matches.length" class="tdh-sections">
      <section
        v-for="s in sections"
        :key="s.key"
        class="tdh-sec"
        :aria-label="s.title || 'Templates'"
      >
        <HomeSectionHeader
          v-if="s.category"
          :title="s.title"
          :link-tip="`All ${s.title.toLowerCase()} templates`"
          add-label=""
          @open="category = s.category"
        />
        <div v-else-if="s.title" class="mar-sec hsh">
          <h2>{{ s.title }}</h2>
        </div>
        <div class="tdh-grid">
          <AppRhythmTile
            v-for="t in s.items"
            :key="t.id"
            :name="t.title"
            :blurb="lineOf(t)"
            :thumb="workflowThumb(t.id)"
            :preview="previewOf(t)"
            role="button"
            tabindex="0"
            :aria-label="`Open ${t.title}`"
            data-comfy-tpl-card
            @click="emit('pick', t)"
            @keydown.enter="emit('pick', t)"
            @keydown.space.prevent="emit('pick', t)"
          />
        </div>
      </section>
    </div>
    <MarEmpty
      v-else
      compact
      :icon="SearchX"
      :title="emptyTitle"
      :text="query.trim() ? 'Try another word or category' : 'They land here when they ship'"
      :action="query.trim() ? 'Clear search' : undefined"
      @action="clearFilters"
    />
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .tdh {
  display: flex;
  flex-direction: column;
}
:root .proto-ui.proto-ui.proto-ui .tdh-search {
  width: 100%;
}
:root .proto-ui.proto-ui.proto-ui .tdh-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 16px;
}
:root .proto-ui.proto-ui.proto-ui .tdh-sections {
  display: flex;
  flex-direction: column;
  gap: 36px;
  margin-top: 24px;
}
:root .proto-ui.proto-ui.proto-ui .tdh-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 14px;
}
:root .proto-ui.proto-ui.proto-ui .tdh .mar-empty {
  margin-top: 24px;
}
@media (max-width: 1100px) {
  :root .proto-ui.proto-ui.proto-ui .tdh-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
