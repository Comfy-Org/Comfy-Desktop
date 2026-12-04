import { reactive } from 'vue'

/**
 * Playground › Build picker (DES-1328): where Home and the Agent page let
 * you pick the build a chat runs on, with M4's search box.
 *  - In page header (default): the build belongs to the chat, so it sits by
 *    the Agent title, and above the box on Home, which has no chat yet. The
 *    box stays exactly Mar's.
 *  - In composer: inside the box, before send, as Runs on did before.
 *  - In title bar: Mar's breadcrumb (Home › build ⌄).
 * `?homeBox=ours` (the design scripts) starts in the composer.
 */
export type BuildPickerAt = 'header' | 'composer' | 'titlebar'
export const BUILD_PICKERS: { value: BuildPickerAt; label: string }[] = [
  { value: 'header', label: 'In page header' },
  { value: 'composer', label: 'In composer' },
  { value: 'titlebar', label: 'In title bar' }
]

export const buildPicker = reactive({
  at: (new URLSearchParams(location.search).get('homeBox') === 'ours'
    ? 'composer'
    : 'header') as BuildPickerAt
})
