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
  tag `@real-apps` and run only in the Playwright project `real-apps`. The `windows`, `macos` and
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
