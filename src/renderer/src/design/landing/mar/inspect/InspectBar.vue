<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown, ScanSearch } from 'lucide-vue-next'
import { look } from '../../look'
import { proto } from '../../useProto'
import { MILESTONES } from '../../milestones'
import { connection } from '../offline/connection'
import { marUser } from '../userStates/userState'
import { changes } from './options'
import { closeCard, inspect } from './inspectState'

const emit = defineEmits<{ exit: [] }>()

const count = computed(() => changes().length)
const version = computed(
  () =>
    MILESTONES.find((m) => Number(m.value) === proto.milestone)?.label.split(' · ')[0] ??
    String(proto.milestone)
)
const contextLine = computed(() =>
  [
    version.value,
    look.theme === 'light' ? 'Light' : 'Dark',
    connection.id === 'offline' ? 'Offline' : 'Online',
    marUser.user === 'first' ? 'New user' : 'Returning',
    proto.signedIn ? 'Signed in' : 'Signed out'
  ].join(' · ')
)

const toggle = (p: 'changes' | 'context'): void => {
  closeCard()
  inspect.popover = inspect.popover === p ? '' : p
}
</script>

<template>
  <div class="ins-bar ins-surface" role="toolbar" aria-label="Inspect" data-ins-bar>
    <span class="ins-bar-title"><ScanSearch :size="14" aria-hidden="true" />Inspect</span>
    <span class="ins-bar-tip" aria-hidden="true">click an outlined part · Esc to exit</span>
    <span class="ins-bar-sep" aria-hidden="true" />
    <button
      type="button"
      class="ins-bar-btn is-context"
      :aria-expanded="inspect.popover === 'context'"
      aria-haspopup="dialog"
      :title="`Context: ${contextLine}`"
      data-ins-context
      @click="toggle('context')"
    >
      <span class="ins-bar-context">{{ contextLine }}</span
      ><ChevronDown :size="12" />
    </button>
    <button
      type="button"
      class="ins-bar-btn"
      :aria-expanded="inspect.popover === 'changes'"
      aria-haspopup="dialog"
      data-ins-changes
      @click="toggle('changes')"
    >
      Changes<span class="ins-count" :class="{ 'is-on': count > 0 }">{{ count }}</span>
    </button>
    <button type="button" class="ins-bar-btn is-exit" data-ins-exit @click="emit('exit')">
      Exit
    </button>
  </div>
</template>
