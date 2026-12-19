# @comfyorg/comfyui-desktop-bridge-types

TypeScript definitions for `window.__comfyDesktop2`, the API Comfy Desktop
exposes to the frontend it hosts.

```sh
npm install --save-dev @comfyorg/comfyui-desktop-bridge-types
```

```ts
import type { ComfyDesktop2Bridge } from '@comfyorg/comfyui-desktop-bridge-types'

declare global {
  interface Window {
    __comfyDesktop2?: ComfyDesktop2Bridge
  }
}
```

## Every member is optional for a reason

Which members actually exist at runtime is decided by the Desktop binary the
user is running, and Desktop binaries update far more slowly than the frontend
that ships into them. Callers must guard every access and carry a fallback —
including when the member exists but rejects:

```ts
async function openModelAccessPage(url: string): Promise<void> {
  try {
    if ((await window.__comfyDesktop2?.openModelAccessPage?.(url)) === true) return
  } catch (error) {
    console.error('Desktop could not open the access page:', error)
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}
```

`ComfyDesktop2BridgeImplementation` is the provider-side counterpart: it makes
every top-level member required, so Desktop's preload cannot claim the contract
while omitting part of it.

## Comfy pages hosted in Desktop's Apps view

A Comfy page that Desktop shows in its Apps view gets these objects instead,
and nothing else of the bridge above: `window.comfyDesktopAuth`, Desktop's
account session, `window.comfyDesktopLocal`, a ComfyUI on this computer,
`window.comfyDesktopTelemetry`, the page's usage events,
`window.comfyDesktopOutputs`, Desktop's output dialog,
`window.comfyDesktopAssets`, the person's pictures for the page's inputs,
`window.comfyDesktopRuns`, where the page says when a run starts and ends, and
`window.comfyDesktopFeedback`, Desktop's feedback form for the app.
`open()` shows the form over the Apps view. Desktop sends the answers itself,
tagged with the page's app, and the page never sees them. Desktop builds
before it do not have it, so show a feedback button only when it is there.
`reportRun({ running, runs })` can also list the page's runs, with where each
runs, its state and its step, for Desktop's run overview. Desktop builds
before the run overview ignore `runs`.
A run reported with `canStop: true` gets a Stop button there, and
`onStopRequested(callback)` tells the page which run to stop. Desktop shows
the run as stopping until it ends or leaves the list. Once the stop is under
way, report that run without `canStop`, and once it has ended, with
`state: 'stopped'`. If it still has `canStop` 5 seconds
after the press, or gets it back later, Desktop says it did not stop and
offers Stop again.

```ts
import type {
  ComfyDesktopHostedAssetsBridge,
  ComfyDesktopHostedAuthBridge,
  ComfyDesktopHostedFeedbackBridge,
  ComfyDesktopHostedLocalBridge,
  ComfyDesktopHostedOutputsBridge,
  ComfyDesktopHostedRunsBridge,
  ComfyDesktopHostedTelemetryBridge
} from '@comfyorg/comfyui-desktop-bridge-types'

declare global {
  interface Window {
    comfyDesktopAuth?: ComfyDesktopHostedAuthBridge
    comfyDesktopLocal?: ComfyDesktopHostedLocalBridge
    comfyDesktopTelemetry?: ComfyDesktopHostedTelemetryBridge
    comfyDesktopOutputs?: ComfyDesktopHostedOutputsBridge
    comfyDesktopAssets?: ComfyDesktopHostedAssetsBridge
    comfyDesktopRuns?: ComfyDesktopHostedRunsBridge
    comfyDesktopFeedback?: ComfyDesktopHostedFeedbackBridge
  }
}
```

The page reads the session with `getState()`, follows it with `onChanged()`,
asks for the workspace credential with `getWorkspaceToken(workspaceId)` each
time it calls Comfy Cloud, and starts a sign-in with `requestSignIn()`.
`getCloudOrigin()` gives the Comfy Cloud address Desktop's account belongs to,
such as `https://cloud.comfy.org`, so the page sends those calls to the same
Cloud as Desktop. Desktop builds before it do not have it, so check for it
first. It cannot sign Desktop out or switch workspace.

