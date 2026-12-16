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
