# Track a Desktop action

Search [the event registry](../../packages/host-contract/src/shared/telemetryEvents.ts)
for the action. Type `EVENTS.` in the editor to browse domains and actions.
Use an existing name when the meaning matches.

```ts
import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import * as telemetry from './telemetry'

telemetry.emit(EVENTS.APPS.APP_OPENED, { app_id: appId })
```

Adjust the relative import for your file. Emit once when the action succeeds.
Keep the existing capture or relay path. The host owns consent, `client`,
environment and workspace attribution. Avoid personal data, tokens, paths
and free text. Use `appPageEventName` for hosted app actions and the existing
allowlists for log events.

## First generation on a local build

Desktop records `comfy.platform.execution.first_completed` once per build when
the running ComfyUI server confirms a completed job in a normal session.
It keeps reporting early model downloads until that confirmation. Older
Desktop versions could mark a failed or interrupted attempt as the first
generation. Existing timestamps stay unchanged.

The `completed_count` on `comfy.platform.execution.session_summary` counts
duration lines in seconds. These include failures and interruptions and omit
long jobs reported as `HH:MM:SS`.

## Interpreting error reports

Desktop sets `telemetry_origin` for captured events and exceptions. Leave it and
`origin_role` out of event payloads. The host identifies the sender before
forwarding a report, so a title bar that relays an editor error preserves
`hosted_frontend`.

| Reporting component                         | `telemetry_origin`                                             |
| ------------------------------------------- | -------------------------------------------------------------- |
| Electron main process                       | `desktop_main`                                                 |
| Desktop UI                                  | `desktop_renderer`, with the reporting window in `origin_role` |
| ComfyUI editor using the Desktop bridge     | `hosted_frontend`                                              |
| Hosted Apps page using its own event bridge | `app_page`                                                     |
| Unclassified report                         | `unknown`                                                      |

An editor exception reported by the editor is `hosted_frontend`. If the editor
process exits, Electron reports the crash as `desktop_main`. Use `source`,
`error_type`, `surface` and `frontend_version` to investigate the cause.
Older builds can omit attribution. Keep missing and unknown origins separate
when filtering by component.

## Electron errors and native crashes

The [Datadog Electron SDK](https://github.com/DataDog/electron-sdk#tracking-consent)
starts Crashpad and captures unhandled main-process JavaScript errors.
Desktop sets consent before opening windows. On the next launch the SDK
processes native dumps locally, checks consent at the time of the crash and
deletes processed files. A user who never reopens Desktop won't appear in
this signal. Exits without a dump also won't produce a native crash report.

In Datadog RUM, filter for `service:comfyui-desktop-2-main @error.is_crash:true`.
Group by `@context.desktop_release` and OS. The SDK's `version` tag can identify
the newer build that sent the report after an update.

Desktop's local pages send Browser RUM events through the Electron SDK.
Browser actions, errors and performance measurements keep their browser service
and share a session ID with main-process reports. Count each session ID once.
Automatic click tracking stays off. Editor pages do not have access to the bridge.

The pinned Electron SDK normally expires a session after 15 minutes without a
bridged click. Desktop patches its session manager to keep the session active
while a window is visible, including during editor use and long installs. At
the four-hour limit a visible window starts a new session. If all windows are
hidden or minimized when a timer fires, the session expires. Focusing a window
resumes reporting with consent. Crashes during the gap can be missed.

Older releases emitted `comfy.platform.app.crash_dumps_found` and
`comfy.platform.app.unclean_exit` as actions. Keep those historical counts
separate from the SDK's native crash errors.

## Add a new name

1. Write a behavior test that performs the action and checks the exact event
   string, count and relevant properties. Verify that failure or cancellation
   cannot report success. Use a literal for the expected wire name in the test.
2. In the registry, add an uppercase key under the domain. For example, a new
   `APPS.EXPORT_COMPLETED` would map to `comfy.platform.apps.export_completed`.
   Use lowercase snake case and a past-tense action. Preserve historical spellings.
3. Run the commands below. Review the [baseline diff](../../packages/host-contract/src/tooling/telemetry-events.json)
   and commit the new pair. A removal or rename can split reports and requires
   review of affected dashboards. Do not refresh snapshots just to silence a failure.
4. Run the feature test and `pnpm exec eslint --fix <file>`. ESLint imports known
   names and flags unregistered literals. For shared screens, merge the contract
   first and update the consuming host-contract pin before using the new key.

```sh
pnpm exec vitest run packages/host-contract/src/shared/telemetryEvents.test.ts -u
git diff -- packages/host-contract/src/tooling/telemetry-events.json
pnpm exec vitest run packages/host-contract/src/shared/telemetryEvents.test.ts scripts/eslint/telemetry.test.ts
```

## Rename, remove or sample an event

Charts and tools match events by name, so they lose data without an error when a
name changes. The [telemetry event report](../../.github/workflows/telemetry-event-report.yml)
compares the names each pull request sends with the base branch and adds a warning
to its checks. When it cannot read a table or a name, it asks you to check by hand.
It never blocks merging. Run it locally with:

```sh
node .github/scripts/telemetry-event-changes.mjs --base "$(git merge-base origin/main HEAD)"
```

The report cannot see names that Core or a hosted page builds, changes inside an
unchanged name family such as `comfy.platform.apps.*`, a property removed from one
event but still set elsewhere, or a change in what a value means. Say so in the pull
request when you make one of these.
