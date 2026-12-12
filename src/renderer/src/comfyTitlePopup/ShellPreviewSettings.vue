<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  ComfyTitlePopupBridge,
  ShellUiSource,
  ShellUiSourceStatus
} from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'

const { t } = useI18n()
const bridge = (window as Window & { __comfyTitlePopup?: ComfyTitlePopupBridge }).__comfyTitlePopup
const status = ref<ShellUiSourceStatus | null>(null)
const pending = ref(false)
const error = ref<'noBuild' | 'unavailable'>()
let stop: (() => void) | undefined

async function refresh(): Promise<void> {
  status.value = (await bridge?.globalSettingsShellUiSource?.().catch(() => null)) ?? null
}

async function select(source: ShellUiSource): Promise<void> {
  pending.value = true
  error.value = undefined
  try {
    const result = await bridge?.globalSettingsSetShellUiSource?.(source)
    if (result !== 'ready') error.value = result === 'no-build' ? 'noBuild' : 'unavailable'
    await refresh()
  } catch {
    error.value = 'unavailable'
  } finally {
    pending.value = false
  }
}

onMounted(() => {
  stop = bridge?.onGlobalSettingsAuthChanged?.(() => void refresh())
  void refresh()
})
onUnmounted(() => stop?.())
</script>

<template>
  <section v-if="status" class="shrink-0 border-b border-border bg-surface px-4 py-3 text-xs">
    <div
      class="flex flex-wrap items-center gap-2"
      role="group"
      :aria-label="t('shellPreview.label')"
    >
      <span class="mr-auto font-medium">{{ t('shellPreview.label') }}</span>
      <button
        v-for="source in ['bundled', 'main'] as const"
        :key="source"
        type="button"
        class="rounded border border-border px-2 py-1 disabled:opacity-50"
        :class="{ 'bg-neutral-700': status.source === source }"
        :aria-pressed="status.source === source"
        :disabled="pending || status.source === source"
        @click="select(source)"
      >
        {{ t(`shellPreview.${source}`) }}
      </button>
      <button
        v-if="status.source === 'main'"
        type="button"
        class="rounded border border-border px-2 py-1 disabled:opacity-50"
        :disabled="pending"
        :title="status.commit"
        @click="select('main')"
      >
        {{ t('shellPreview.refresh') }}
      </button>
    </div>
    <p v-if="pending" role="status" class="mt-1">{{ t('shellPreview.loading') }}</p>
    <p v-else-if="error" role="alert" class="mt-1">{{ t(`shellPreview.${error}`) }}</p>
    <p v-else-if="status.commit" class="mt-1">
      {{ t('shellPreview.commit', { commit: status.commit.slice(0, 12) }) }}
    </p>
  </section>
</template>
