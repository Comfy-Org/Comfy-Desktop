<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue'
import { ArrowRight, Info, LayoutGrid, MessageSquare, Sparkles } from 'lucide-vue-next'
import Greeting from '../../parts/Greeting.vue'
import PromptBox from '../../parts/PromptBox.vue'
import Button from '../../ui/Button.vue'
import SectionHeader from '../../ui/SectionHeader.vue'
import CreateMenu from '../CreateMenu.vue'
import MarBuildsRow from '../MarBuildsRow.vue'
import ExampleArc from '../userStates/ExampleArc.vue'
import { EXAMPLES, runExample } from '../userStates/examples'
import { firstTime } from '../userStates/userState'
import SetupCloud from '../setup/SetupCloud.vue'
import SetupLaptop from '../setup/SetupLaptop.vue'
import { localSetup } from '../setup/setupFlow'
import '../setup/setup.css'
import { onCloud } from '../shell/surface'
import { shownName } from '../../account'
import { INSTANCES } from '../../mock'
import { activeInstance, go, hostActions, proto, toast } from '../../useProto'
import {
  comfyArrow,
  homeAgent,
  homeAgentFullScreen,
  needsPick,
  openHomeAgentInComfy,
  startHomeAgent
} from './homeAgent'
import HomeAgentTurns from './HomeAgentTurns.vue'
import HomePalette from './HomePalette.vue'
import HomeQuickRun from './HomeQuickRun.vue'
import { palette, paletteOn } from './palette'

/**
 * Milestone 12 · Homepage Agent (DES-1328): milestone 5's Home with the
 * agent first. The composer is the hero; the apps step back (Prototype
 * menu › Home apps: A small cards, B starter chips, C collapsed, D the
 * carousel, the default); Builds
 * (returning) or For ComfyUI users (new) stay underneath, as in milestone 5.
 */
const first = computed(() => (proto.signedIn ? shownName.value?.split(' ')[0] : '') ?? '')
const greeting = computed(() => {
  if (firstTime.value)
    return first.value
      ? `Hi ${first.value}, what do you want to make?`
      : 'What do you want to make?'
  return first.value ? `Welcome back, ${first.value}. Let's create!` : "Let's create!"
})

// Composer: each variant says what the box does.
const subtitle = computed(() =>
  !paletteOn.value || palette.composer === 'agent'
    ? 'Describe it in your own words. The agent builds a workflow and makes the first result.'
    : palette.composer === 'hybrid'
      ? 'Describe it and the agent makes it. Use ↑↓ to reach apps and your work.'
      : 'Describe it, or search apps, your work and help.'
)

// B · starter prompts: a click fills the composer, it never sends.
const STARTERS = [
  {
    label: 'Relight a scene',
    text: 'Relight this scene for golden hour, warm light from the left'
  },
  {
    label: 'Put my product on a new background',
    text: 'Put my sneaker photo on a marble pedestal, soft daylight, studio look'
  },
  {
    label: 'Turn a photo into a video',
    text: 'Turn this photo into a 5 second video, slow push in'
  },
  { label: 'Make a logo 3D', text: 'Make my logo 3D, glossy, on a dark background' }
]
function fill(text: string): void {
  proto.draft = { text, intent: 'workflow' }
}

// C · the apps wait behind one button.
const appsOpen = ref(false)

// What's missing before a run, if anything. The cost line is gone (Alex
// 11-11): an agent turn's price isn't known before it runs; whether it's
// free is, and the box says so (HomeAgentTurns).
const note = computed(() => {
  if (!proto.signedIn)
    return "You're not signed in. Send anyway: you'll sign in next and your prompt stays."
  if (needsPick.value)
    return "Nothing to run on this computer yet. Send anyway: you'll pick Cloud or set it up next."
  return ''
})

// Home is Create's: however you got here (the title bar's Home, the Agent
// panel's), the sidebar leaves the chat list.
watchEffect(() => {
  if (proto.mode === 'agent') proto.mode = 'create'
})

