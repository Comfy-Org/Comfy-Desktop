<script setup lang="ts">
import { DialogRoot } from 'reka-ui'
import { ChevronDown } from 'lucide-vue-next'
import MarBuildSelect from '../../builds/MarBuildSelect.vue'
import TplM3Panel, { type M3Issue } from '../../templateModal/TplM3Panel.vue'
import {
  aboutFor,
  fmtGb,
  infoFor,
  mediaFor,
  needsFor,
  totalGb
} from '../../templateModal/templateData'
import {
  inputRowsFor,
  modelRowsFor,
  type ModelMark,
  type ModelRow
} from '../../templateModal/tplRequirements'
import { HUB_WORKFLOWS, hubTemplate } from '../../explore/hubWorkflows'
import '../../assets/AssetDetail.vue'
import { instances } from '../../../useProto'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'

const localWf = hubTemplate(HUB_WORKFLOWS.find((w) => w.runs !== 'cloud' && w.sizeGb > 0)!)
const partnerWf = hubTemplate(HUB_WORKFLOWS.find((w) => w.runs === 'cloud')!)
const local = instances.value.find((i) => i.kind === 'local')!
const cloud = instances.value.find((i) => i.kind === 'cloud')!
const rows = (mark: Exclude<ModelMark, 'downloading' | 'paused' | 'stopped'>): ModelRow[] =>
  modelRowsFor(needsFor(localWf), mark)
const live = (mark: 'downloading' | 'paused'): ModelRow[] =>
  rows('missing').map((r, i) => (i === 0 ? { ...r, mark, progress: 0.38 } : r))
const SIGNED_OUT: M3Issue = {
  tone: 'info',
  text: 'New accounts get free credits.',
  short: 'New accounts get free credits.'
}
const base = {
  template: localWf,
  info: infoFor(localWf),
  about: aboutFor(localWf)[0] ?? '',
  total: fmtGb(totalGb(localWf)),
  inputs: inputRowsFor(localWf, mediaFor(localWf)),
  modelsNote: '',
  partner: false,
  primaryDisabled: false,
  progress: 0,
  build: local
}
const STATES = [
  {
    label: 'models to download',
    props: { ...base, models: rows('missing'), primaryLabel: 'Download and open' }
  },
  {
    label: 'downloading · a ring per model',
    props: { ...base, models: live('downloading'), primaryLabel: 'Open' }
  },
  {
    label: 'paused · Resume on the row',
    props: { ...base, models: live('paused'), primaryLabel: 'Open' }
  },
  {
    label: 'installed · ready',
    props: { ...base, models: rows('installed'), primaryLabel: 'Open' }
  },
  {
    label: 'offline · one muted line, no download buttons',
    props: { ...base, models: rows('missing'), primaryLabel: 'Open', offline: true }
  },
  {
    label: 'partner · Cloud, signed out',
    props: {
      ...base,
      template: partnerWf,
      info: infoFor(partnerWf),
      about: aboutFor(partnerWf)[0] ?? '',
      inputs: inputRowsFor(partnerWf, mediaFor(partnerWf)),
      models: [],
      partner: true,
      total: '',
      build: cloud,
      issue: SIGNED_OUT,
      primaryLabel: 'Log in to run on Cloud'
    }
  }
]
</script>

<template>
  <Section
    title="Workflow details"
    note="What a workflow makes and what it needs, before it opens: the picture or graph on the stage, the panel beside it. Opened from a workflow card, a search result or Home's rows. Live."
  >
    <Cells :min="680">
      <AppShot label="on a local build" run="workflow-details" />
    </Cells>
  </Section>

  <Section
    title="The panel"
    note="One component (templateModal/TplM3Panel.vue) in two places: this modal, and ComfyUI's Templates dialog on the canvas. Top to bottom: the name and × , ComfyUI · use case · uses, the description (Show more), Models (count, state, total size, Download all; one row per model with its own action), Inputs as badges, Details. The foot: one status line when needed, then Open as a split button whose chevron picks the build."
  >
    <Cells :min="380">
      <Cell v-for="s in STATES" :key="s.label" :label="s.label" on="bare" :height="660">
        <DialogRoot :open="true" :modal="false">
          <div class="ds-wd">
            <TplM3Panel v-bind="s.props">
              <template #picker>
                <MarBuildSelect
                  :selected-id="s.props.build.id"
                  side="top"
                  align="end"
                  width-of=".mar-tpl3-split"
                >
                  <template #trigger>
                    <button type="button" class="mar-split-more" aria-label="Change build">
                      <ChevronDown :size="14" />
                    </button>
                  </template>
                </MarBuildSelect>
              </template>
            </TplM3Panel>
          </div>
        </DialogRoot>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Both placements"
    note="The same panel, the same rules. In ComfyUI's Templates dialog, Open on the current build replaces the canvas's workflow; another build opens like the modal does."
  >
    <Cells :min="520">
      <AppShot label="Home · the modal" run="workflow-details" />
      <AppShot label="ComfyUI · Templates dialog" run="canvas-template-detail" />
      <AppShot label="partner workflow · Cloud" run="workflow-details-partner" />
    </Cells>
  </Section>
</template>

<style>
.ds-wd {
  display: flex;
  width: 420px;
  max-width: 100%;
  height: 640px;
}
.ds-wd > * {
  flex: 1;
}
</style>
