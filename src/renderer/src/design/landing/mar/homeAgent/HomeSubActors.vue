<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Check, Coins, X } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import { answerSub, selectSubChat, subagents, undoSub, type SubAgent } from './subagents'

/**
 * M3 · subagents on the canvas (DES-1270 round 30's actors, rebuilt over
 * Mar's graph): each agent working on the shown workflow gets a dashed ring
 * in its colour around its node group, a name tag above the group's
 * top-left corner (off the node headers and sockets), and a one-line step.
 * "?" when it needs you: the tag opens a popover to answer. When it's done
 * it fades and leaves a ✓ badge and a result pill with Undo. Tags keep a
 * fixed screen size; positions are measured from the drawn nodes.
 */
const { workflow } = defineProps<{ workflow: string }>()

const root = ref<HTMLElement>()
const boxes = reactive<Record<string, { x: number; y: number; w: number; h: number }>>({})
const open = ref('')
const paneW = ref(0)

const actors = computed(() =>
  subagents.subs.filter((s) => s.workflow === workflow && !(s.status === 'done' && s.undone))
)

const PAD = 10
function measure(): void {
  const body = root.value?.parentElement
  if (!body) return
  const base = body.getBoundingClientRect()
  paneW.value = base.width
  for (const s of actors.value) {
    const rects = s.nodes
      .map((id) => body.querySelector<HTMLElement>(`[data-node="${id}"]`)?.getBoundingClientRect())
      .filter((r): r is DOMRect => !!r && r.width > 0)
    if (!rects.length) continue
    const left = Math.min(...rects.map((r) => r.left)) - base.left - PAD
    const top = Math.min(...rects.map((r) => r.top)) - base.top - PAD
    const right = Math.max(...rects.map((r) => r.right)) - base.left + PAD
    const bottom = Math.max(...rects.map((r) => r.bottom)) - base.top + PAD
    boxes[s.id] = { x: left, y: top, w: right - left, h: bottom - top }
  }
}
/** Shown once the graph has laid out and fitted: the boxes stopped moving. */
const settled = ref(false)
let stable = 0
let last = ''
let frame = 0
function track(): void {
  measure()
  const now = JSON.stringify(boxes)
  stable = now === last && now !== '{}' ? stable + 1 : 0
  last = now
  if (stable >= 4) settled.value = true
  frame = requestAnimationFrame(track)
}
onMounted(() => (frame = requestAnimationFrame(track)))
onBeforeUnmount(() => cancelAnimationFrame(frame))

const hue = (s: SubAgent): Record<string, string> => ({ '--h': String(s.hue) })
/** The tag's left edge: the group's, pulled in so tag and step stay in the pane. */
const tagX = (id: string): number => Math.max(8, Math.min(boxes[id]!.x, paneW.value - 190))
const stepW = (id: string): number =>
  Math.max(72, Math.min(boxes[id]!.w - 72, paneW.value - tagX(id) - 84))
function pick(s: SubAgent, label: string): void {
  answerSub(s.id, label)
  open.value = ''
}
function toThread(s: SubAgent): void {
  open.value = ''
  selectSubChat(s.id)
}
</script>

