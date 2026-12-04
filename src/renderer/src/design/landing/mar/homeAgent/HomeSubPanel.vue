<script setup lang="ts">
import { ref } from 'vue'
import { CornerLeftUp, X } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import Tooltip from '../../ui/Tooltip.vue'
import CreateComposer from '../create/looks/CreateComposer.vue'
import HomeSubBody from './HomeSubBody.vue'
import HomeSubStatus from './HomeSubStatus.vue'
import { replyToSub, selectSubChat, subagents, type SubAgent } from './subagents'

/**
 * A workflow chat in its workflow's ComfyUI Agent panel (Alex 12-04): the
 * same thread as on Desktop, nested under its orchestrator. A message sent
 * here shows there too. The way back to the orchestrator is an icon only
 * (no room for its title), with "Started by …" on hover.
 */
const { sub } = defineProps<{ sub: SubAgent }>()
const emit = defineEmits<{ close: [] }>()
const text = ref('')
function send(): void {
  const t = text.value.trim()
  if (!t) return
  text.value = ''
  replyToSub(sub.id, t)
}
</script>

<template>
  <aside class="hsp" data-testid="sub-panel" :aria-label="`${sub.name} · ${sub.task}`">
    <header class="hsp-head">
      <Tooltip :content="`Started by ${subagents.title}`" side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          :aria-label="`Started by ${subagents.title}`"
          data-testid="sub-panel-parent"
          @click="selectSubChat('lead')"
        >
          <CornerLeftUp :size="15" />
        </Button>
      </Tooltip>
      <span class="hsp-dot" :style="{ '--h': String(sub.hue) }" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate font-semibold">{{ sub.name }} · {{ sub.task }}</span>
      <HomeSubStatus :status="sub.status" :hue="sub.hue" />
      <Button variant="ghost" size="icon-sm" aria-label="Close agent" @click="emit('close')">
        <X :size="15" />
      </Button>
    </header>
    <div class="hsp-scroll">
      <HomeSubBody :sub compact />
    </div>
    <div class="hsp-foot">
      <CreateComposer
        v-model="text"
        mode="agent"
        :placeholder="`Message ${sub.name}…`"
        send
        external
        @ask="send()"
      />
    </div>
  </aside>
</template>

<style scoped>
.hsp {
  position: absolute;
  top: 8px;
  right: 8px;
  bottom: 8px;
  z-index: 30;
  display: flex;
  width: 380px;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--radius-panel, 16px);
  background: var(--color-content-background);
  box-shadow:
    0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent),
    0 18px 48px -20px rgb(0 0 0 / 0.5);
}
.hsp-head {
  display: flex;
  height: 48px;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  font-size: var(--text-sm);
}
.hsp-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 999px;
  background: oklch(0.68 0.13 var(--h));
}
.hsp-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
}
.hsp-foot {
  flex: none;
  padding: 0 12px 12px;
}
</style>
