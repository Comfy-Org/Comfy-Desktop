<script setup lang="ts" generic="T extends string">
import { computed } from 'vue'
import { ArrowDownUp, Check } from '@lucide/vue'
import { DropdownMenuRadioGroup } from 'reka-ui'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'

const props = defineProps<{
  label: string
  options: readonly { value: T; label: string }[]
  testId: string
}>()
const sort = defineModel<T>({ required: true })

const currentLabel = computed(
  () => props.options.find((option) => option.value === sort.value)?.label ?? ''
)
const buttonLabel = computed(() => `${props.label}: ${currentLabel.value}`)

function choose(value: unknown) {
  const option = props.options.find((candidate) => candidate.value === value)
  if (option) sort.value = option.value
}
</script>

<template>
  <Menu :modal="false" align="end" class="z-20 min-w-[200px]" :aria-label="label">
    <template #trigger>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        :aria-label="buttonLabel"
        :title="buttonLabel"
        :data-testid="testId"
      >
        <ArrowDownUp :size="15" aria-hidden="true" />
      </Button>
    </template>
    <div class="px-3 pt-2 pb-1 text-ui text-subtle-foreground">
      {{ label }}
    </div>
    <DropdownMenuRadioGroup :model-value="sort" @update:model-value="choose">
      <MenuRadioItem
        v-for="option in options"
        :key="option.value"
        :value="option.value"
        class="w-full"
        :data-testid="`${testId}-${option.value}`"
      >
        <span class="flex-1 text-left">{{ option.label }}</span>
        <Check v-if="sort === option.value" :size="15" aria-hidden="true" />
      </MenuRadioItem>
    </DropdownMenuRadioGroup>
  </Menu>
</template>
