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

## Main process exits

With telemetry enabled and consent granted, a separate process watches the
Electron main process. After an unexpected exit it sends one of two events
to PostHog and, in production, Datadog Logs. Look for the event name in the
log message. The renderer that normally forwards events to RUM may be gone.

- `comfy.platform.app.crashed` means Crashpad wrote a dump matching the main
  process ID during this launch.
- `comfy.platform.app.unclean_exit` means the main process died without a
  matching dump. Force quits can trigger it. Keep it out of confirmed crash rates.

Group by `app_version` and `platform`, and count distinct `installation_id`
values for impact. The reporter uses `launch_id` as the PostHog distinct ID.
Dump files, local paths and process IDs stay on the device. Delivery requires
the reporter to survive and reach the destination. Desktop does not replay
these events on startup.

Older releases sent `comfy.platform.app.crash_dumps_found` and
`comfy.platform.app.unclean_exit` on the next launch. Those events can
overlap, and the version on the reporting launch can differ from the one
that exited.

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
