# Real-site tests for the Apps page

The files `real-*.test.ts` drive the real app pages at `comfy.org/apps/<id>/` inside a Desktop built
from this repository. Nothing is faked: the apps list and the pages come from the website, runs go
to the real Comfy Cloud on a real account, and the local tests run on a real ComfyUI build.

They complement `apps.test.ts`, `apps-local.test.ts` and `apps-offline.test.ts`, which test the
Desktop shell against a fake apps site and a fake cloud.

## What you need to know first

- **Paid runs are off by default.** Each app file holds its paid runs behind `<APP>_PAID=1`
  (`EP`, `RB`, `HDR`, `CS`, `PS`, `EV`, `PA`). `<APP>_RUNS=a,b` runs only the named paid tests.
  `real-vg-runs.test.ts` and the `real-p2i-*` files always spend credits; `VG_RUNS=a,b` narrows the
  former. Measured charges are in the table below.
- **Free checks still use the real page.** `holdRuns(true)` records the page's own
  `POST /api/prompt` and fails it before it reaches Comfy Cloud, so a test can assert on the exact
  graph a click would have sent (prompt text, seed, picture inputs, durations) without paying.
- **They are not for normal CI.** They need a signed-in account and some cost money. They carry the
  tag `@real-apps` and run only in the Playwright projects `real-apps*` (see Tiers and CI below). The `windows`, `macos` and
  `linux` projects do not pick them up.
- **They find controls by element id or by visible text.** The pages have few `data-testid`
  attributes and their source is not in this repository, so a change to a page can break these
  tests. They may belong next to the page source instead of here.
- **They were written and run on Windows only.**
- **Test windows are muted.** Results and test clips have sound; set `REAL_APPS_SOUND=1` to hear
  them.

## Setup

1. Build once: `pnpm exec electron-vite build`
2. Pick a profile folder for the tests. It keeps the Comfy Cloud session between runs and is
   separate from your normal Desktop data. The default is `~/.comfy-desktop-real-apps-e2e`.
   Override it with `REAL_APPS_PROFILE_DIR`.
3. Sign in once:

   ```sh
   REAL_APPS_SIGN_IN=1 pnpm exec playwright test --project=real-apps e2e/real-apps-sign-in.test.ts
   ```

   The test asks Desktop to sign in, takes the consent URL that Desktop would open, opens it in
   your own browser and waits (up to 15 minutes) for you to approve. No password or token passes
   through the test. Without `REAL_APPS_SIGN_IN=1` this file skips itself.

4. For the local tests, register a ComfyUI build in the test profile:

   ```sh
   REAL_LOCAL_INSTALL=/path/to/install pnpm exec playwright test --project=real-apps e2e/real-local-setup.test.ts
   ```

   `real-local-update.test.ts` then updates that build from its build page
   (`REAL_LOCAL_UPDATE_GO=1`; without it the test only looks).

## Running

```sh
pnpm exec playwright test --project=real-apps e2e/real-apps-tour.test.ts      # every app, free
EP_PAID=1 pnpm exec playwright test --project=real-apps e2e/real-ep.test.ts  # one app with its paid runs
LOCAL_RUNS=hdr,rb pnpm exec playwright test --project=real-apps e2e/real-local.test.ts
```

Run one file at a time. Two Desktops cannot share the profile folder.

| File                                                    | What it checks                                                                                                                                                                                                          | Spends credits               |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `real-apps-tour.test.ts`                                | Every app on the Apps page opens; its controls and page text are listed                                                                                                                                                 | no                           |
| `real-vg-free.test.ts`                                  | Video Generator: hidden price, empty and blank prompts, seeds above 2^31, Turbo after a model switch, examples with a first frame, a first frame hidden behind references, input checks, the estimate of every model    | no                           |
| `real-vg-runs.test.ts`                                  | Video Generator: text, first frame, image and video references, cancel, a 20 s network cut, Desktop closed mid-run, LTX 2.5 with Enhance                                                                                | about 45 cents               |
| `real-ep.test.ts`                                       | Extend Picture: tiny and thin pictures, same shape, result size, prompt kept for a new picture, hidden price; paid: Qwen, MiniMax H3 with 2 pictures, Ideogram, a see-through PNG                                       | about 40 cents               |
| `real-rb.test.ts`                                       | Remove Background: hidden price, examples, Bria span on a long clip, a text file; paid: BiRefNet and RMBG pictures, 1 x 1 picture, BiRefNet and Bria video                                                              | about 15 cents               |
| `real-hdr.test.ts`                                      | SDR to HDR: hidden price, ProRes carried to the next clip; paid: picture, video, odd-sized video, ProRes                                                                                                                | about 3 cents                |
| `real-swap.test.ts`                                     | Character Swap and Product Swap: no price, empty prompt, extra pictures, Seedance length rounding, default span; paid: Wan, Pika, Seedance; H3 + Pika from an example, a silent clip, Seedance Flash                    | about 2.1 dollars            |
| `real-ev-pa.test.ts`                                    | Extend Video and Product Ads: hidden price, Turbo and Advanced, 4K length, shape and price, hidden own prompt, photo size; paid: Pika, H3 Turbo, Seedance extensions; H3 and Seedance ads                               | about 2.5 dollars            |
| `real-local.test.ts`                                    | On "This computer": the Run on menu, Prompt to Image with a LoRA and Open in ComfyUI, the same seed with and without a LoRA, what each video app asks to download, a Video Generator run, SDR to HDR, Remove Background | no credits; downloads models |
| `real-local-setup.test.ts`, `real-local-update.test.ts` | Register a local build in the test profile, update it from its build page                                                                                                                                               | no                           |
| `real-p2i-*.test.ts`                                    | Prompt to Image, see below                                                                                                                                                                                              | see below                    |

