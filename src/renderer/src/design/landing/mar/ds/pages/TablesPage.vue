<script setup lang="ts">
import { Copy, Pencil, Trash2 } from 'lucide-vue-next'
import { thumb } from '../../../mock'
import { ComfyWorkflow } from '../../icons/comfyIcons'
import MarItem from '../../pages/MarItem.vue'
import type { MenuLine } from '../../pages/menu'
import Section from '../kit/Section.vue'
import '../../table/table.css'
import { NAMES } from '../names'

const LINES: MenuLine[] = [
  { label: 'Rename', icon: Pencil },
  { label: 'Duplicate', icon: Copy },
  'sep',
  { label: 'Delete', icon: Trash2, danger: true }
]
const ROWS = [
  {
    name: 'hero-shot-v4',
    meta: 'This computer',
    pic: 'image_flux2',
    runs: 'My Local 1',
    size: '2.4 MB',
    when: '12 min ago',
    status: 'executing'
  },
  {
    name: 'rice-terraces-i2v',
    meta: 'Cloud',
    pic: 'video_ltx2_5_i2v',
    runs: 'Comfy Cloud',
    size: '18.2 MB',
    when: '1 hour ago',
    selected: true
  },
  {
    name: 'product-relight',
    meta: 'Cloud',
    pic: 'image_qwen_image_edit_2511',
    runs: 'Comfy Cloud',
    size: '640 KB',
    when: 'Yesterday',
    status: 'completed'
  }
] as const
</script>

<template>
  <Section
    title="Item rows"
    :note="`A page's list view (Builds, ${NAMES.own} in M4): picture, name over a quiet line, the page's columns, state, row tools. One grid for the head and the rows; numbers on the right; the other cells sit on the name's first line.`"
  >
    <div class="mar-table is-items" style="--mar-cols: minmax(0, 180px) 88px 112px">
      <div class="mar-table-head">
        <span>Name</span><span>Runs on</span><span class="is-num">Size</span><span>Made</span
        ><span class="is-end">State</span><span />
      </div>
      <MarItem
        v-for="r in ROWS"
        :key="r.name"
        layout="list"
        :name="r.name"
        :meta="r.meta"
        :thumb="thumb(r.pic)"
        :icon="ComfyWorkflow"
        :status="'status' in r ? r.status : undefined"
        :selected="'selected' in r"
        :selecting="false"
        :lines="LINES"
      >
        <template #cols>
          <span class="mar-item-col">{{ r.runs }}</span>
          <span class="mar-item-col is-num">{{ r.size }}</span>
          <span class="mar-item-col">{{ r.when }}</span>
        </template>
      </MarItem>
    </div>
  </Section>
</template>