For a run on this computer the page asks `getLocal({ minVersion })` which of
the person's builds Desktop would use, starts it with `startLocal()`, and then
talks to it through `localFetch()`. Desktop forwards only the calls a run
needs, and only for runs the page started; `onLocalEvent()` carries ComfyUI's
updates for those runs, and Desktop's own `run_failed`, with the reason, when
Desktop loses one: ComfyUI closed or restarted, or no longer has the run after
Desktop connects to it again. A run taken out of ComfyUI's queue while Desktop
is connected gets none, so a page also looks for its run in the queue and the
history.
`localDownload()` saves a safetensors model from
Hugging Face into that build's models folder. While the person's first build
is still installing, `getLocal()` answers `installing`: `localDownload()`
works already, and `startLocal()` waits for the install, then starts the
build. A page can name the run that asks with the model's optional `run` key;
`cancelLocalDownload(model)` then gives up that run's `localDownload()` of the
model. Desktop pauses the download, keeping the part already saved, unless
another run or window still waits for the file.

A build from `localBuilds()` may include an `updateVersion` label from Desktop's
last update check. When the person chooses to update that build, call
`updateLocal({ build: id })`. Pass `minVersion` to update only when the installed
ComfyUI needs a newer version. Desktop asks for confirmation before updating.
For a running build, Desktop opens Manage for that instance. The person can
let jobs finish, then choose More (…) → Stop. Retrying the update in the app
offers to restart the build afterward. The result has state `done`, `cancelled` or `failed`, with an
`error` message on failure. Check for the method before offering an update on
older Desktop versions, and refresh `localBuilds()` afterwards.

`machine()` gives the operating system, and the memory of the graphics card or
that there is no GPU when Desktop can read it. Desktop waits at most 5 seconds
for the asynchronous part of that read; a driver tool that it waits for
synchronously, such as `nvidia-smi`, can make the answer later. It is absent on
Desktop builds that predate it.

`openInComfy({ prompt, where, name, build })` opens a run's API-format
workflow in a ComfyUI window in Desktop: the build the page runs on (or the
build `build` names, an id from `localBuilds()`) for `where: 'local'`, or the
person's Comfy Cloud for `where: 'cloud'`. Desktop starts the build or shows
its window if needed, and resolves `{ opened: true }` once ComfyUI has loaded
the workflow, or `{ opened: false, error }` with the reason in words. Both
members are absent on Desktop builds that predate them, so a page checks for
them and keeps its file download as the fallback.

The request can also carry `layout` and `promptId`. `layout` is the app
author's arrangement of the run's nodes, keyed by the prompt's node ids: a spot
and size for each node, groups with a title and a box, and notes with text and a
box. After ComfyUI loads the workflow, Desktop moves the named nodes, adds the
groups and notes, and fits the view. A node the layout does not name stays where
ComfyUI put it. `promptId` is the id ComfyUI or Comfy Cloud gave the run;
Desktop reads that run's outputs and shows them on the output nodes. Desktop
drops a layout that breaks the limits in the type, and a `promptId` that is not
1 to 64 letters, digits and hyphens, and opens the workflow without it. Desktop
builds that predate them ignore both.

`track(name, props)` reports what the person does on the page, such as
`track('click', { target: 'run' })`. With telemetry consent, Desktop sends
`comfy.platform.apps.<name>` to PostHog with `client=desktop` and the `app_id`
of the app loaded in that view. Older releases sent `comfy.desktop.apps.<name>`.
An event the page
sends while the view loads another app is dropped.

- A name starts with a lowercase letter, then lowercase letters, digits and
  `_`, up to 48 characters in all (`^[a-z][a-z0-9_]{0,47}$`), so `2_click` is
  dropped. `app_opened`, `app_page_failed`, `run_finished` and `setup` are
  Desktop's own and are refused, and so is `error`. One exception: a page
  reports how a run it sent to Comfy Cloud ended, which Desktop cannot see, as
  `run_finished` with `where: 'cloud'` and an `outcome` of `success`,
  `failed`, `cancelled` or `refused`. Desktop keeps only those two
  properties, takes at most 20 page `run_finished` a minute from all pages,
  Cloud and This computer together, and refuses any other `run_finished` from
  a page but the one below. Older Desktop builds drop it without telling the
  page.
