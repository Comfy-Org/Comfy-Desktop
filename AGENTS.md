# Agent guidelines

## Where a Desktop change goes

Most Desktop screens are not in this repo. They come from the npm package `@comfyorg/shell-ui`, pinned in `package.json`. Its source is `packages/shell-ui` in Comfy-Org/platform.

| What changes                                                                                                                                                                                                                          | Where it goes                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| The side panel, Home, Templates, Workflows, Apps, Assets, Builds, Settings, the build picker, the install progress window, the system dialog, the title bar popup's Global Settings and instance picker views, and their translations | Comfy-Org/platform `packages/shell-ui` |
| The title bar, its tooltip, the rest of its popup, and their translations                                                                                                                                                             | this repo, `src/renderer`              |
| The Electron main process, preload and menus                                                                                                                                                                                          | this repo, `src/main`, `src/preload`   |
| The data and calls between a screen and Electron (the host contract)                                                                                                                                                                  | this repo, `packages/host-contract`    |

- If a screen's files are not under `src/renderer`, the screen lives in shell-ui. Change it in platform, and never add a copy here.
- When a screen needs new data from Electron, land the host-contract change here first. Platform reads the host contract from a pinned commit of this repo (the `@comfyorg/desktop-host-contract` line in its `pnpm-workspace.yaml`), so the platform PR moves that pin to the merged commit. Platform CI can then call [Desktop CI](.github/workflows/ci.yml) to test the new shell-ui against a pinned Desktop commit. The candidate replaces only the installed package. If it adds a runtime dependency missing from Desktop’s locked install, the run can fail with a missing module.
- To see a platform change in Desktop, run `pnpm link <platform checkout>/packages/shell-ui` and then `pnpm run dev`. Use `pnpm run preview` to see it in a browser. Never commit the link.
- Run Prepare Desktop release on main to publish Shell UI and pin it on the new release branch. QA can review the packaged RC. Anyone with merge permission can squash-merge the generated Stable PR after CI to start promotion. See [Releasing](README.md#releasing) for retries and existing branches.
- Release cuts and merged Shell UI hotfixes queue a separate main dependency PR. Daily reconciliation retries missed updates. Run Update shell-ui dependency manually with an exact version to retry sooner or leave it blank for the highest stable Shell UI pin across Desktop release branches.

## Testing principles

Follow the [Desktop testing principles](README.md#testing-principles) when writing or reviewing tests.
For a user journey, exercise the actual control, including inside helpers. If removing the control
or disconnecting its handler would leave the test green, the test misses that interaction.
Reserve direct bridge and IPC calls for fixture setup, observation, or tests of those contracts.

Before merging a staging-only feature, [check both builds](README.md#check-a-staging-only-feature).
Verify that the feature works on staging and stays off in a standard build from the same commits.

## Isolated Desktop tests

For packaged smoke tests and one-off probes, use both `args` and `env` from
`isolatedElectronLaunch(homeDir, args)` in `e2e/support/isolatedElectron.ts`.
On macOS a temporary home without `--use-mock-keychain` can trigger a system
keychain reset prompt. Cancel it. Never reset the user's keychain for a test.

## No code comments

This repository does not allow code comments.

- Do not write code comments: no `//` lines, no `/* */` blocks, no JSDoc, and no Vue or HTML `<!-- -->` comments, in source, tests, scripts, or E2E specs.
- Make the code say it with names, extracted functions, types, and tests. In tests, a comment becomes an `it` title, a `test.step` name, an assertion message, or nothing.
- Rationale, history, ticket links, workarounds, and TODOs go in the commit message, the PR description, or an issue.
- Tool directives (`eslint-disable-next-line`, `@ts-expect-error`, `/// <reference>`, `@vitest-environment`, `prettier-ignore`) are allowed. Never append a prose reason to one.
- Published API specs keep their JSDoc. Files other projects consume as a contract, listed in `publishedApiSpecs` in `eslint.config.ts` (today the bridge contract `packages/host-contract/src/types/comfyDesktopBridge.ts`), may have `/** */` doc comments. Line comments and plain block comments are still not allowed there.
- `desktop/no-comments` in `pnpm run lint` enforces this. `pnpm run lint:fix` deletes offending comments. See `scripts/eslint/README.md`.

## Links to comfy.org

- Send every user-facing comfy.org link through `productLink(url, campaign)` from `packages/host-contract/src/shared/productLink.ts`. `desktop/product-link-utm` in `pnpm run lint` enforces this.
- The UTM convention and campaign naming live in [docs/guidance/product-links.md](https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/docs/guidance/product-links.md) in ComfyUI_frontend.

## Design review

- When reviewing a change a user can see, also run the [design-os](https://github.com/Comfy-Org/design-os) design review (`/comfydesign-design-review <PR link>`).

## Shared telemetry

Follow [the telemetry recipe](docs/guidance/telemetry.md). Reuse `EVENTS` from
`@comfyorg/desktop-host-contract/src/shared/telemetryEvents`. Register new
`comfy.platform.<domain>.<past_tense_action>` names there and review the baseline
diff. Never construct names inline, rewrite on send or set `client` at the call
site. Use the validated factory for app-page events. Test the action and exact
wire name. Run `pnpm exec eslint --fix <file>`.
