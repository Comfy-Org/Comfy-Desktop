<script setup lang="ts">
import { ref, watch } from 'vue'
import PromptBox from '../../parts/PromptBox.vue'
import { needsPick, pickedBuild } from './homeAgent'
import { askFromHome } from './homeAsk'
import HomeAddCreditsDialog from './HomeAddCreditsDialog.vue'
import HomeAgentUsage from './HomeAgentUsage.vue'
import HomePalette from './HomePalette.vue'
import { palette, paletteOn } from './palette'

/**
 * Homepage Agent (DES-1328): the agent's prompt box, in the place M4's Home
 * gives its search. Typing hands off to the agent; the palette (Composer
 * P2 / P3) opens under it.
 */

const PROMPT_EXAMPLES = [
  'Create an image of a tree',
  'Put my sneaker photo on a marble pedestal, soft daylight',
  'Turn this photo into a 5 second video',
  'Remove the background and save as PNG'
]

const pal = ref<InstanceType<typeof HomePalette>>()
const slot = ref<HTMLElement>()
const intercept = (e: KeyboardEvent): boolean => pal.value?.onKey(e) ?? false
function onBlur(e: FocusEvent): void {
  if (!slot.value?.contains(e.relatedTarget as Node | null)) palette.open = false
}
watch(
  () => palette.text,
  () => {
    if (paletteOn.value && slot.value?.contains(document.activeElement)) palette.open = true
  }
)
</script>

<template>
  <div
    ref="slot"
    data-testid="home-agent-composer"
    class="mar-prompt-slot relative z-20 mx-auto w-full max-w-180"
    @focusin="paletteOn && (palette.open = true)"
    @focusout="onBlur"
  >
    <PromptBox
      v-model="palette.text"
      target
      class="mar-prompt"
      :handoff="askFromHome"
      :examples="PROMPT_EXAMPLES"
      :intercept="paletteOn ? intercept : undefined"
      :unpicked="needsPick ? 'Choose where' : undefined"
      @picked="pickedBuild()"
    >
      <template #meta><HomeAgentUsage class="mr-1.5" /></template>
    </PromptBox>
    <HomeAddCreditsDialog />
    <HomePalette v-if="paletteOn" ref="pal" />
  </div>
</template>