// The composer types these out; the first is Alex's test prompt.
const PROMPT_EXAMPLES = [
  'Create an image of a tree',
  'Put my sneaker photo on a marble pedestal, soft daylight',
  'Turn this photo into a 5 second video',
  'Remove the background and save as PNG'
]

const OLDER_CHATS = [{ title: 'Relight a portrait', meta: 'Result ready · yesterday' }]
// Placeholder count for option C's button.
const APP_COUNT = 24

const lastChat = computed(() => (homeAgent.messages.length ? homeAgent.title : ''))

// Composer › P2 / P3: the box opens a palette under it (palette.ts).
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

function openCloud(): void {
  if (proto.signedIn) hostActions.launch(INSTANCES[0]!)
  else hostActions.signIn()
}
</script>

<template>
  <div class="mar-top-actions absolute top-3.5 right-4 z-10 flex items-center gap-2">
    <CreateMenu />
  </div>
  <!-- P3: an app running the prompt, in place of Home. -->
  <div
    v-if="paletteOn && palette.run"
    class="mar-home mx-auto min-h-full w-full max-w-300 px-10 pb-16"
  >
    <HomeQuickRun />
  </div>
  <div v-else class="mar-home mx-auto min-h-full w-full max-w-300 px-10 pb-16">
    <section class="flex flex-col pt-12 pb-4">
      <div class="flex flex-1 flex-col justify-center pt-16">
        <Greeting :text="greeting" class="mar-greeting" />
        <p v-if="firstTime" class="-mt-3 mb-5 text-center text-ui text-muted-foreground">
          {{ subtitle }}
        </p>
        <div
          ref="slot"
          class="mar-prompt-slot relative z-20 mx-auto w-full max-w-180"
          @focusin="paletteOn && (palette.open = true)"
          @focusout="onBlur"
        >
          <PromptBox
            v-model="palette.text"
            target
            class="mar-prompt"
            :handoff="startHomeAgent"
            :examples="PROMPT_EXAMPLES"
            :intercept="paletteOn ? intercept : undefined"
          >
            <template #meta><HomeAgentTurns /></template>
          </PromptBox>
          <HomePalette v-if="paletteOn" ref="pal" />
        </div>
        <p
          v-if="note"
          class="mx-auto mt-2.5 flex max-w-180 items-center gap-1.5 text-ui text-subtle-foreground"
        >
          <Info :size="13" />{{ note }}
        </p>

        <!-- B · one row of starter prompts, apps one link away. -->
        <div
          v-if="homeAgent.apps === 'chips'"
          class="mx-auto mt-6 flex max-w-180 flex-wrap items-center justify-center gap-2"
        >
          <Button
            v-for="s in STARTERS"
            :key="s.label"
            variant="secondary"
            size="sm"
            @click="fill(s.text)"
          >
            <Sparkles :size="13" />{{ s.label }}
          </Button>
          <Button variant="link" size="sm" @click="go('apps')"
            >See all apps<ArrowRight :size="13"
          /></Button>
        </div>

        <!-- D · milestone 5's carousel under the composer, as in Mar's agent
             milestone (the default, Alex 11-10). -->
        <ExampleArc v-else-if="homeAgent.apps === 'carousel'" class="mt-6" />

        <!-- C · apps collapsed behind one button. -->
        <div v-else-if="homeAgent.apps === 'collapsed'" class="mt-6 flex flex-col items-center">
          <Button variant="ghost" size="sm" :aria-expanded="appsOpen" @click="appsOpen = !appsOpen">
            <LayoutGrid :size="14" />{{ appsOpen ? 'Hide apps' : `See all apps (${APP_COUNT})` }}
          </Button>
          <ExampleArc v-if="appsOpen" class="mt-2 w-full" />
        </div>
      </div>
    </section>

    <!-- A · small app cards under the composer (Mar's example rows). -->
    <section v-if="homeAgent.apps === 'cards'" class="mx-auto mt-6 w-full max-w-210">
      <SectionHeader
        class="mar-sec"
        title="Or start from an app"
        link="See all apps"
        @link="go('apps')"
      />
      <div class="grid grid-cols-4 gap-3">
        <button
          v-for="x in EXAMPLES.slice(0, 4)"
          :key="x.label"
          type="button"
          class="mar-surface flex min-w-0 items-center gap-3 rounded-card p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          @click="runExample(x)"
        >
          <img :src="x.src" alt="" class="size-12 shrink-0 rounded-control object-cover" />
          <span class="min-w-0">
            <span class="block truncate text-ui font-medium">{{ x.label }}</span>
            <span class="block truncate text-ui text-subtle-foreground">{{ x.does }}</span>
          </span>
        </button>
      </div>
    </section>

    <!-- Back on Home: the chat you started is one click away (H3). -->
    <section v-if="lastChat" class="mx-auto mt-10 w-full max-w-210">
      <SectionHeader class="mar-sec" title="Pick up where you left off" />
      <div class="flex flex-col gap-2">
        <!-- The latest chat: the row opens it full screen; only it offers
             Open in ComfyUI (its workflow is the one on the canvas). -->
        <div class="mar-surface flex items-center gap-3 rounded-card p-2 pl-3">
          <MessageSquare :size="16" class="text-muted-foreground" />
          <button
            type="button"
            class="min-w-0 flex-1 text-left outline-none"
            @click="homeAgentFullScreen()"
          >
            <span class="block truncate text-ui font-medium">{{ lastChat }}</span>
            <span class="block truncate text-ui text-subtle-foreground">
              {{ homeAgent.handoff ? `In ComfyUI on ${activeInstance.name}` : 'Result ready' }} ·
              just now
            </span>
          </button>
          <Button variant="secondary" size="sm" @click="openHomeAgentInComfy()">
            Open in ComfyUI<component :is="comfyArrow" :size="13" />
          </Button>
        </div>
        <!-- Older chats just open the chat. -->
        <button
          v-for="c in OLDER_CHATS"
          :key="c.title"
          type="button"
          class="mar-surface flex items-center gap-3 rounded-card p-2 pl-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          @click="toast(`Open “${c.title}”`)"
        >
          <MessageSquare :size="16" class="text-muted-foreground" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-ui font-medium">{{ c.title }}</span>
            <span class="block truncate text-ui text-subtle-foreground">{{ c.meta }}</span>
          </span>
          <span class="px-2 text-ui text-muted-foreground">Open chat</span>
        </button>
      </div>
    </section>

    <!-- New user: the ways in for people who know ComfyUI (milestone 5). -->
    <section v-if="firstTime" class="mx-auto mt-10 w-full max-w-210">
      <SectionHeader class="mar-sec" title="For ComfyUI users" />
      <div class="grid grid-cols-2 gap-3.5">
        <button type="button" class="mbr-card" style="--h: 210" @click="openCloud">
          <span class="mbr-device"><SetupCloud :hue="210" /></span>
          <span class="grid min-w-0 flex-1">
            <span class="mss-machine-kicker">{{ proto.signedIn ? 'Ready' : 'Sign in' }}</span>
            <span class="mbr-name">Comfy Cloud</span>
            <span class="mbr-meta">Fast GPUs, every model ready</span>
          </span>
        </button>
        <button type="button" class="mbr-card" style="--h: 150" @click="hostActions.newInstance()">
          <span class="mbr-device"><SetupLaptop :os="localSetup.os" /></span>
          <span class="grid min-w-0 flex-1">
            <span class="mss-machine-kicker">{{ onCloud ? 'Get the app' : 'Set up' }}</span>
            <span class="mbr-name">This computer</span>
            <span class="mbr-meta">Runs on your GPU, works offline</span>
          </span>
        </button>
      </div>
    </section>
    <MarBuildsRow v-else-if="!onCloud" />
  </div>
  <div
    aria-hidden="true"
    class="pointer-events-none sticky bottom-0 -mt-32 h-32 bg-[linear-gradient(to_top,var(--color-content-background)_15%,transparent)]"
  />
</template>
