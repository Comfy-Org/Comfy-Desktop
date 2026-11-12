<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import { DialogDescription, DialogRoot, DialogTitle } from 'reka-ui'
import Button from '../../ui/Button.vue'
import DialogContent from '../../ui/DialogContent.vue'
import Input from '../../ui/Input.vue'
import SegmentedControl from '../../ui/SegmentedControl.vue'
import { toast } from '../../useProto'
import {
  addCredits,
  amountError,
  centsToCredits,
  closeAddCredits,
  continueToCheckout,
  dollars,
  money,
  pickedCents,
  pickPreset,
  PRESETS_CENTS,
  reopenCheckout,
  typeAmount
} from './addCredits'

/**
 * Add credits (Alex 11-11: "adding credits is just a dialog that pops up").
 * Layout, steps, behaviour and copy from ComfyUI_frontend main (packages/
 * account-ui/src/billing/addCredits/: Dialog, AmountStep, AmountField,
 * AmountFooter, OpenedStep; main.json "addCreditsDialog"). The look is
 * Mar's (Alex 11-11: "have the prototype's style take over"): her
 * DialogContent, SegmentedControl (the presets), Input, Button and tokens,
 * laid out like her other dialogs. On Desktop checkout opens in the browser.
 */
const open = computed({
  get: () => addCredits.open,
  set: (v) => {
    if (!v) closeAddCredits()
  }
})
// Presets: Mar's SegmentedControl; typing an amount clears the pick.
const PRESETS = PRESETS_CENTS.map((c) => ({ value: String(c), label: dollars(c) }))
const selected = computed({
  get: () => (addCredits.amount.kind === 'preset' ? String(addCredits.amount.cents) : ''),
  set: (v: string) => pickPreset(Number(v))
})
const custom = computed({
  get: () => (addCredits.amount.kind === 'custom' ? addCredits.amount.input : ''),
  set: (v: string) => typeAmount(v)
})
const credits = computed(() =>
  pickedCents.value === undefined
    ? '— credits'
    : `${centsToCredits(pickedCents.value).toLocaleString('en-US')} credits`
)
function reopen(): void {
  reopenCheckout()
  toast('Checkout opened in your browser')
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogContent size="sm" class="px-6 pt-6 pb-5">
      <DialogTitle class="pr-8 text-heading font-semibold">{{
        addCredits.step === 'opened' ? 'Checkout opened in your browser' : 'Add credits'
      }}</DialogTitle>

      <!-- Amount: presets, or an amount of your own; what you get; Continue ↗. -->
      <template v-if="addCredits.step === 'amount'">
        <DialogDescription class="sr-only">Pick how much to add.</DialogDescription>
        <SegmentedControl
          v-model="selected"
          :options="PRESETS"
          variant="contained"
          class="mt-4 grid w-full grid-cols-4 [&>*]:w-full"
          aria-label="Amount"
        />
        <label class="mt-4 block text-ui text-muted-foreground" for="ha-ac-amount"
          >Or enter an amount</label
        >
        <Input
          id="ha-ac-amount"
          v-model="custom"
          size="lg"
          inputmode="decimal"
          autocomplete="off"
          class="mt-1.5"
          :disabled="addCredits.opening"
          :aria-invalid="amountError ? true : undefined"
        >
          <template #leading><span class="text-muted-foreground">$</span></template>
        </Input>
        <p class="mt-1.5 min-h-5 text-ui text-status-danger" aria-live="polite">
          {{ amountError }}
        </p>
        <div class="mt-3 flex items-center justify-between gap-4">
          <div class="flex min-w-0 flex-col">
            <span class="text-ui font-semibold tabular-nums">{{ credits }}</span>
            <span class="text-ui text-muted-foreground tabular-nums">{{
              pickedCents === undefined ? '' : `${money(pickedCents)}, paid at checkout`
            }}</span>
          </div>
          <Button
            variant="primary"
            :disabled="pickedCents === undefined"
            :aria-busy="addCredits.opening || undefined"
            @click="continueToCheckout()"
          >
            {{ addCredits.opening ? 'Opening…' : 'Continue' }}<ArrowUpRight :size="13" />
          </Button>
        </div>
      </template>

      <!-- Checkout is open in the browser; credits land when it's paid. -->
      <template v-else>
        <DialogDescription class="mt-2 text-ui leading-relaxed text-muted-foreground">
          Credits are added to this workspace as soon as your payment goes through.
        </DialogDescription>
        <dl class="mt-4 flex flex-col gap-1 rounded-control bg-secondary-background p-3 text-ui">
          <div class="flex justify-between">
            <dt class="text-muted-foreground">Credits</dt>
            <dd class="tabular-nums">
              {{
                pickedCents === undefined
                  ? '—'
                  : centsToCredits(pickedCents).toLocaleString('en-US')
              }}
            </dd>
          </div>
          <div class="flex justify-between">
            <dt class="text-muted-foreground">Amount</dt>
            <dd class="tabular-nums">{{ pickedCents === undefined ? '' : money(pickedCents) }}</dd>
          </div>
        </dl>
        <div class="mt-5 flex justify-end gap-2">
          <Button variant="ghost" @click="reopen()"
            >Reopen checkout<ArrowUpRight :size="13"
          /></Button>
          <Button variant="secondary" @click="closeAddCredits()">Close</Button>
        </div>
      </template>
    </DialogContent>
  </DialogRoot>
</template>