- Desktop sends one `run_finished` for each prompt a page sends to this
  computer. When one request of the person takes several prompts, the page
  puts `continues: true` in `extra_data.comfy_app` of each prompt the request
  goes on from when it succeeds. Desktop then sends that prompt's
  `run_finished` only when it does not succeed.
- When such a request ends with no later prompt, because the page rejects a
  result or ComfyUI refuses the next prompt, the page sends `run_finished`
  with `where: 'local'`, an `outcome` and the `prompt_id` of the last
  continued prompt. Desktop sends that `outcome` once, with only `where` and
  `outcome`, when that prompt of this app succeeds or has already succeeded,
  and drops it when that prompt fails or is cancelled, since Desktop reports
  that end itself. Desktop keeps the 50 most recent such prompts that
  succeeded with no report yet, and drops the page's report for an older one,
  which then gets no `run_finished`. It counts the report against the page
  limits when it takes it, so one that waits for its prompt is sent later
  than it is counted. Older Desktop builds drop it, and the request gets no
  `run_finished` for how it ended.
- Desktop keeps up to 16 properties. A key starts with a lowercase letter,
  then lowercase letters, digits and `_`, up to 32 characters in all
  (`^[a-z][a-z0-9_]{0,31}$`), so `{ Run: true }` is dropped. A value is a
  boolean, a finite number or a slug of up to 64 characters
  (`^[a-z0-9][a-z0-9._-]{0,63}$`). Free text, any other key or value, and an
  `app` or `app_id` from the page are dropped.
- Desktop drops page values for the keys it reserves, including
  `app_version`, `app_channel`, `app_env`, `env`, `is_packaged`, `platform`,
  `arch`, `client`, `installation_id` and `sac_state`. Desktop omits `env`
  when it cannot identify the Cloud environment.
- Desktop sends at most 60 events a minute for one app and 1,000 page events a
  session. Events telemetry did not send, as while consent is off, do not
  count, except a This computer `run_finished` that waits for its prompt:
  Desktop counts it when it takes it, even if telemetry later does not send
  it.
- Desktop's telemetry also sends at most 60 of one event name a minute, shared
  by every app. If one app sends 60 `click` events in a minute, a `click` from
  another app in that minute is dropped too.

The page is not told when Desktop drops an event.

`comfyDesktopAssets` gives the page references to pictures and videos, never
paths. `recent({ kinds, where })` lists the newest app results: for
`where: 'local'`, the files under `output/apps/` of the build the page's local
runs go to (the shared output folder by default) and no other output files;
for `where: 'cloud'`, the signed-in workspace's Comfy Cloud outputs.
`fromFile(file, { kinds })` takes a file the person dropped or chose; only its
path reaches Desktop, which checks it is a regular file of an allowed kind and
at most 2 GiB. `read(ref)` gives the bytes for a preview, up to 512 MiB. When a
run starts, `valueFor(ref, { where })` gives the value for `LoadImage.image` or
`LoadVideo.file`, such as `apps/remove-background/cutout_00001_.png [output]`;
a file outside the build's folders is copied once into `input/desktop/`. A
reference works only in the page document that received it. On any error the
page uploads the picture as before.

All these objects are absent in a browser, so a page keeps its own sign-in and
its own way to reach a local ComfyUI as the fallback, and sends no events.

## Provenance

Generated from `packages/host-contract/src/types/comfyDesktopBridge.ts` in
[Comfy-Org/Comfy-Desktop](https://github.com/Comfy-Org/Comfy-Desktop), which is
the same file the preload implements. Edit that file, run
`pnpm run bridge-types:gen`, and bump the version in this package's
`package.json`. Merging to `main` then publishes it; CI refuses a contract
change that arrives without a bump.
