<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import { DialogDescription, DialogRoot, DialogTitle, RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import Button from '../../ui/Button.vue'
import DialogContent from '../../ui/DialogContent.vue'
import { buttonVariants } from '../../ui/button.variants'
import { cn } from '../../ui/cn'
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
 * Ported from ComfyUI_frontend main, packages/account-ui/src/billing/
 * addCredits/ (AddCreditsDialog, AmountStep, AmountField, AmountFooter,
 * OpenedStep), on Mar's DialogContent and Button. Strings from main.json
 * "addCreditsDialog"; on Desktop checkout opens in the browser.
 */
const open = computed({
  get: () => addCredits.open,
  set: (v) => {
    if (!v) closeAddCredits()
  }
})
const selected = computed(() =>
  addCredits.amount.kind === 'preset' ? String(addCredits.amount.cents) : undefined
)
const custom = computed(() => (addCredits.amount.kind === 'custom' ? addCredits.amount.input : ''))
const credits = computed(() =>
  pickedCents.value === undefined
    ? '— credits'
    : `${centsToCredits(pickedCents.value).toLocaleString('en-US')} credits`
)
function pick(v: unknown): void {
  if (typeof v === 'string') pickPreset(Number(v))
}
function reopen(): void {
  reopenCheckout()
  toast('Checkout opened in your browser')
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogContent size="sm" class="ha-ac">
      <div class="flex items-center px-4 pt-4 pr-12">
        <DialogTitle class="text-ui font-medium">{{
          addCredits.step === 'opened' ? 'Checkout opened in your browser' : 'Add credits'
        }}</DialogTitle>
      </div>

      <!-- Amount (AddCreditsAmountStep + AmountField). -->
      <template v-if="addCredits.step === 'amount'">
        <div class="flex flex-col gap-4 p-4">
          <DialogDescription class="sr-only">Pick how much to add.</DialogDescription>
          <RadioGroupRoot
            :model-value="selected"
            :disabled="addCredits.opening"
            orientation="horizontal"
            class="grid grid-cols-4 gap-2"
            aria-label="Add credits"
            @update:model-value="pick"
          >
            <RadioGroupItem
              v-for="c in PRESETS_CENTS"
              :key="c"
              :value="String(c)"
              :class="cn(buttonVariants({ variant: 'subtle', size: 'lg' }), 'ha-ac-preset')"
            >
              {{ dollars(c) }}
            </RadioGroupItem>
          </RadioGroupRoot>
          <div class="flex flex-col gap-2">
            <label for="ha-ac-amount" class="text-ui text-muted-foreground"
              >Or enter an amount</label
            >
            <div class="ha-ac-field" :class="amountError && 'is-error'">
              <span class="text-muted-foreground" aria-hidden="true">$</span>
              <input
                id="ha-ac-amount"
                :value="custom"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                :disabled="addCredits.opening"
                :aria-invalid="amountError ? true : undefined"
                @input="typeAmount(($event.target as HTMLInputElement).value)"
              />
            </div>
            <p class="ha-ac-error" aria-live="polite">{{ amountError }}</p>
          </div>
        </div>
        <!-- AddCreditsAmountFooter: what you get, what you pay, Continue ↗. -->
        <div class="ha-ac-foot justify-between">
          <div class="flex min-w-0 flex-col">
            <span class="font-semibold tabular-nums">{{ credits }}</span>
            <span class="text-ui text-muted-foreground tabular-nums">{{
              pickedCents === undefined ? '' : `${money(pickedCents)}, paid at checkout`
            }}</span>
          </div>
          <Button
            variant="primary"
            size="lg"
            :disabled="pickedCents === undefined"
            :aria-busy="addCredits.opening || undefined"
            @click="continueToCheckout()"
          >
            {{ addCredits.opening ? 'Opening…' : 'Continue' }}<ArrowUpRight :size="14" />
          </Button>
        </div>
      </template>

      <!-- Checkout open in the browser (AddCreditsOpenedStep). -->
      <template v-else>
        <div class="flex flex-col gap-4 p-4">
          <DialogDescription class="text-ui text-muted-foreground">
            Credits are added to this workspace as soon as your payment goes through.
          </DialogDescription>
          <dl class="ha-ac-summary">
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
              <dd class="tabular-nums">
                {{ pickedCents === undefined ? '' : money(pickedCents) }}
              </dd>
            </div>
          </dl>
        </div>
        <div class="ha-ac-foot justify-end">
          <Button variant="ghost" size="lg" @click="reopen()"
            >Reopen checkout<ArrowUpRight :size="14"
          /></Button>
          <Button variant="secondary" size="lg" @click="closeAddCredits()">Close</Button>
        </div>
      </template>
    </DialogContent>
  </DialogRoot>
</template>

<style scoped>
/* The frontend's 400px dialog, in Mar's surface (DialogContent sm). */
:global(.ha-ac) {
  width: min(400px, 95vw) !important;
}
.ha-ac-preset {
  font-size: 14px;
  border: 1px solid transparent;
}
.ha-ac-preset[data-state='checked'] {
  border-color: var(--color-base-foreground);
}
.ha-ac-field {
  display: flex;
  height: 40px;
  align-items: center;
  gap: 8px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background: var(--color-secondary-background);
}
.ha-ac-field:focus-within {
  border-color: var(--color-base-foreground);
}
.ha-ac-field.is-error {
  border-color: var(--color-status-danger);
}
.ha-ac-field input {
  min-width: 0;
  flex: 1;
  background: transparent;
  font-size: 14px;
  outline: none;
}
.ha-ac-error {
  min-height: 20px;
  font-size: var(--text-ui);
  color: var(--color-status-danger);
}
.ha-ac-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px;
  border-top: 1px solid var(--color-border-default);
}
.ha-ac-summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  border-radius: var(--radius-control);
  background: var(--color-secondary-background);
  font-size: var(--text-ui);
}
</style>
