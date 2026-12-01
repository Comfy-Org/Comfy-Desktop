<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { carried } from '../create/carriedText'

function clear(): void {
  carried.text = ''
}
</script>

<template>
  <section class="mad-sec" data-tpl-carried-prompt>
    <h3 class="mad-label">Your prompt</h3>
    <div class="tcp">
      <textarea
        v-model="carried.text"
        class="tcp-field"
        rows="3"
        aria-label="Your prompt"
        placeholder="Describe what you want to make"
      />
      <button
        v-if="carried.text"
        type="button"
        class="mad-prompt-copy tcp-clear"
        aria-label="Clear prompt"
        title="Clear prompt"
        @click="clear"
      >
        <X :size="13" />
      </button>
    </div>
  </section>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .tcp {
  position: relative;
  border-radius: 10px;
  background: var(--mad-fill);
  transition: box-shadow 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .tcp:focus-within {
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 18%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .tcp-field {
  display: block;
  width: 100%;
  min-height: 72px;
  max-height: 160px;
  padding: 10px 34px 10px 12px;
  border: 0;
  background: transparent;
  color: var(--color-base-foreground);
  font: inherit;
  font-size: 13px;
  line-height: 1.55;
  resize: none;
  outline: none;
  field-sizing: content;
}
:root .proto-ui.proto-ui.proto-ui .tcp-field::placeholder {
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .tcp-clear {
  opacity: 1;
}
</style>
