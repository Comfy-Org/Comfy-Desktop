# Translated interface text

`pnpm run lint` runs `desktop/no-untranslated-ui` on production TypeScript and Vue
in `src`. Add copy to both files in `src/renderer/src/locales` and translate it
when the action runs or the view renders. Reuse a shell key if it already names
the same action. Include the original path, identifier or error as a parameter
when it helps diagnose the failure.

The rule checks menu labels, dialog actions and buttons, tooltips, placeholders,
alt text, accessible names, literal failure messages on `ok: false` results and
text in Vue templates. It follows literal branches, fallback values and
interpolated text in those positions. For example, `{ label: 'OK' }` fails.
Use `{ label: t('modal.ok') }`. A dynamic build name or a template containing
only variables and punctuation passes.

The rule leaves diagnostic logging, test fixtures, technical names, flags, URLs
and label fallbacks paired with a translation key alone. It has no autofix.
`ui-copy-exceptions.json` limits the remaining legacy cases by file, field,
literal text and number of occurrences. `{}` represents one interpolation.
The list covers internal picker replies, cancellation and repair diagnostics,
stored snapshot names, hidden source fields, hardware and size labels, and
unused pinned-section titles.
Remove the matching entry when removing a legacy literal. Avoid file-wide
exemptions for new copy.

Review generated HTML, injected scripts, strings returned by helpers,
indirectly assigned dialog options, server diagnostics and dynamic keys
manually. Check the active language, accessible names and escaped substitutions
in both English and Simplified Chinese. Keep cancellation and recovery decisions
on structured values. The shared screens have their own ESLint check in
`platform/packages/shell-ui`.

Run the focused tests with

```sh
pnpm exec vitest run scripts/eslint/no-untranslated-ui.test.ts src/main/lib/desktopLocaleCoverage.test.ts
```

# Vue component style guardrail

Use Tailwind utilities for component styling. The local ESLint rule
`desktop/no-new-vue-style-blocks` rejects every new top-level Vue SFC `<style>`
block, including scoped, module, empty, and external `src` blocks. It runs in
`pnpm run lint`, `pnpm run lint:fix`, and the existing CI Lint job. It has no
autofix because removing CSS can change the rendered UI.

The Vue ESLint parser identifies blocks, so examples in comments or script
strings do not trigger the rule. Dedicated CSS files, shared theme CSS, and
styles embedded in standalone HTML integration code are outside this rule.

## Existing exceptions

`vue-style-exceptions.json` records the 15 blocks retained by the Tailwind
migration: 13 animation blocks (including the title bar's reduced-motion
override), the chooser's `@property --rows` registration, and the terminal's
unlayered xterm integration overrides. Each entry documents its reason and the
SHA-256 of the complete block, including opening/closing tags and attributes.
Only CRLF line endings are normalized to LF.

An exception permits that exact block once, in that exact repository-relative
file. It does not permit a second block, changes to the existing CSS or its
attributes, or moving/copying the block to another file. Edits elsewhere in the
component and removal of the block are allowed. Removing a block also requires
removing its manifest entry; the tests fail while an entry has no matching
block, so a stale entry cannot silently re-permit that CSS. Do not regenerate
fingerprints to silence lint: any necessary exception change needs deliberate
review of its CSS and reason.

Run the focused tests with:

```sh
pnpm exec vitest run scripts/eslint/no-new-vue-style-blocks.test.ts
```

The tests also run in the normal `pnpm run test` suite. The rule and tests are
included in the Node TypeScript check.

# No code comments

The local ESLint rule `desktop/no-comments` rejects every comment in linted
files: line, block, and JSDoc comments in TypeScript, JavaScript, and Vue
scripts, and HTML comments anywhere in a Vue SFC. It allows tool directives
that change how a tool behaves: ESLint directives, `@ts-expect-error`,
`@ts-ignore`, `@ts-nocheck`, triple-slash references, `@vitest-environment`,
`prettier-ignore`, coverage ignore hints, `@vite-ignore`, `@__PURE__`, and
shebangs. It also rejects a prose reason after an ESLint directive (`-- why`)
or after `@ts-expect-error`.

The `allowDocComments` option keeps `/** */` doc comments and still rejects
every other comment. `eslint.config.ts` turns it on only for
`publishedApiSpecs`, the files other projects consume as a contract, such as
the bridge types published as `@comfyorg/comfyui-desktop-bridge-types`.

`pnpm run lint:fix` deletes the comment, including its line when the comment
is alone on it, and strips directive reasons. Run Prettier afterwards to tidy
any blank lines left behind. CSS comments inside `<style>` blocks, and comments
in YAML, shell, Python, and other files ESLint does not lint, are outside this
rule.

Run the focused tests with:

```sh
pnpm exec vitest run scripts/eslint/no-comments.test.ts
```

# Product links carry UTM parameters

The local ESLint rule `desktop/product-link-utm` rejects a string, template
literal or Vue attribute value in `src/` that holds a link to `comfy.org`,
`www.comfy.org`, `docs.comfy.org`, `blog.comfy.org` or `registry.comfy.org`,
unless it is the first argument of `productLink` from
`packages/host-contract/src/shared/productLink.ts`. It also rejects a literal campaign that is not
snake_case. Tests and preview fixtures are outside the rule. A comfy.org URL
that is not a link a person follows (an API or asset origin, a page loaded as
the app) takes an `eslint-disable-next-line desktop/product-link-utm`
directive. The convention is
https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/docs/guidance/product-links.md

Run the focused tests with:

```sh
pnpm exec vitest run scripts/eslint/product-link-utm.test.ts
```
