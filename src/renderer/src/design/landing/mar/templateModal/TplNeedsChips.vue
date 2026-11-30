<script setup lang="ts">
import { INPUT_ICONS, inputTag, type TplInput } from './tplInputs'
import '../assets/AssetDetail.vue'
import './templateModal.css'

defineProps<{ inputs: TplInput[] }>()
</script>

<template>
  <div class="mar-tpl-needs-in" data-tpl-inputs>
    <h3 class="mad-label">Needs</h3>
    <div class="mad-tags mar-tpl-gives">
      <span v-for="x in inputs" :key="x.label" class="mad-tag" :title="x.label">
        <component :is="INPUT_ICONS[x.kind]" :size="12" />
        <span class="mad-tag-t">{{ inputTag(x) }}</span>
      </span>
    </div>
  </div>
</template>
