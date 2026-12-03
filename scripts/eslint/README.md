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
`src/shared/productLink.ts`. It also rejects a literal campaign that is not
snake_case. Tests and preview fixtures are outside the rule. A comfy.org URL
that is not a link a person follows (an API or asset origin, a page loaded as
the app) takes an `eslint-disable-next-line desktop/product-link-utm`
directive. The convention is
https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/docs/guidance/product-links.md

Run the focused tests with:

```sh
pnpm exec vitest run scripts/eslint/product-link-utm.test.ts
```

# Type sizes

The local ESLint rule `desktop/no-typed-type-sizes` keeps font sizes and line
heights on the design system's type scale in `src`. Use a Tailwind text step,
such as `text-xs`, `text-sm` or `text-base`, or a step the design system adds,
such as `text-2xs`. Steps are named by size, not by role.

The rule rejects:

- typed-in sizes: arbitrary classes such as `text-[13px]`, `text-xs/[18px]` and
  `leading-[1.4]`, and `font-size` or `line-height` with a number in CSS
  strings;
- the Desktop-only theme tokens `text-ui`, `text-heading`, `text-subtitle`,
  `text-title` and `text-display` from
  `src/renderer/src/assets/design-system-theme.css`.

Variables (`text-[length:var(--x)]`, `font-size: var(--x)`) and keywords
(`leading-[inherit]`) pass. When no step fits, the step belongs in the design
system's theme as a `--text-*` variable, not in Desktop.

The rule does not see the `font` shorthand (`[font:13px_…]`), `.css` files
such as `main.css`, or numeric `fontSize` and `lineHeight` in style objects.
Treat those the same way by hand.

`typed-type-sizes-baseline.json` freezes how many of these each file had when
the rule arrived. A file may keep that many and fails on one more. When a
change removes some, lower the file's number, or drop the file at zero: the
tests fail while a number is higher than what the file has, so a removed size
cannot quietly come back.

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
`src/shared/productLink.ts`. It also rejects a literal campaign that is not
snake_case. Tests and preview fixtures are outside the rule. A comfy.org URL
that is not a link a person follows (an API or asset origin, a page loaded as
the app) takes an `eslint-disable-next-line desktop/product-link-utm`
directive. The convention is
https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/docs/guidance/product-links.md

Run the focused tests with:

```sh
pnpm exec vitest run scripts/eslint/product-link-utm.test.ts
```

# Theme type tokens

The local ESLint rule `desktop/no-typed-type-sizes` rejects typed-in font sizes
and line heights in `src`: arbitrary classes such as `text-[13px]`,
`text-xs/[18px]` and `leading-[1.4]`, and `font-size` or `line-height` with a
number in CSS strings. Use a type token from the theme in
`src/renderer/src/assets/design-system-theme.css`, such as `text-ui`, or a
Tailwind step such as `text-sm`. Variables (`text-[length:var(--x)]`,
`font-size: var(--x)`) and keywords (`leading-[inherit]`) pass.

Which one fits: outside design-system components, use the theme type token
for the role, such as `text-ui`. On a design-system component, use a Tailwind
step such as `text-sm` (see the last paragraph).

The rule does not see the `font` shorthand (`[font:13px_…]`), `.css` files
such as `main.css`, or numeric `fontSize` and `lineHeight` in style objects.
Treat those the same way by hand.

`typed-type-sizes-baseline.json` freezes how many typed-in sizes each file had
when the rule arrived. A file may keep that many and fails on one more. When a
change removes some, lower the file's number, or drop the file at zero: the
tests fail while a number is higher than what the file has, so a removed size
cannot quietly come back.

Design-system components merge the classes passed to them, and their merge
does not know theme type tokens yet: `text-ui` on a design-system `Button`
replaces the button's text color. Until the design system learns them, keep the
existing size on those components and do not add new ones without asking.

Run the focused tests with:

```sh
pnpm exec vitest run scripts/eslint/no-typed-type-sizes.test.ts
```