`real-local.test.ts` runs only what `LOCAL_RUNS` names (`menu`, `p2i`, `lora`, `survey`, `video`,
`hdr`, `rb`); with it unset it runs `p2i`, `hdr` and `rb`.

### Prompt to Image

| File                        | What it checks                                                                                                                                                                              | Spends credits                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `real-p2i-smoke.test.ts`    | The page opens in Desktop; one cheap run produces a picture                                                                                                                                 | 1 run                                                            |
| `real-p2i-free.test.ts`     | Board undo, keyboard focus, Esc in the variation panel, brush size after reload, a damaged saved draft                                                                                      | no                                                               |
| `real-p2i-inputs.test.ts`   | Out-of-range seeds, steps, CFG and sizes; empty prompt; markup in a prompt; Chinese, emoji and right-to-left text; a 30,000-character prompt; seed 0 and the largest seed; odd custom sizes | about 15 cheap runs (the first test is free)                     |
| `real-p2i-queue.test.ts`    | Double submit, settings frozen at submit, cost of one run, cancel, network loss mid-run, leaving the page mid-run                                                                           | about 8 runs                                                     |
| `real-p2i-edit.test.ts`     | Importing good and bad files, whole-image edit, masked edit, changing the output shape, MiniMax edit                                                                                        | 5 edits (the import test is free)                                |
| `real-p2i-projects.test.ts` | Project names, a run that finishes in another project, deleting a project mid-run, Export PNG and Ctrl+S, state after a restart                                                             | 2 runs                                                           |
| `real-p2i-tools.test.ts`    | Expand, Compress, Undo, Regenerate, Reuse settings, arrow keys, Board remove and undo, Board variations                                                                                     | 3 prompt rewrites, about 5 runs                                  |
| `real-p2i-hunches.test.ts`  | Weak spots found by reading the page code                                                                                                                                                   | about 6 runs, 2 prompt rewrites (the first three tests are free) |
| `real-p2i-models.test.ts`   | Every text-to-image model renders three capability prompts                                                                                                                                  | 27 runs, the most expensive file                                 |

`real-p2i-hunches.test.ts` has one test that needs a 4096 x 4096 picture already in the project.
Run `real-p2i-models.test.ts` with `P2I_MODELS=minimax` first, or that test skips. Options for
`real-p2i-models.test.ts`: `P2I_MODELS=moss,qwen`, `P2I_PROMPTS=text,hands`, `P2I_RATIO=16:9`,
`P2I_SPEND_CAP_CENTS=250`.

## Tiers, the spend cap and known bugs

| Project                                    | What runs                                                                                                                | Spends credits                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `real-apps-free` + `real-apps-free-titled` | the tour, every app file whose paid runs are opt-in, `real-p2i-free`, and the `free:` tests of the Prompt to Image files | never: every `POST /api/prompt` is held and failed |
| `real-apps-paid`                           | the files with paid runs; the `<APP>_PAID=1` switches and `<APP>_RUNS` still pick the runs in the per-app files          | yes, up to `REAL_APPS_SPEND_CAP_CENTS`             |
| `real-apps-session`                        | puts a CI sign-in into the test profile and reads the rotated one back (see CI below)                                    | no                                                 |
| `real-apps-report`                         | writes `real-evidence/summary.md` and fails when a bug is found that `e2e/support/realKnownBugs.ts` does not list        | no                                                 |
| `real-apps`                                | everything tagged `@real-apps`, as before                                                                                | yes, without a cap unless `REAL_APPS_TIER` is set  |

