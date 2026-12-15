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
- When a screen needs new data from Electron, land the host-contract change here first. Platform reads the host contract from a pinned commit of this repo (the `@comfyorg/desktop-host-contract` line in its `pnpm-workspace.yaml`), so the platform PR moves that pin to the merged commit. Platform CI then builds this repo's `main` against the new shell-ui.
- To see a platform change in Desktop, run `pnpm link <platform checkout>/packages/shell-ui` and then `pnpm run dev`. Use `pnpm run preview` to see it in a browser. Never commit the link.
- A merged shell-ui change reaches Desktop only after two more PRs merge. First, platform's release PR (`chore: release shell-ui X.Y.Z`) publishes the version. Desktop's `update-shell-ui.yml` checks twice an hour and opens `chore(deps): bump @comfyorg/shell-ui to X.Y.Z` for the stable version tagged `latest` on public npm. The bot leaves an open bump PR untouched. Review the pin and lockfile, then approve it for the merge queue once satisfied. If auto-merge failed, queue it manually after approval and CI. To skip a candidate, turn off auto-merge. Close the PR only after `@comfyorg/shell-ui@latest` points to a newer stable version. Otherwise the bot can propose the same version again.
- A release branch gets shell-ui by a separate route. Platform's `desktop-shell-approval.yml` opens a PR there that adds `.github/desktop-cuts/<desktop version>.json`. Merging it publishes the version, and this repo's `desktop-shell-cut.yml` then opens a PR that pins it on that release branch. Merge that PR before building the release.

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
