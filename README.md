<div align="center">

<img src="assets/Comfy_Logo_x512.png" alt="Comfy Desktop" width="128" />

# Comfy Desktop

**Install, run, and manage [ComfyUI](https://github.com/Comfy-Org/ComfyUI) from one app — no dependency hell.**

[![Release](https://img.shields.io/github/v/release/Comfy-Org/Comfy-Desktop?display_name=tag&style=flat&label=release&color=4f46e5)](https://github.com/Comfy-Org/Comfy-Desktop/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/Comfy-Org/Comfy-Desktop/ci.yml?event=merge_group&style=flat&label=CI)](https://github.com/Comfy-Org/Comfy-Desktop/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/Comfy-Org/Comfy-Desktop?style=flat&color=blue)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Comfy-Org/Comfy-Desktop?style=flat&logo=github&color=f5c518)](https://github.com/Comfy-Org/Comfy-Desktop/stargazers)
[![Discord](https://img.shields.io/badge/Discord-comfy.org-5865F2?style=flat&logo=discord&logoColor=white)](https://www.comfy.org/discord)
![Platforms](https://img.shields.io/badge/platforms-Windows%20·%20macOS-555?style=flat)

[**Download**](#download) · [**Getting Started**](#getting-started) · [**Contributing**](#development) · [**Discord**](https://www.comfy.org/discord)

</div>

---

Comfy Desktop is the official desktop application for **ComfyUI**, the node-based engine for generative AI. It installs ComfyUI into a self-contained, GPU-ready environment, lets you run **multiple independent setups side by side**, and keeps them updated — so you spend your time building workflows instead of fighting Python, CUDA, and pip.

<div align="center">
  <img src="assets/hero.png" alt="Comfy Desktop — run multiple ComfyUI installs side by side from one app" width="820" />
</div>

## Features

- 🧩 **Multiple installs, side by side** — run as many independent ComfyUI setups as you like, each with its own version, models, and custom nodes. Switch between them without conflicts.
- 📦 **Isolated, GPU-ready environments** — each install ships a relocatable Python with PyTorch and GPU wheels prebuilt. No pip/uv failures, no CUDA roulette at install time.
- 🔄 **One-click updates** — update ComfyUI (and custom nodes) to the latest version in place. No terminal, no git, no re-downloading the multi-gigabyte environment.
- 📸 **Snapshots & rollback** — back up an install and restore it if an update or a custom node breaks something.
- 📥 **Bring your existing setup** — migrate a portable ComfyUI or a previous desktop install into a new standalone install, or track a git clone and run it as it is.
- 🖥️ **Cross-platform** — Windows, macOS, and Linux.
- ⬆️ **Built-in auto-updates** — the app keeps itself current.
- 🛠️ **Works without system Git** — bundles a tiny Python + `pygit2` bootstrap so clones work on a clean machine.

## Download

<div align="center">

[![Download Comfy Desktop](https://img.shields.io/badge/⬇%20Download%20Comfy%20Desktop-Windows%20·%20macOS-4f46e5?style=for-the-badge)](https://dl.todesktop.com/241130tqe9q3y)

**[dl.todesktop.com/241130tqe9q3y](https://dl.todesktop.com/241130tqe9q3y)** — one link, auto-detects your platform.

</div>

> **New to ComfyUI?** Just download, install, and open the app — it walks you through creating your first setup. No terminal required.

**Requirements:** Windows, macOS (Apple Silicon), or Linux. A dedicated GPU (NVIDIA / AMD) or Apple Silicon is recommended for good performance, but not required.

<details>
<summary><b>Install instructions per platform</b></summary>

**Windows** — run the NSIS installer (`.exe`) and launch from the Start Menu or desktop shortcut.

**macOS** — open the `.dmg`, drag **Comfy Desktop** to Applications, and launch from there.

**Linux** — `.deb` (Debian/Ubuntu), from the directory you downloaded it to:

```bash
sudo apt install ./*.deb
```

AppImage:

```bash
chmod +x ./*.AppImage
./*.AppImage --no-sandbox
```

Then launch from your application menu.

</details>

## Getting Started

1. **Download and install** Comfy Desktop for your OS (above).
2. **Launch the app.**
3. **Create a new install** — pick a standalone, GPU-ready environment and Comfy Desktop downloads and provisions it for you. (Already have a ComfyUI install? Import it instead.)
4. **Hit launch** — the app starts ComfyUI and opens it, ready to build.

From there you can add more installs, take snapshots before risky changes, and update ComfyUI or its custom nodes per install.

## Development

Contributions are welcome. The app is an [Electron](https://www.electronjs.org/) + [Vue 3](https://vuejs.org/) + [TypeScript](https://www.typescriptlang.org/) project built with [electron-vite](https://electron-vite.org/).

### Prerequisites

- [**Node.js**](https://nodejs.org/) 24 LTS (the version in `.nvmrc`)
- [**pnpm**](https://pnpm.io/) v10 or later (via Corepack)

Development, CI and ToDesktop builds all use the Node version in `.nvmrc`, which is the same major as the Node runtime bundled with Electron.

### Setup

```bash
git clone https://github.com/Comfy-Org/Comfy-Desktop.git
cd Comfy-Desktop
nvm install                # installs the Node version in .nvmrc — https://github.com/nvm-sh/nvm
nvm use
corepack enable            # enables pnpm (bundled with Node)
pnpm run init
```

`pnpm run init` is the one-shot for a fresh clone: it runs `pnpm install` (with the `postinstall` + husky hooks) and `pnpm run bootstrap` to build the bundled bootstrap Python (see below).

### Run in development

```bash
pnpm run dev               # Windows / macOS
./linux-dev.sh             # Linux
```

On Windows/macOS, set up a fresh clone and start the app in one command with `pnpm run init:dev`.

A development copy opens `comfy://` links, taking them over from an installed Comfy Desktop.

- On macOS, `pnpm run dev` runs the app as "Comfy Desktop Dev", a copy of Electron in `.dev-app/` (gitignored) that macOS sends `comfy://` links to. A link clicked while it is closed starts it from source, the same as `pnpm run dev`, and opens the link in it.
- On Windows and Linux, a link clicked while the development copy runs opens in it. A link clicked while it is closed shows a message to start it with `pnpm run dev` first. On Linux, `pnpm run dev` writes a hidden "Comfy Desktop Dev" entry for this clone to `~/.local/share/applications` and makes it the `comfy://` handler.

Start it with `COMFY_DRAFT_APP_LINKS=0` to leave links with the installed app:

- On macOS, this unregisters "Comfy Desktop Dev", and links go back to the installed Comfy Desktop.
- On Windows, this removes the `comfy://` registration if this copy made it. A registration made by the installed Comfy Desktop is left alone.
- On Linux, this deletes this clone's "Comfy Desktop Dev" entry and removes it as the `comfy://` handler in `mimeapps.list`.

On any platform, reinstalling the installed Comfy Desktop or starting it once also takes `comfy://` links back.

<details>
<summary><b>Bootstrap Python</b> (the bundled Git backend)</summary>

The app ships a minimal (~15–20 MB) standalone Python with `pygit2` baked in, under `bootstrap-python/<platform>/`. It provides git operations (clone, fetch, ls-remote) before any standalone ComfyUI environment is provisioned, so the app works on machines without system `git`.

Build it with `pnpm run bootstrap`, or download a prebuilt archive with `pnpm run bootstrap:fetch` (set `GITHUB_TOKEN`). Both write to `bootstrap-python/{win-x64,win-arm64,mac-arm64,linux-x64}/` (gitignored). The directory must exist before `pnpm run dev` or `pnpm run build:*`. `win-arm64` is the native Windows on Arm build (NVIDIA RTX Spark, Snapdragon X); the app picks `win-<process.arch>` in dev and ToDesktop's `targetOverrides` select it for the arm64 installer.

At runtime the main process picks a git backend in priority order ([`src/main/lib/ipc/index.ts`](src/main/lib/ipc/index.ts)): bootstrap pygit2 → standalone-install pygit2 → system `git`. Set `COMFY_FORCE_BOOTSTRAP_GIT=1` (or `pnpm run dev:bootstrap`) to verify the bundled path that ships to users without git.

</details>

### Preview a screen without Electron

```bash
pnpm run preview                 # opens http://127.0.0.1:5199/preview.html, a list of screens
pnpm run preview:shots           # writes one PNG per screen to preview-shots/
pnpm run preview:shots --scenario first-use --platform win32 --size 800x563
```

With the preview running, open the Cloud sign-in confirmation in [English](http://127.0.0.1:5199/authorization-complete) or [Simplified Chinese](http://127.0.0.1:5199/authorization-complete?locale=zh). Reload after edits to see the same static HTML that Desktop serves after authorization. No account is needed.

The preview mounts the real `PanelApp` in a browser against a fake of the preload bridge, so a screen can be opened by URL (`?scenario=home&platform=win32`) and edits hot-reload. `--platform` takes `darwin`, `win32` or `linux` and can be repeated, as can `--scenario`.

The preview uses the shared panel and locales from the exact `@comfyorg/shell-ui` version in `package.json`. Desktop owns the title bar, popup and tooltip entries in `src/renderer` and supplies the host contract from `packages/host-contract`. For shared UI development, install each sibling checkout with its own pnpm, run `pnpm link ../platform/packages/shell-ui` from Desktop, and start the native dev app. Keep the published pin and lockfile in the adoption PR.

`pnpm test` loads every scenario on all three platforms and fails on a screen that does not draw or logs an error.

### Testing principles

Start with the behavior a user or caller depends on. Choose the lowest test level that can prove it.
For example, test IPC payload validation at the handler. Use Electron E2E to prove that a sidebar
click reaches the destination and emits the expected event.

- **Exercise the supported entry point.** Use the visible control, menu item, or keyboard shortcut.
  Choose a role, label, text, or test ID. Check that helpers in `e2e/support/` also drive the UI.
- **Keep setup separate from the action.** You can seed a profile with telemetry enabled or use
  `evaluate` to observe state the UI cannot show. To test consent withdrawal, click the switch
  in Settings. Calling the preload API directly only exercises the bridge and what comes after it.
- **Check the outcome.** Wait for the destination to appear, the setting to survive a restart, or
  the event to arrive at the test collector. A successful internal call alone cannot prove delivery.

When reviewing a UI test, ask yourself this question. **Would this test fail if we removed the control or disconnected its handler?**
In [Desktop #2786](https://github.com/Comfy-Org/Comfy-Desktop/pull/2786), the old test called
`window.__comfyTitleBar.clickFeedback()` directly. It kept passing after Desktop removed Send Feedback.
The replacement clicks Assets in the sidebar and checks the navigation events.

These rules follow the frontend's [testing principles](https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/docs/guidance/testing-principles.md)
and [Playwright guidance](https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/docs/guidance/playwright.md#when-to-use-pageevaluate).

### Check packaged telemetry in staging

Run this opt-in smoke test on Linux with a trusted Desktop build. It sends real
events from disposable, opted-in profiles. It needs a staging PostHog project
in the US region with “staging” in its name. Provide `POSTHOG_STAGING_PROJECT_ID`
and `POSTHOG_PERSONAL_API_KEY` through your secret manager. The runner needs
permission to read that project and query events. It passes the project's
ingestion token to Desktop and removes the personal key from the app environment.
Before launching, the runner checks the SHA-256 fingerprint of the staging
project ID and ingestion token. When that token rotates, verify the project
independently and update `stagingProjectFingerprint` in
[`isolatedElectron.ts`](e2e/support/isolatedElectron.ts) using the UTF-8 string
`<project ID>:<ingestion token>` without a trailing newline. Never commit the token.
The smoke profile uses staging service URLs and blocks external Chromium
hostnames, including Datadog RUM. The main process sends events to staging
PostHog through the Node SDK.

```bash
pnpm run build:unpack
export DESKTOP_EXECUTABLE="$PWD/dist/linux-unpacked/comfyui-desktop-2"
export COMFYUI_SMOKE_DIR=/absolute/path/to/disposable/ComfyUI
xvfb-run -a pnpm run test:telemetry:live
```

Adjust the executable path for your architecture. Use a separate ComfyUI Git
checkout with its dependencies and frontend installed in `.venv`. The test
launches it on CPU and runs EmptyImage → PreviewImage without model weights.
It can write to that checkout. To run only setup and navigation, pass
`--grep-invert "local CPU"` to the test command.

The suite checks first use and installer cancellation, sidebar and Settings
navigation, and local startup through a completed prompt and shutdown. Each
test looks up its own anonymous ID in staging, waits for two matching reads,
and prints the event names and UUIDs. Allow several minutes for ingestion.
When adding a critical event, exercise its control and add the exact wire name,
expected count and distinguishing properties in [the live tests](e2e/telemetry.live.ts).

The [nightly workflow](.github/workflows/telemetry-nightly.yml) packages `main`
at 09:47 UTC and retries each failed journey once. A failed scheduled run alerts
`#epd-desktop`. A manual run on `main` uses the same tests without posting to Slack.
Pull requests that change the telemetry harness or workflows check packaging,
CPU startup, test discovery and rejection of missing credentials without querying
PostHog.

The [release workflow](.github/workflows/build-release.yml) runs the same tests
on the verified ToDesktop Linux x64 AppImage for `vX.Y.Z-rc.N` tags. For prepared RCs,
telemetry failures are advisory. Legacy RCs still require these tests to pass.

Before enabling these checks, set the Actions variable `POSTHOG_STAGING_PROJECT_ID`
and secret `POSTHOG_PERSONAL_API_KEY` using a dedicated account restricted to
the staging project. The existing `SLACK_BOT_TOKEN` is used only in the alert job.
Missing staging configuration fails the live test.

### Run tests

```bash
pnpm run test:browser:install   # once per Playwright version: downloads headless Chromium
pnpm test
```

Main, preload, and shared code is tested in Node. Renderer tests run in headless Chromium through [Vitest browser mode](https://vitest.dev/guide/browser/). To watch them in a visible browser, run `pnpm exec vitest --project browser --browser.headless=false`.

To record a video of an e2e test for a reviewer, set `E2E_VIDEO` to any value other than empty or `0`:

```bash
E2E_VIDEO=1 pnpm exec playwright test e2e/home.test.ts --project=macos -g "Auto start"
```

The videos land in `test-results/videos/` at 1280x800. Playwright writes one `.webm` per view; the page view is the largest file. While recording, each `click`, `clickNth`, `clickByText` and `fill` in `e2e/support/cdpPages.ts` pauses about 1 s before and after, so each change shows on screen. Dropdown helpers (`clickUntilVisible`, `selectOption`) and clicks made in the page's own script are not slowed down.

### Test the installed app

The [packaged app workflow](.github/workflows/packaged-app.yml) builds the macOS DMG, the Windows
installer and the Linux .deb, installs each one, runs the tests tagged `@packaged` against the
installed app, then uninstalls it. It runs nightly, and on pull requests that change packaging files.
The test that installs ComfyUI runs on macOS and Windows only, because there is no CPU build of
ComfyUI for Linux.

To run the same tests yourself, use a disposable VM with this repository's dependencies installed.
The script replaces any copy of Comfy Desktop already on the machine, so it only runs when `CI` is set.
This example is for an Apple silicon Mac:

```bash
pnpm run bootstrap:fetch --platform mac-arm64
pnpm exec electron-vite build
pnpm exec electron-builder --mac dmg --arm64 --publish never
CI=1 node scripts/packaged-app.mjs install
DESKTOP_EXECUTABLE="/Applications/Comfy Desktop.app/Contents/MacOS/Comfy Desktop" pnpm run test:e2e:packaged
CI=1 node scripts/packaged-app.mjs uninstall
```

An installed app ignores seeded installations and flags, so a `@packaged` test has to reach its
starting point through the UI.

The [release installer checks](.github/workflows/release-installers.yml) use the signed ToDesktop
artifacts from the release run. They verify the macOS arm64 app's signature and notarization and the
signatures on the Windows x64 installer, app and uninstaller before running each one.
Both jobs run the same `@packaged` tests,
check the paths in `app.asar` against the release tag, and uninstall Desktop. These checks are
advisory for RC and stable publication. They run on each release build. The separate nightly
builds unsigned packages from `main` to catch regressions between releases.

If an RC check fails, review the run linked in the Stable PR comment before merging. If GitHub
rejects the comment, the **ToDesktop Build & Release** run summary has the details. Check the
latest run for that candidate after a retry. The version title and release notes stay unchanged.

For an earlier release, run **Release installers** with its build run ID while the
`todesktop-release-assets` artifact is available. Leaving the ID blank or testing a change to the
workflow on a PR selects the latest tagged build with unexpired installer metadata, even if
a later release check failed. In addition to tracked files, the archive check allows `out/`,
`node_modules/`, `resources/fonts/` and the generated `lib/fta-sidecar.pyz`. Other paths
fail the release check. On PRs they generate a warning
because the installer predates the change. CI reports counts only. To see the paths locally,
fetch the release tag and run `node scripts/release-app/check.mjs` with `RELEASE_TAG` and
`DESKTOP_EXECUTABLE` set to the tag and installed executable.

## Releasing

Production builds run through [ToDesktop](https://www.todesktop.com/) in CI.

**Prepare a new release**

[Desktop 1.4.0 flow](docs/desktop-direct.png)

1. From `main`, run [Prepare Desktop release](../../actions/workflows/prepare-release.yml) and choose `patch`, `minor` or `major`. The workflow bumps the higher of main and GitHub Latest and skips occupied branches, tags and Shell UI reservations. From `1.3.3`, a patch tries `1.3.4`, then `1.3.5` and so on. A minor starts at `1.4.0` and a major at `2.0.0`. The examples below use a minor bump.
2. Compatibility checks and package verification run automatically. Desktop creates `release/1.4.0` with the exact Shell UI version, lockfile integrity and original run ID in `.github/desktop-releases/1.4.0.json`. The preparation run waits up to 30 minutes for the bot to open the first RC PR and links it in the summary. The bot merges it separately after CI. Monitoring failures and timeouts leave the dispatch valid. Check the linked runs before retrying. Cancelling preparation blocks subsequent verification but cannot undo publication. No reviewer app or engineering approval PR is required.
3. After GitHub publishes the packaged RC, the bot opens a Stable version PR against `release/1.4.0`. QA tests the linked `1.4.0-rc.1` and can share feedback in Slack or review the PR on GitHub. Formal QA approval is optional.
4. Check the release notes and wait for green CI. Check the older-branch exception below before merging. Anyone GitHub allows to squash-merge the generated Stable PR can start promotion. GitHub branch rules determine which reviews are required. On an unprotected release branch, promotion can proceed without a review.

**[Shell UI on main](docs/shell-sync.png)**

After requesting the first RC or a hotfix RC, Desktop queues [Update shell-ui dependency](../../actions/workflows/update-shell-ui.yml) with the exact release pin. The bot opens a separate PR against `main` and requests auto-merge after checks. Release preparation does not wait for this PR. The updater skips equal or older versions and leaves open dependency and preparation PRs alone.

At 08:23 UTC daily, the updater retries with the highest stable Shell UI pin across `release/X.Y.Z` branches. This also covers older branches whose hotfix workflow only requests an RC. To run the same check now, dispatch the updater from `main` with the version blank. Enter an exact published version to override the lookup.

**Older release branches** may still call `verify_admin` in their own `.github/scripts/stable.py`. On those branches a repository admin must squash-merge the Stable PR, including after a Shell UI hotfix. If someone else already merged it, rerunning cannot change the recorded merger. Inspect the branch and tags, prepare a fresh tagged RC and have an admin merge its new Stable PR. Do not create the tag by hand.

Before tagging, the workflow verifies the merged bot PR, tagged RC parent, version-only change, tested commit and release branch tip. Stable builds and runs the smoke and real-ComfyUI tests. The workflow checks the merge again before publishing GitHub Latest. No QA list or separate promotion dispatch is needed.

ToDesktop distribution stays separate. Leave `DESKTOP_AUTO_PUBLISH` unset for manual distribution. Set it to `true` only with [ToDesktop CLI release authorization](https://www.todesktop.com/electron/docs/libraries/cli). The workflow verifies the exact build ID, merged Stable PR and GitHub Latest before distribution.

**Recovery**

Keep the `desktop_run` input on Version Bump PR until all pending release callbacks finish. If a rollback removes that input after the release branch is pinned and GitHub rejects the dispatch, restore the input and rerun the failed pin job. It checks the existing pin before dispatching again. Confirm that no version bump was accepted first.

Check the preparation run, current release branch, tags, package and open PRs before retrying. To recover the same release, rerun the original failed job with unchanged inputs. A fresh preparation skips occupied release branches and selects the next available version. Keep the callback verifier that reads the version from the job name until all pending bump requests finish. The callback can reuse an identical branch tip and will never replace a different one. Later merges on main stay out of the release. If the selected commit is no longer on main, investigate before retrying. On prepared RCs, failures in Windows Real ComfyUI (editor or lifecycle), Linux AppImage smoke, staging telemetry or the macOS and Windows installer checks leave the workflow red but allow RC publication and the automatic Stable PR. This includes failures during test setup. Linux telemetry only runs after the smoke test passes. Review the linked results in the Stable PR comments before merging. A failed build, cancellation or an explicitly skipped Windows suite prevents the automatic proposal. Stable publication still requires the Windows Real ComfyUI and Linux AppImage checks to pass. Only the first attempt of a fresh dispatch can propose Stable. For prepared RC tags, leave `pr_number` blank to find the unique PR merged into the release branch at the tagged commit. If lookup fails or finds multiple matches, supply the original PR number. The workflow validates the override against the same branch and commit. If the Stable branch was pushed but opening its PR failed, a fresh build dispatch on the same RC tag can recover it after all gates pass. It reuses only the exact version change and stops on closed or unexpected PRs. Investigate any failed gate or emergency skip before manual recovery.

**Shell UI hotfix during RC testing**

The bot merges its verified shell-ui patch PR into the active release branch after CI. For example, updating shell-ui from `0.2.0` to `0.2.1` on `release/1.4.0` at `1.4.0-rc.1` requests a `1.4.0-rc.2` version PR. The bot merges that version PR only if the generated public notes and commit remain unchanged. Close the superseded Stable PR. QA tests the new RC. Follow step 4 and the older-branch exception for the new Stable PR.

If a pin branch already exists, check its PR. If the PR was closed without merging, confirm no one needs the branch before deleting it and retrying. The bot never overwrites an existing branch.

For a legacy queued main pin, review any intervening commits. Add `reviewed_base` with the full reviewed main SHA to the release JSON in the pin PR, get the updated PR approved and queue it manually. The queue checks the actual parent of the pin.

Automated RCs publish the verified notes saved in the squash commit. Older release branches without snapshot support require a manual RC merge and a check of the PR notes through publication.

The bot waits up to 40 minutes for checks and reviews. Rerun the failed merge job if only the wait expired. If the branch advanced or the version PR already exists, inspect the current pin, tags and open PRs before using Manual version bumps. Leave both SHA inputs empty for manual bumps.

Replaying a merged RC version PR skips dispatch if the RC tag already exists. Check the original build first. If dispatch failed after tagging, run `build-release.yml` on the exact RC tag. Older tags that predate automatic lookup still require the version PR number.

**Legacy branch-first releases**

1. Run [Cut Desktop release branch](../../actions/workflows/cut-release-branch.yml) from `main`. Enter the target version, for example `1.3.0`. The workflow creates `release/1.3.0` at the commit selected when the run started. It cannot overwrite an existing branch.
2. Follow [Desktop release branch shell-ui](../../actions/workflows/desktop-shell-cut.yml). Review and merge the renderer approval PR, then merge the generated shell-ui dependency PR on the Desktop release branch.

**Manual version bumps**

Use manual Stable bumps only for legacy releases. Directly prepared releases require the generated Stable PR.

Version Bump reads `package.json` on the target branch. Cutting a branch copies the version from `main`. Releasing from that branch leaves `main` unchanged.

If one bump cannot reach the target, first merge a version-only PR into the release branch to bring `package.json` up to the previous stable version. Leave the `Release` label off that PR so it does not trigger tagging. For example, if `release/1.4.0` starts at `1.2.5` and you already shipped `1.3.0`, set the branch to `1.3.0` first. A minor bump then produces `1.4.0-rc.1` for testing or `1.4.0` for stable. Promoting an RC to stable removes its suffix without another bump.

1. Run [Version Bump PR](../../actions/workflows/version-bump.yml). Set `target_branch` to the release branch. Choose the bump that produces the target version and select `rc` for testing or `stable` for GitHub Latest.
2. Before merging the bot's `Release` PR, check that the base branch is correct, the version matches the branch suffix apart from any RC suffix, and the tag is unused. The merge tags the commit and starts the ToDesktop build. The bot posts download links on the PR.

<details>
<summary><b>Pipeline &amp; config</b></summary>

The flow runs through `version-bump.yml`, `release-from-pr-label.yml` and `build-release.yml` in [`.github/workflows/`](.github/workflows/).

For a stable minor release, replace `release/1.3.0` with your prepared branch and choose the bump that produces its version.

```bash
gh workflow run version-bump.yml -f target_branch=release/1.3.0 -f channel=stable -f bump=minor
```

**GitHub Actions config:**

- Variable `APP_ID` + secret `CLOUD_CODE_BOT_PRIVATE_KEY` — the `cloud-code-bot` GitHub App that opens the version-bump PR, so any maintainer can release without a personal token.
- Secrets `TODESKTOP_ACCESS_TOKEN`, `TODESKTOP_EMAIL` (ToDesktop CLI) and `DATADOG_API_KEY` (RUM sourcemaps).

</details>

## Cloud PR previews

Build a staging copy of Desktop with the preview's HTTPS origin and the non-production Platform API that serves its test workspace:

```sh
COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN=https://fe-pr-1234.testenvs.comfy.org \
COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN=https://stagingplatformapi.comfy.org \
pnpm exec electron-vite build --mode staging-preview
pnpm exec electron .
```

The Platform API must accept the preview's OAuth issuer and serve that workspace through `/builder` and `/deploy`. The staging gateway pairs with the staging Platform website for drafts and Builds links. If the pinned preview serves both API routes and the Platform website, set `COMFY_PLATFORM_WEB_BASE_URL` to that same preview origin at build time. Desktop rejects missing API configuration or a mismatched website.

To use a persistent staging workspace, set `COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN=https://stagingcloud.comfy.org` instead. Keep the staging Platform API above. The preview uses its own profile. Link the local Shell UI checkout before building to try unpublished panel changes. Cloud PR previews leave local build sharing off.

### Check a staging-only feature

The preview settings select the backend. Keep the feature off by default, including when its flag is missing. Use the same flag for the UI, shortcuts, direct links and API calls.

Use the same Desktop and Shell UI commits for both builds. If you link an unpublished Shell UI package, link it in both checkouts.

1. **Staging build.** Run the preview commands above with `COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN=https://stagingcloud.comfy.org`. Check the sign-in address before you enter credentials. Use a staging account. Verify that the feature works after a restart.
2. **Standard build.** Quit Desktop. In a second checkout without staging settings, run `pnpm run build && pnpm exec electron .`. Verify that the original workflow still works after a restart. Check that buttons, menus, shortcuts and direct links cannot open the new feature. Confirm that the app sends no requests for it.

   Before testing a direct link, sign in to the standard build with an account that has the required permissions. Use a valid link for that account and workspace. After any restart, confirm the session and other prerequisites still hold. Count a rejection as a pass only if the feature flag blocked access. A sign-in prompt, missing permission or invalid link leaves the check incomplete.

   On macOS and Linux, the unpackaged build may not receive `comfy://` links from the OS. For this check, quit the standard build, restart it with `pnpm exec electron --inspect=127.0.0.1:9229 .` and attach a Node debugger to port 9229. In the main process, set a breakpoint just after `findDraftLink(argv)` in the `second-instance` handler. Leave the app running. From another terminal in the same checkout, run `pnpm exec electron . "$FEATURE_URL"` with `FEATURE_URL` set to the feature’s full `comfy://` link. Confirm that `draftLink` matches the link, then resume and check that the feature stays closed. If the link never arrives, the check is incomplete.

Record both commits and results in the PR. If either check fails, do not merge. Before release, repeat the standard build checks on the packaged release candidate without local links.

### Test local build sharing

To test local build sharing, set `PRIVATE_BLOB_BUCKET` to the bucket name from the staging Comfy Builder deployment. Build Desktop with the staging Cloud sign-in and staging Platform API.

```sh
COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN=https://stagingcloud.comfy.org \
COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN=https://stagingplatformapi.comfy.org \
COMFY_DESKTOP_STAGING_SHARE_BUCKET="${PRIVATE_BLOB_BUCKET:?Set the staging Builder bucket}" \
pnpm exec electron-vite build --mode staging-preview
pnpm exec electron .
```

Omitting `COMFY_DESKTOP_STAGING_SHARE_BUCKET` leaves sharing off. Panels that only request a draft still stop there. In a panel with publishing support, choose Windows to publish an installable release. Choosing Cloud also creates a deployment on the selected GPU after the requested targets build successfully. Check Builds before retrying an interrupted job.

## Data &amp; Troubleshooting

<details>
<summary><b>Data locations</b></summary>

On Windows/macOS, app data lives under the standard Electron `userData` path. Dev and production use **separate** directories because Electron derives the name from `package.json` `name` (`comfyui-desktop-2`) in dev vs `productName` (`Comfy Desktop`) in packaged builds:

|                | Windows                       | macOS                                             | Linux                         |
| -------------- | ----------------------------- | ------------------------------------------------- | ----------------------------- |
| **Dev**        | `%APPDATA%\comfyui-desktop-2` | `~/Library/Application Support/comfyui-desktop-2` | `~/.config/comfyui-desktop-2` |
| **Production** | `%APPDATA%\Comfy Desktop`     | `~/Library/Application Support/Comfy Desktop`     | `~/.config/Comfy Desktop`     |

On Linux the app follows the [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir-spec/latest/) for config, data, cache, and state. The default install directory is `~/ComfyUI-Installs`.

</details>

<details>
<summary><b>Reset / clean install</b></summary>

To reset only hosted Home, quit Desktop and launch it once with `--reset-hosted-workspace-cache`. Desktop removes the hosted service worker, Cache Storage, and HTTP cache before opening a window. The next online visit can install a fresh worker.

If a manual update leaves the app broken (no styling, dead dropdowns — usually a stale Chromium profile), the [`scripts/reset-*`](scripts/) helpers clear the regular Desktop profile. They **prompt before deleting** and **do not touch** your `~/ComfyUI-Installs`.

For a staging preview, quit Desktop and rename just the affected host folder to keep a backup. Find it under `<Electron userData>-cloud-previews/<preview-host>`, using the Dev or Production path above for `<Electron userData>` as appropriate. Launch again to create a clean profile. On Linux this sibling of Electron's config directory also holds the preview's data, cache, and state instead of the regular XDG paths. It can contain local installations, so keep the backup if you need those files. The reset scripts target the regular Desktop data directories.

Quit the app first, then:

```powershell
# Windows (PowerShell)
iwr -useb https://raw.githubusercontent.com/Comfy-Org/Comfy-Desktop/main/scripts/reset-windows.ps1 -OutFile reset-windows.ps1
powershell -ExecutionPolicy Bypass -File .\reset-windows.ps1
```

```sh
# macOS
curl -fsSLO https://raw.githubusercontent.com/Comfy-Org/Comfy-Desktop/main/scripts/reset-mac.sh && bash reset-mac.sh
# Linux
curl -fsSLO https://raw.githubusercontent.com/Comfy-Org/Comfy-Desktop/main/scripts/reset-linux.sh && bash reset-linux.sh
```

Pass `--yes` (or `-Yes` on Windows) to skip the prompt. After cleanup, reinstall from the latest release. You may need to re-add installations via **"Add existing installation"** since `installations.json` is wiped too.

</details>

## Contributing

Issues and pull requests are welcome. Before opening a PR, please run `pnpm run typecheck`, `pnpm run lint`, and `pnpm test` locally — see [Development](#development).

## Community

- 💬 **Discord** — [comfy.org/discord](https://www.comfy.org/discord)
- 🌐 **Website** — [comfy.org](https://www.comfy.org)
- 🐛 **Issues** — [GitHub Issues](https://github.com/Comfy-Org/Comfy-Desktop/issues)
- 🧠 **ComfyUI** — [github.com/Comfy-Org/ComfyUI](https://github.com/Comfy-Org/ComfyUI)
- 📦 **Standalone Environments** — [ComfyUI-Standalone-Environments](https://github.com/Comfy-Org/ComfyUI-Standalone-Environments)

## License

Comfy Desktop is dual-licensed:

- **[GNU Affero General Public License v3.0 or later](LICENSE)** - free for use under the AGPL's terms (including the network-use source-disclosure obligation).
- **Commercial license** - for use in proprietary products or hosted services without AGPL obligations. Contact **[licensing@comfy.org](mailto:licensing@comfy.org)**.

Exception: the [`@comfyorg/comfyui-desktop-bridge-types`](packages/comfyui-desktop-bridge-types) package (the TypeScript interface for the hosted frontend bridge) remains licensed under the [MIT License](packages/comfyui-desktop-bridge-types/LICENSE). This exception applies only to that package and does not determine the licensing obligations of other repository components or combined distributions.

© Comfy Org.
