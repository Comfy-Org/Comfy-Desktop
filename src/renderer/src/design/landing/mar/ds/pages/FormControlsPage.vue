<script setup lang="ts">
import { ref } from 'vue'
import Checkbox from '../../../ui/Checkbox.vue'
import Input from '../../../ui/Input.vue'
import Select from '../../../ui/Select.vue'
import Switch from '../../../ui/Switch.vue'
import MarSearchField from '../../pages/MarSearchField.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import Stage from '../kit/Stage.vue'

const empty = ref('')
const text = ref('My Local 1')
const query = ref('portrait')
const PLACES = [
  { value: 'all', label: 'All places' },
  { value: 'local', label: 'This computer' },
  { value: 'cloud', label: 'Comfy Cloud' }
]
const place = ref('local')
const on = ref(true)
const off = ref(false)
const STATES = [
  { label: 'idle', force: '' },
  { label: 'hover', force: 'hover' },
  { label: 'focus', force: 'focus' }
]
</script>

<template>
  <Section
    title="Form controls"
    note="The few controls a page or a dialog takes input with. They share one shell: 32px tall (28 small, 36 large), the control corner, a 6% fill, a faint edge that brightens on hover; focus draws a 2px ring on the shell, never on the native input."
  >
    <Cells :min="260">
      <Cell label="text field"><Input v-model="text" class="w-56" /></Cell>
    </Cells>
  </Section>

  <Section
    title="Text field"
    note="ui/Input.vue. For a name or a value. The label sits above it in a dialog, or to its left in a settings row."
  >
    <Cells :min="220">
      <Cell
        v-for="s in STATES"
        :key="s.label"
        :label="s.label"
        :force="s.force"
        target="div, input"
      >
        <Input v-model="text" class="w-56" />
      </Cell>
      <Cell label="empty"><Input v-model="empty" class="w-56" placeholder="Name" /></Cell>
    </Cells>
  </Section>

  <Section
    title="Search field"
    note="mar/pages/MarSearchField.vue. A page's own search, in its toolbar: the magnifier, the placeholder (“Search workflows”), ⌘/ to focus it; typed, a × clears it. Home and Create use the larger Search (Molecules)."
  >
    <Cells :min="220">
      <Cell label="idle"><MarSearchField v-model="empty" placeholder="Search" shortcut /></Cell>
      <Cell label="focus" force="focus" target="label, input">
        <MarSearchField v-model="empty" placeholder="Search" />
      </Cell>
      <Cell label="typed"><MarSearchField v-model="query" placeholder="Search" /></Cell>
    </Cells>
  </Section>

  <Section
    title="Select"
    note="ui/Select.vue. One choice from a short list. The trigger is a field with a chevron; the list is a menu where the pick fills its row (Desktop also puts a check at its end). More than about seven options, or options that need a picture: a menu instead."
  >
    <Cells :min="220">
      <Cell label="idle"
        ><Select v-model="place" :options="PLACES" label="Place" class="w-44"
      /></Cell>
      <Cell label="hover" force="hover" target="button">
        <Select v-model="place" :options="PLACES" label="Place" class="w-44" />
      </Cell>
      <Stage id="select-menu" label="open" />
    </Cells>
  </Section>

  <Section
    title="Switch and checkbox"
    note="A switch turns a setting on or off right away (ui/Switch.vue). A checkbox picks items, or agrees to something before a button runs (ui/Checkbox.vue); on a picture it takes the overlay look."
  >
    <Cells :min="180">
      <Cell label="switch · on"><Switch v-model="on" aria-label="Auto start" /></Cell>
      <Cell label="switch · off"><Switch v-model="off" aria-label="Auto start" /></Cell>
      <Cell label="switch · focus" force="focus" target="button">
        <Switch v-model="on" aria-label="Auto start" />
      </Cell>
      <Cell label="switch · with label" fill>
        <Switch v-model="on" label="Start with Desktop" />
      </Cell>
      <Cell label="checkbox · on"><Checkbox v-model="on" aria-label="Select" /></Cell>
      <Cell label="checkbox · off"><Checkbox v-model="off" aria-label="Select" /></Cell>
    </Cells>
  </Section>
</template>
