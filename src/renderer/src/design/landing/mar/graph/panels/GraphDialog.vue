<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { X } from 'lucide-vue-next'

/**
 * A dialog over the graph, as ComfyUI's BaseModalLayout: a left panel with
 * its icon, title and nav; a header (search, actions); the content; and,
 * when given, an info panel on the right. Escape or the scrim closes it.
 */
const {
  closeOutside = false,
  desktop = false,
  escapeBack = false
} = defineProps<{
  title: string
  size?: 'md' | 'lg'
  flush?: boolean
  closeOutside?: boolean
  desktop?: boolean
  escapeBack?: boolean
}>()
const emit = defineEmits<{ close: []; back: [] }>()

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || document.querySelector('[role="menu"]')) return
  e.stopPropagation()
  if (escapeBack) emit('back')
  else emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <div
    class="rp-scrim"
    :class="desktop && 'is-desktop'"
    @pointerdown.self="emit('close')"
    @wheel.stop
  >
    <div
      class="rp-dialog-frame"
      :class="[closeOutside && ['is-close-out', `is-${size ?? 'lg'}`], desktop && 'is-desktop']"
    >
      <section class="rp-dialog" :class="`is-${size ?? 'lg'}`" role="dialog" :aria-label="title">
        <nav v-if="$slots.nav" class="rp-dialog-nav">
          <p class="rp-dialog-brand"><slot name="icon" />{{ title }}</p>
          <slot name="nav" />
        </nav>
        <div class="rp-dialog-main">
          <header class="rp-dialog-head">
            <slot name="header" />
            <button
              v-if="!closeOutside"
              type="button"
              class="rp-icon"
              aria-label="Close"
              @click="emit('close')"
            >
              <X :size="16" />
            </button>
          </header>
          <div class="rp-dialog-body" :class="flush && 'is-flush'"><slot /></div>
          <slot name="footer" />
        </div>
        <aside v-if="$slots.info" class="rp-dialog-info"><slot name="info" /></aside>
      </section>
      <button
        v-if="closeOutside"
        type="button"
        class="mmd-close rp-dialog-close"
        aria-label="Close"
        @click="emit('close')"
      >
        <X :size="18" />
      </button>
    </div>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .mmd-close {
  position: absolute;
  top: 0;
  right: -48px;
  z-index: 2;
  display: inline-flex;
  width: 36px;
  height: 36px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 999px;
  background-color: var(--color-card-background);
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
  color: color-mix(in oklch, var(--color-base-foreground) 90%, transparent);
  transition:
    background-color 140ms ease,
    color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mmd-close:hover {
  background-color: color-mix(
    in oklch,
    var(--color-base-foreground) 8%,
    var(--color-card-background)
  );
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mmd-close:focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 2px;
}
.rp-scrim {
  position: absolute;
  inset: 0;
  z-index: 9;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(var(--mg-top) + 24px) 32px 24px;
  background: rgb(0 0 0 / 0.42);
  animation: rp-fade 0.14s ease-out;
}
:root[data-ds-theme='light'] .rp-scrim {
  background: rgb(0 0 0 / 0.18);
}
@keyframes rp-fade {
  from {
    opacity: 0;
  }
}
.rp-dialog {
  display: flex;
  width: min(1240px, 100%);
  height: min(800px, 100%);
  overflow: hidden;
  border-radius: var(--radius-card);
  background: color-mix(in oklch, var(--color-card-background) 97%, transparent);
  backdrop-filter: blur(28px) saturate(1.3);
  box-shadow:
    inset 0 0 0 1px var(--rp-ring),
    0 1px 2px rgb(0 0 0 / 0.2),
    0 28px 64px -20px rgb(0 0 0 / 0.6);
  color: var(--rp-text);
  font-size: var(--text-sm);
}
.rp-dialog.is-md {
  width: min(960px, 100%);
  height: min(680px, 100%);
}
.rp-dialog-frame {
  display: contents;
}
.rp-dialog-frame.is-close-out {
  position: relative;
  display: flex;
  width: min(1240px, 100% - 96px);
  height: min(800px, 100%);
}
.rp-dialog-frame.is-close-out.is-md {
  width: min(960px, 100% - 96px);
  height: min(680px, 100%);
}
.rp-dialog-frame.is-close-out > .rp-dialog {
  width: 100%;
  height: 100%;
}
.rp-dialog-frame.is-close-out .rp-dialog-head {
  padding: 12px 24px;
}
:root .proto-ui.proto-ui.proto-ui .rp-dialog-frame.is-close-out .rp-dialog-head .mar-pfind {
  max-width: none;
}
.rp-dialog-nav {
  display: flex;
  width: 232px;
  flex: none;
  flex-direction: column;
  gap: 1px;
  overflow: auto;
  padding: 16px 10px;
  background: color-mix(in oklch, var(--color-base-foreground) 3%, transparent);
  box-shadow: inset -1px 0 0 var(--rp-line);
}
.rp-dialog-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  padding: 4px 8px;
  font-size: var(--text-sm);
  font-weight: 600;
}
.rp-dialog-group {
  margin: 14px 0 4px;
  padding: 0 8px;
  color: var(--rp-label);
  font-size: var(--text-xs);
  font-weight: 600;
}
.rp-dialog-main {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
}
.rp-dialog-head {
  display: flex;
  min-height: 60px;
  flex: none;
  align-items: center;
  gap: 10px;
  padding: 12px 12px 12px 24px;
}
:root .proto-ui.proto-ui.proto-ui .rp-dialog-head .mar-pfind {
  max-width: 420px;
  height: 36px;
}
.rp-dialog-head > .rp-icon:last-child {
  margin-left: auto;
}
.rp-dialog-body {
  min-height: 0;
  flex: 1;
  overflow: auto;
  padding: 0 24px 24px;
}
.rp-dialog-body.is-flush {
  display: flex;
  overflow: hidden;
  padding: 0;
}
.rp-dialog-info {
  display: flex;
  width: 280px;
  flex: none;
  flex-direction: column;
  padding: 20px;
  box-shadow: inset 1px 0 0 var(--rp-line);
}
.rp-dialog-foot {
  flex: none;
  padding: 10px 24px;
  color: var(--rp-meta);
  font-size: var(--text-xs);
  box-shadow: inset 0 1px 0 var(--rp-line);
}
.rp-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 0 0 16px;
}
.rp-filters .rp-spacer {
  flex: 1;
}
:root .proto-ui.proto-ui.proto-ui .rp-btn.is-inverted {
  background: var(--mg-run);
  color: var(--mg-run-text);
}
.rp-title-lg {
  margin: 0 0 14px;
  font-size: var(--text-lg);
  font-weight: 600;
}
:root[data-ds-theme='light'] .rp-dialog {
  box-shadow:
    inset 0 0 0 1px var(--rp-ring),
    0 1px 2px rgb(0 0 0 / 0.06),
    0 28px 64px -20px rgb(0 0 0 / 0.28);
}
.mg.is-current .rp-dialog {
  background: var(--mg-chrome);
  backdrop-filter: none;
}
.rp-scrim.is-desktop {
  --rp-inset: clamp(32px, 3.6vw, 56px);
  padding: calc(var(--mg-top) + var(--rp-inset)) var(--rp-inset) var(--rp-inset);
  background: rgb(0 0 0 / 0.62);
  backdrop-filter: blur(20px) saturate(0.45);
}
.rp-dialog-frame.is-desktop {
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
}
.rp-dialog-frame.is-desktop > .rp-dialog,
.mg.is-current .rp-dialog-frame.is-desktop > .rp-dialog {
  width: 100%;
  height: 100%;
  border-radius: 20px;
  background: var(--color-content-background);
  backdrop-filter: none;
  box-shadow:
    0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 7%, transparent),
    0 30px 80px -20px rgb(0 0 0 / 0.6);
}
.rp-dialog-frame.is-desktop .rp-dialog-main:has(> .rp-dialog-body > .ctd-desk) > .rp-dialog-head {
  display: none;
}
@media (prefers-reduced-motion: reduce) {
  .rp-scrim {
    animation: none;
  }
}
</style>
