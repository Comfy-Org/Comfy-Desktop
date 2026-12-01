<script setup lang="ts">
import { computed } from 'vue'
import { DialogDescription, DialogRoot, DialogTitle } from 'reka-ui'
import Button from '../../ui/Button.vue'
import DialogContent from '../../ui/DialogContent.vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import { menuItem } from '../../ui/menu.styles'
import { cn } from '../../ui/cn'
import { NEWER_COMFY, OWN_COPY, openOwnIn, ownOpen, pickableBuilds, updateAndOpen } from './openOwn'

const pickOpen = computed({
  get: () => ownOpen.pick !== null,
  set: (v) => {
    if (!v) ownOpen.pick = null
  }
})
const newerOpen = computed({
  get: () => ownOpen.newer !== null,
  set: (v) => {
    if (!v) ownOpen.newer = null
  }
})
const pickName = computed(() => ownOpen.pick?.name.replace(/\.json$/, '') ?? '')
const newerName = computed(() => ownOpen.newer?.w.name.replace(/\.json$/, '') ?? '')

function anotherBuild(): void {
  const w = ownOpen.newer?.w
  ownOpen.newer = null
  if (w) ownOpen.pick = w
}
</script>

<template>
  <DialogRoot v-model:open="pickOpen">
    <DialogContent size="sm" class="px-5 pt-5 pb-4">
      <DialogTitle class="pr-8 text-heading font-semibold">
        {{ OWN_COPY.pickTitle(pickName) }}
      </DialogTitle>
      <DialogDescription class="mt-1.5 text-ui leading-relaxed text-muted-foreground">
        {{ OWN_COPY.pickBody }}
      </DialogDescription>
      <div v-if="ownOpen.pick" class="mt-3 flex flex-col gap-0.5">
        <button
          v-for="b in pickableBuilds(ownOpen.pick)"
          :key="b.id"
          type="button"
          :class="cn(menuItem, 'h-9 w-full text-left hover:bg-secondary-background')"
          @click="openOwnIn(b, ownOpen.pick)"
        >
          <LocationIcon :kind="b.kind" :size="16" class="text-subtle-foreground" />
          <span class="truncate">{{ b.name }}</span>
          <span class="ml-auto shrink-0 text-subtle-foreground">{{
            b.kind === 'cloud' ? 'Cloud' : b.version
          }}</span>
        </button>
      </div>
    </DialogContent>
  </DialogRoot>

  <DialogRoot v-model:open="newerOpen">
    <DialogContent size="sm" class="px-5 pt-5 pb-4">
      <DialogTitle class="pr-8 text-heading font-semibold">
        {{ OWN_COPY.newerTitle(newerName) }}
      </DialogTitle>
      <DialogDescription
        v-if="ownOpen.newer"
        class="mt-1.5 text-ui leading-relaxed text-muted-foreground"
      >
        {{
          OWN_COPY.newerBody(ownOpen.newer.env.name, NEWER_COMFY, ownOpen.newer.env.version ?? '')
        }}
      </DialogDescription>
      <div v-if="ownOpen.newer" class="mt-5 flex justify-end gap-2">
        <Button variant="ghost" @click="anotherBuild">{{ OWN_COPY.another }}</Button>
        <Button variant="primary" @click="updateAndOpen(ownOpen.newer.env, ownOpen.newer.w)">
          {{ OWN_COPY.update(ownOpen.newer.env.name) }}
        </Button>
      </div>
    </DialogContent>
  </DialogRoot>
</template>