<template>
  <div ref="root" class="hsa" :class="settled && 'is-settled'" data-testid="sub-actors">
    <template v-for="s in actors" :key="s.id">
      <template v-if="boxes[s.id]">
        <div
          class="hsa-ring"
          :class="[`is-${s.status}`]"
          :style="{
            ...hue(s),
            left: `${boxes[s.id]!.x}px`,
            top: `${boxes[s.id]!.y}px`,
            width: `${boxes[s.id]!.w}px`,
            height: `${boxes[s.id]!.h}px`
          }"
        />
        <div
          class="hsa-anchor"
          :style="{ ...hue(s), left: `${tagX(s.id)}px`, top: `${boxes[s.id]!.y}px` }"
        >
          <div v-if="s.status !== 'done'" class="hsa-actor" :data-actor="s.id">
            <button
              type="button"
              class="hsa-tag"
              :aria-expanded="open === s.id"
              :aria-label="`${s.name}, ${s.status === 'needs' ? 'needs you' : s.status}`"
              @click="open = open === s.id ? '' : s.id"
            >
              <span v-if="s.status === 'needs'" class="hsa-mark" aria-hidden="true">?</span>
              <span v-else-if="s.status === 'failed'" class="hsa-mark is-failed" aria-hidden="true"
                >!</span
              >
              {{ s.name }}
            </button>
            <span class="hsa-step" :style="{ maxWidth: `${stepW(s.id)}px` }">
              {{ s.step }}
            </span>
          </div>
          <div v-else class="hsa-result" :data-result="s.id">
            <Check :size="13" class="shrink-0 text-status-running" />
            <span class="min-w-0 truncate" :title="s.result">{{ s.result }}</span>
            <button type="button" class="hsa-link" @click="undoSub(s.id)">Undo</button>
          </div>

          <div v-if="open === s.id" class="hsa-pop" role="dialog" :aria-label="s.name">
            <div class="flex items-center gap-2">
              <span class="hsa-dot" aria-hidden="true" />
              <span class="font-medium text-base-foreground">{{ s.name }}</span>
              <span class="min-w-0 flex-1 truncate text-subtle-foreground">{{ s.task }}</span>
              <Button variant="ghost" size="icon-sm" aria-label="Close" @click="open = ''">
                <X :size="14" />
              </Button>
            </div>
            <template v-if="s.status === 'needs' && s.question">
              <p class="m-0 text-base-foreground">{{ s.question.text }}</p>
              <div class="flex flex-col gap-1">
                <button
                  v-for="c in s.question.choices"
                  :key="c.label"
                  type="button"
                  class="hsa-choice"
                  @click="pick(s, c.label)"
                >
                  <span class="text-base-foreground">{{ c.label }}</span>
                  <span v-if="c.note" class="text-subtle-foreground">{{ c.note }}</span>
                  <span v-if="c.cost" class="ml-auto flex items-center gap-1 tabular-nums"
                    ><Coins :size="12" />{{ c.cost }}</span
                  >
                </button>
              </div>
            </template>
            <p v-else class="m-0 text-muted-foreground">{{ s.step || s.result }}</p>
            <button type="button" class="hsa-link self-end" @click="toThread(s)">
              Open thread
            </button>
          </div>
        </div>
        <span
          v-if="s.status === 'done'"
          class="hsa-badge"
          aria-label="Done"
          :style="{
            left: `${boxes[s.id]!.x + boxes[s.id]!.w - 11}px`,
            top: `${boxes[s.id]!.y - 11}px`
          }"
          ><Check :size="12"
        /></span>
      </template>
    </template>
  </div>
</template>

<style scoped>
.hsa {
  position: absolute;
  inset: 0;
  z-index: 2;
  opacity: 0;
  pointer-events: none;
  transition: opacity 150ms ease;
}
.hsa.is-settled {
  opacity: 1;
}
.hsa-ring {
  position: absolute;
  border: 1.5px dashed oklch(0.68 0.13 var(--h));
  border-radius: 14px;
  opacity: 0.55;
  transition: opacity 600ms ease;
}
.hsa-ring.is-needs,
.hsa-ring.is-failed {
  opacity: 1;
}
.hsa-ring.is-done {
  opacity: 0;
}
.hsa-anchor {
  position: absolute;
}
.hsa-actor,
.hsa-result {
  position: absolute;
  bottom: 6px;
  left: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  pointer-events: auto;
  animation: hsa-in 300ms ease-out both;
}
:root .proto-ui.proto-ui.proto-ui .hsa-tag {
  display: inline-flex;
  height: 24px;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border-radius: 10px 10px 10px 2px;
  background: oklch(0.68 0.13 var(--h));
  color: white;
  font-size: var(--text-xs);
  font-weight: 600;
}
.hsa-mark {
  display: grid;
  width: 15px;
  height: 15px;
  place-items: center;
  border-radius: 999px;
  background: white;
  color: oklch(0.5 0.13 var(--h));
  font-size: 11px;
  font-weight: 700;
}
.hsa-mark.is-failed {
  color: var(--color-status-danger);
}
.hsa-step {
  overflow: hidden;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--color-content-background);
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  text-overflow: ellipsis;
}
.hsa-result {
  max-width: 280px;
  height: 26px;
  padding: 0 4px 0 9px;
  border-radius: 999px;
  background: var(--color-content-background);
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
  color: var(--color-base-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .hsa-link {
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  pointer-events: auto;
}
:root .proto-ui.proto-ui.proto-ui .hsa-link:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-base-foreground);
}
.hsa-badge {
  position: absolute;
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border-radius: 999px;
  background: var(--color-status-running);
  color: var(--color-content-background);
  animation: hsa-in 300ms ease-out both;
}
.hsa-pop {
  position: absolute;
  top: 4px;
  left: 0;
  z-index: 3;
  display: flex;
  width: 280px;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px 10px 14px;
  border-radius: var(--radius-card, 12px);
  background: var(--color-content-background);
  box-shadow:
    0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent),
    0 16px 40px -12px rgb(0 0 0 / 0.45);
  font-size: var(--text-sm);
  pointer-events: auto;
}
.hsa-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: oklch(0.68 0.13 var(--h));
}
:root .proto-ui.proto-ui.proto-ui .hsa-choice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: var(--radius-control, 8px);
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  color: var(--color-muted-foreground);
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .hsa-choice:hover,
:root .proto-ui.proto-ui.proto-ui .hsa-choice:focus-visible {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
}
@keyframes hsa-in {
  from {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .hsa,
  .hsa-ring {
    transition: none;
  }
  .hsa-actor,
  .hsa-result,
  .hsa-badge {
    animation: none;
  }
}
</style>
