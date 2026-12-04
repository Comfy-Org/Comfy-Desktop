<script setup lang="ts">
import { Plus } from 'lucide-vue-next'
import { computed } from 'vue'
import Button from '../../ui/Button.vue'
import Tooltip from '../../ui/Tooltip.vue'
import { marNav, marPanelsOn } from '../shell/marShell'
import MarOpenBuildButton from '../MarOpenBuildButton.vue'
import { can } from '../../milestones'
import { activeInstance, hostActions, proto } from '../../useProto'
import { newAgentPageChat, newChatOnBuild } from '../homeAgent/homeAgent'
import { createScreen, openCreate } from './createScreen'

const rail = computed(() => marPanelsOn.value && marNav.collapsed)
/** Homepage Agent (DES-1328): on the Agent page, New chat takes Create's
 *  place, so the header's build chip is the page's only build list. */
const agentPage = computed(() => can.value.homeAgent && proto.mode === 'agent')

function create(): void {
  if (can.value.createOpensBuild) hostActions.launch(activeInstance.value)
  else openCreate()
}
</script>

<template>
  <div class="mcq" :class="rail && 'is-rail'">
    <template v-if="agentPage">
      <Tooltip v-if="rail" content="New chat" side="right">
        <Button variant="primary" size="icon" aria-label="New chat" @click="newAgentPageChat()">
          <Plus :size="16" :stroke-width="2.25" />
        </Button>
      </Tooltip>
      <MarOpenBuildButton
        v-else
        class="mcq-split"
        :target="activeInstance"
        label="New chat"
        :icon="Plus"
        :run="newAgentPageChat"
        :tooltip="`New chat on ${activeInstance.name}`"
        menu-label="Start a new chat on"
        pick-only
        @pick="(b) => newChatOnBuild(b.id)"
      />
    </template>
    <Tooltip v-else-if="rail" content="Create" side="right">
      <Button
        variant="primary"
        size="icon"
        aria-label="Create"
        :aria-pressed="createScreen.open"
        @click="create"
      >
        <Plus :size="16" :stroke-width="2.25" />
      </Button>
    </Tooltip>
    <MarOpenBuildButton
      v-else-if="can.createSplit"
      class="mcq-split"
      :target="activeInstance"
      label="Create"
      :icon="Plus"
      :run="can.createOpensBuild ? undefined : openCreate"
      :tooltip="can.createOpensBuild ? undefined : 'What do you want to make?'"
    />
    <Button
      v-else
      variant="primary"
      size="md"
      block
      :aria-pressed="createScreen.open"
      @click="openCreate"
    >
      <Plus :size="16" :stroke-width="2.25" />Create
    </Button>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .mcq {
  display: flex;
  flex-shrink: 0;
  margin: -4px 0 16px;
}
:root .proto-ui.proto-ui.proto-ui .mcq.is-rail {
  justify-content: center;
}
:root .proto-ui.proto-ui.proto-ui .mcq-split {
  display: flex;
  width: 100%;
}
:root .proto-ui.proto-ui.proto-ui .mcq-split .mar-split-main {
  flex: 1;
  justify-content: center;
}
</style>
