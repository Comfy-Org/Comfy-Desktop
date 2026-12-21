<script setup lang="ts">
import { ArrowRight } from 'lucide-vue-next'
import { NAMES, VERSIONS } from '../names'
import { PAGES } from '../registry'

const first = (g: string): string => `#/${PAGES.find((p) => p.group === g)?.id ?? 'about'}`
const count = (g: string): number => PAGES.filter((p) => p.group === g).length
const LEVELS = [
  {
    group: 'Foundations',
    text: 'colour, type, radius, surfaces, blur, motion, icons, interactions.'
  },
  {
    group: 'Atoms',
    text: 'the reused primitives: buttons, form controls, tabs, menus, tooltip, status.'
  },
  {
    group: 'Molecules',
    text: 'atoms put together: workflow card, build card, split button, search, empty state, toast.'
  },
  {
    group: 'Organisms',
    text: 'whole regions: title bar, sidebar, Home, Create, Workflow details, the Filters bar.'
  },
  { group: 'Pages', text: 'each page of the app, live, with the parts it uses.' }
]
</script>

<template>
  <article class="ds-doc">
    <h1>Comfy Desktop · Design system</h1>
    <p>
      The parts the New UI is built from, for the design team, drawn from the prototype's real code
      so it can't drift. Each piece says what it is, when to use it (and when not), its real states,
      its tokens and where it is used. Dark by default; Light or Both from the header.
    </p>

    <h2>Built bottom-up</h2>
    <div class="ds-parts">
      <a v-for="l in LEVELS" :key="l.group" :href="first(l.group)" class="ds-part">
        <strong>{{ l.group }}</strong>
        <span>{{ l.text }}</span>
        <small>{{ count(l.group) }} pages <ArrowRight :size="13" /></small>
      </a>
    </div>
    <p>
      A molecule or an organism names the parts it is built from, under its title. Only what is
      reused the same way in several places is here; what is still being decided is marked Open.
    </p>

    <h2>Which version</h2>
    <p>Everything shows M3 · Latest unless a page says otherwise.</p>
    <ul>
      <li v-for="v in VERSIONS" :key="v.id">
        <strong>{{ v.name }}</strong
        >: {{ v.note }}
      </li>
    </ul>

    <h2>Reading a page</h2>
    <ul>
      <li>
        <strong>Overview</strong>: one live example, when to use it, Do and Don't, its rules, where
        it is used and what is open.
      </li>
      <li><strong>States</strong>: every real state, forced on the real component.</li>
      <li><strong>Specs</strong>: its tokens, read from what renders.</li>
      <li><strong>Code</strong>: where it lives and how to use it.</li>
    </ul>

    <h2>Words</h2>
    <ul>
      <li>
        <strong>{{ NAMES.catalog }}</strong> is the catalog of workflow templates: the sidebar row,
        Home's row, the page and the search groups. <strong>{{ NAMES.own }}</strong> are the
        person's own, under My work (M4). Decided Dec 3, 2026; every page reads the name from one
        place.
      </li>
      <li>
        <strong>{{ NAMES.myWork }}</strong> groups Assets and Builds in the sidebar;
        <strong>build</strong>, never instance.
      </li>
      <li>Spacing follows the Tailwind scale; there are no spacing tokens of our own.</li>
      <li>Type sizes are being decided: see Type. Never hard-code <code>text-[Npx]</code>.</li>
    </ul>

    <details class="ds-fold">
      <summary>How it is built</summary>
      <ul>
        <li>Tokens come from ComfyUI_frontend's design system (<code>ui/tokens.css</code>).</li>
        <li>
          Components are the prototype's own (<code>landing/ui/</code>, <code>landing/mar/</code>);
          each page names its files.
        </li>
        <li>
          Each theme is a frame of the same page; hover, focus and pressed are forced by copying the
          rules that use them (<code>kit/force.ts</code>); whole screens are live frames of the app
          (<code>kit/AppShot.vue</code>).
        </li>
        <li>To add a part: a page in <code>pages/</code>, listed in <code>registry.ts</code>.</li>
      </ul>
    </details>
  </article>
</template>

<style>
.ds-parts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  gap: 12px;
  margin: 4px 0 8px;
}
.ds-doc a.ds-part {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 18px 18px 16px;
  border-radius: 14px;
  background: var(--color-app-background);
  box-shadow: inset 0 0 0 1px var(--color-border-default);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  line-height: 21px;
  text-decoration: none;
  transition:
    background-color 140ms ease,
    box-shadow 140ms ease;
}
.ds-doc a.ds-part:hover {
  background: var(--color-card-background);
  box-shadow: inset 0 0 0 1px var(--color-border-strong);
}
.ds-part strong {
  font-size: var(--text-sm);
}
.ds-part span::first-letter {
  text-transform: uppercase;
}
.ds-part small {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: auto;
  padding-top: 8px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
.ds-doc a.ds-part:hover small {
  color: var(--color-base-foreground);
}
</style>