```sh
pnpm run test:e2e:real-apps:free
REAL_APPS_SPEND_CAP_CENTS=30 RB_PAID=1 RB_RUNS=birefnet pnpm exec playwright test --project=real-apps-paid e2e/real-rb.test.ts
pnpm run test:e2e:real-apps:report
```

- **Free tier.** The run hold of `support/realApp.ts` is locked on, so a test cannot send a run even
  by mistake, and the `<APP>_PAID` switches are ignored.
- **Paid tier.** Without `REAL_APPS_SPEND_CAP_CENTS` every paid test skips. Before each run, and when
  a file opens, the spend so far is checked against the cap: the larger of the runs recorded in
  `real-evidence/spend-ledger.json` (`REAL_APPS_SPEND_LEDGER`) and the drop in the credit balance
  since the first check. A run starts only if 2.5 times the estimate the page shows still fits
  (Bria was charged 2.07 times its estimate on 2026-12-04); with no estimate shown it reserves 50
  cents, and a Prompt to Image run reserves 10. Delete the ledger to start a new budget.
- **Known bugs.** A test that reproduces a bug listed in `support/realKnownBugs.ts` is marked with
  `expectKnownBug` (Playwright `test.fail`) and asserts that the bug is gone, so it passes while
  the bug is there and fails once it is fixed. Remove the entry then. `odd` findings never fail a
  test; the report lists them.
- `REAL_APPS_REQUIRE_SIGN_IN=1` makes every file fail at once when the profile is signed out,
  instead of producing checks that pass because nothing was sent.

## CI

`.github/workflows/real-apps.yml` runs the free tier every night on `windows-latest` and either
tier by hand (`workflow_dispatch`, input `tier`). A paid dispatch names its runs as `APP:run` pairs
(`RB:birefnet HDR:picture P2I:smoke`) and a cap from 1 to 300 cents, and waits for approval in the
environment `real-apps-paid`. Free and paid never run at the same time.
`.github/workflows/real-apps-checks.yml` runs the unit tests of this tooling, the E2E typecheck and
`playwright --list` of each tier on pull requests that touch these files.

Signed-in state, without any secret in the repository:

- Desktop keeps the Comfy Cloud session encrypted with the operating system (DPAPI on Windows), so
  a profile cannot be copied to a runner. Instead the environment `real-apps` holds
  `REAL_APPS_CLOUD_REFRESH_TOKEN`, the refresh token of a **dedicated CI account** with a small
  balance and a spending limit set on Comfy Cloud. Restrict the environment to the default branch.
