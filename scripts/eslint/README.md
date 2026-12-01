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
