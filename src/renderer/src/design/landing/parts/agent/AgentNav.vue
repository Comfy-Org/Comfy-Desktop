<script setup lang="ts">
import { computed } from 'vue'
import { AppWindow, House, MessageSquare, Plus } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import { agent, resetAgent } from '../../agent'
import { flow, resetFlow } from '../../appFlow'
import { go, toast } from '../../useProto'
import { goModeHome } from '../../mar/modes/home'
import { can } from '../../milestones'
import {
  homeAgent,
  homeAgentFullScreen,
  leaveAppBuilder,
  newHomeAgentChat,
  openSavedChat,
  savedChat
} from '../../mar/homeAgent/homeAgent'
import HomeAgentRecentRow from '../../mar/homeAgent/HomeAgentRecentRow.vue'
import { recentRows } from '../../mar/homeAgent/recentChats'

const pinnedRows = computed(() => recentRows.value.filter((r) => r.pinned))
const unpinnedRows = computed(() => recentRows.value.filter((r) => !r.pinned))

/** Sidebar in Agent mode: a new chat, and recent chats. */
const current = computed(() =>
  // Milestone 12 (DES-1328): the Home chat, by its name.
  can.value.homeAgent
    ? homeAgent.title
    : (flow.messages.length ? flow.messages : agent.messages).find((m) => m.role === 'user')?.text
)
const RECENT = [
  'Seasonal backgrounds for Nike',
  'Coca-Cola shade swatches app',
  'Upscale Porsche renders to 4K'
]
function newChat(): void {
  // Milestone 12: an empty agent chat, its composer ready (Alex 11-11;
  // it used to land on Home).
  if (can.value.homeAgent) {
    newHomeAgentChat()
    homeAgentFullScreen()
    return
  }
  resetAgent()
  resetFlow()
  go('agent')
}
</script>

<template>
  <nav class="flex flex-col gap-px" aria-label="Agent">
    <!-- The way back to Home, in the mode you came from. -->
    <Button
      variant="ghost"
      class="h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal"
      title="Home"
      @click="goModeHome()"
      ><House :size="15" /><span class="sidebar-label text-left">Home</span></Button
    >
    <Button
      variant="ghost"
      class="h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal"
      @click="newChat"
      ><Plus :size="15" /><span class="sidebar-label text-left">New chat</span></Button
    >
  </nav>
  <!-- Milestone 12: pinned chats above Recent (Alex 11-11, the ⋯ menu). -->
  <div v-if="can.homeAgent && pinnedRows.length" class="mt-5.5 flex flex-col">
    <div
      class="flex h-6.5 items-center px-3 text-ui font-medium tracking-wider text-subtle-foreground uppercase"
    >
      <span>Pinned</span>
    </div>
    <HomeAgentRecentRow v-for="r in pinnedRows" :key="r.key" :row="r" />
  </div>
  <div class="mt-5.5 flex flex-col">
    <div
      class="flex h-6.5 items-center px-3 text-xs leading-5 font-medium tracking-wider text-subtle-foreground uppercase"
    >
      <span>Recent</span>
    </div>
    <!-- Milestone 12 · Make an app: Mar's builder is the open chat; the
         Home chat it came from stays one click away. -->
    <Button
      v-if="can.homeAgent && homeAgent.builder"
      variant="ghost"
      class="h-8 w-full justify-start gap-2.5 bg-secondary-background-hover px-3 text-sm font-normal text-base-foreground"
      @click="go('agent')"
      ><AppWindow :size="14" /><span class="sidebar-label text-left"
        >App from {{ homeAgent.title }}</span
      ></Button
    >
    <!-- Milestone 12: the open chat, the kept one and the demos, each with
         a ⋯ (Rename, Pin, Archive, Delete). -->
    <template v-if="can.homeAgent">
      <HomeAgentRecentRow v-for="r in unpinnedRows" :key="r.key" :row="r" />
    </template>
    <template v-else>
      <Button
        v-if="current"
        variant="ghost"
        class="h-8 w-full justify-start gap-2.5 px-3 text-ui font-normal"
        :class="
          !(can.homeAgent && homeAgent.builder) &&
          'bg-secondary-background-hover text-base-foreground'
        "
        @click="can.homeAgent ? leaveAppBuilder() : go('agent')"
        ><MessageSquare :size="14" /><span class="sidebar-label text-left">{{
          current
        }}</span></Button
      >

      <!-- The chat New chat set aside (milestone 12), above the demo ones. -->
      <Button
        v-if="can.homeAgent && savedChat"
        variant="ghost"
        class="h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal"
        @click="openSavedChat()"
        ><MessageSquare :size="14" /><span class="sidebar-label text-left">{{
          savedChat.title
        }}</span></Button
      >
      <Button
        v-for="r in RECENT"
        :key="r"
        variant="ghost"
        class="h-8 w-full justify-start gap-2.5 px-3 text-sm font-normal"
        @click="toast(`Open “${r}”`)"
        ><MessageSquare :size="14" /><span class="sidebar-label text-left">{{ r }}</span></Button
      >
    </template>
  </div>
</template>