- Each run seeds a fresh profile with it (`real-apps-session`, through Desktop's own `safeStorage`),
  and Desktop rotates it on first use. At the end the rotated token is read back, after Desktop has
  used it, and written over the secret with `gh secret set --env real-apps`, authenticated by
  `REAL_APPS_SECRET_WRITER`: a fine-grained token for this repository only, allowed to write
  environment secrets. If Desktop could not use the sign-in, nothing is written.
- The workflow deletes the profile and the token file at the end and uploads only text evidence
  (findings, network problems, the summary, the spend ledger), never screenshots or traces, because
  artifacts of a public repository are public.
- If a run dies between the rotation and the write-back, the secret is stale and the next run fails
  at sign-in. Re-seed it: sign in a local profile with `REAL_APPS_SIGN_IN=1`, run
  `REAL_APPS_ROTATED_TOKEN_FILE=token.txt pnpm exec playwright test --project=real-apps-session -g "save the rotated"`,
  then `gh secret set REAL_APPS_CLOUD_REFRESH_TOKEN --env real-apps < token.txt` and delete the
  file.
- Simpler, if a self-hosted Windows runner is available: sign its profile in once by hand, point
  `REAL_APPS_PROFILE_DIR` at it and drop the seed and write-back steps. Never let pull requests
  run on that runner.

| File                        | What it checks                                                                                                                                                                              | Spends credits                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `real-p2i-smoke.test.ts`    | The page opens in Desktop; one cheap run produces a picture                                                                                                                                 | 1 run                                                            |
| `real-p2i-free.test.ts`     | Board undo, keyboard focus, Esc in the variation panel, brush size after reload, a damaged saved draft                                                                                      | no                                                               |
| `real-p2i-inputs.test.ts`   | Out-of-range seeds, steps, CFG and sizes; empty prompt; markup in a prompt; Chinese, emoji and right-to-left text; a 30,000-character prompt; seed 0 and the largest seed; odd custom sizes | about 15 cheap runs (the first test is free)                     |
| `real-p2i-queue.test.ts`    | Double submit, settings frozen at submit, cost of one run, cancel, network loss mid-run, leaving the page mid-run                                                                           | about 8 runs                                                     |
| `real-p2i-edit.test.ts`     | Importing good and bad files, whole-image edit, masked edit, changing the output shape, MiniMax edit                                                                                        | 5 edits (the import test is free)                                |
| `real-p2i-projects.test.ts` | Project names, a run that finishes in another project, deleting a project mid-run, Export PNG and Ctrl+S, state after a restart                                                             | 2 runs                                                           |
| `real-p2i-tools.test.ts`    | Expand, Compress, Undo, Regenerate, Reuse settings, arrow keys, Board remove and undo, Board variations                                                                                     | 3 prompt rewrites, about 5 runs                                  |
| `real-p2i-hunches.test.ts`  | Weak spots found by reading the page code                                                                                                                                                   | about 6 runs, 2 prompt rewrites (the first three tests are free) |
| `real-p2i-models.test.ts`   | Every text-to-image model renders three capability prompts                                                                                                                                  | 27 runs, the most expensive file                                 |

`real-p2i-hunches.test.ts` has one test that needs a 4096 x 4096 picture already in the project.
Run `real-p2i-models.test.ts` with `P2I_MODELS=minimax` first, or that test skips.

Options for `real-p2i-models.test.ts`:

- `P2I_MODELS=moss,qwen` runs only those models (ids are the values of the Model select).
- `P2I_PROMPTS=text,hands` runs only those prompts (`text`, `count`, `hands`, `wide`).
- `P2I_RATIO=16:9` uses another Output size value.
- `P2I_SPEND_CAP_CENTS=250` stops the matrix once that much has been spent.

## What a run leaves behind

Each file writes to `real-evidence/<name>/` (ignored by git, and outside `test-results/`, which
Playwright empties at the start of every run):

- `findings.json`: one entry per check with a verdict (`pass`, `bug`, `odd`, `info`), a sentence
  saying what was seen, and the raw details.
- Screenshots of the Desktop window.
- For every paid run, `<id>-run.json` with the estimate the page worked out, the measured charge,
  the run's timeline and the saved run record, and the outputs themselves: pictures, clips, a
  six-frame contact sheet of every clip (`*-sheet.jpg`) and a probe of each file (format,
  duration, size, frame rate, audio track, share of see-through pixels).
- `inputs/` with the files the test fed to the page.
- `network-problems-*.json`: every request of the app page that failed or answered 4xx or 5xx,
  with the status and CORS headers the server actually sent, plus console errors and warnings.
  Query strings are dropped.

A test fails only on a `bug` verdict. `odd` marks behaviour that may be intended but is worth a
look.

## How the tests work

`e2e/support/realApp.ts` is the shared driver. `openRealApp(appId, evidenceName)` starts Desktop on
the kept profile through the existing `launchApp` harness with `COMFY_APPS_URL` unset, opens the
app's card and returns helpers:

- `set(selector, value)` writes a form control through the native value setter and fires `input`
  and `change`, the way typing does. `click(selector)` sends a real click.
- `chooseCloud()` and `chooseWhere(label)` pick the place in the page's Run on menu.
- `pickFiles(selector, files)` clicks a control and answers the page's real file chooser through
  the DevTools protocol; `chooseFiles` and `dropFiles` hand files to an input or drop zone.
  `makeFiles` and `e2e/support/realMedia.ts` make pictures, clips (with or without sound, any size,
  length and frame rate, encoded in the page with its own media library) and broken files.
- `run()` clicks Run and follows the new run through the shared IndexedDB store
  `comfy-apps-takes` until it is done or failed. `takeFiles(takeId)` saves its outputs and probes
  them.
- `holdRuns(on)` and `submits()` hold and record `POST /api/prompt`.
- `settledCents()` reads the credit balance after waiting 31 seconds, because Desktop refetches the
  balance at most once every 30 seconds. Any claim about what a single run cost uses this on both
  sides, with nothing else running in between.
- `offline(true)` cuts the page's own requests. `reopen()` closes Desktop and opens the app again.

`e2e/support/realSteps.ts` holds the steps the app files share (a measured paid run, a held try,
loading files, clicking by visible text). `e2e/support/realStudio.ts` adds the Prompt to Image
specific helpers on top of the driver.

## Limits

- **Local runs of the video apps are slow and big.** Each needs 20 to 42 GB of models. Only the
  Video Generator run and the download questions of the others are covered.
- **Desktop's own "Save as" dialog is not covered.** Playwright takes over browser downloads, so
  `will-download` never fires in Desktop.
- **Setting a value on a read-only control is not a user path.** MOSS Turbo's Steps box is
  read-only, so the Steps checks use MOSS SFT.
- Partner models other than those listed above, multi-image edits, Mix mood, Generate all, and
  credit states (out of credits, spending limit) are not covered.
