# Desktop interface text and failure messages

When Desktop owns a message, translate it at the point of use. Pass the original path, build name, version, command output or server error as data. Choose the next action from a reason code or cancellation flag. A translation can change without warning.

Desktop reads its own catalogs and the ones from `@comfyorg/shell-ui`. The [lint guide](../../scripts/eslint/README.md#translated-interface-text) describes what ESLint checks. Also exercise generated browser pages, injected scripts and native dialogs in English and Simplified Chinese. Check document language, accessible names, interpolation and the action behind each label.

## December 16 audit

[DESK-1119](https://linear.app/comfyorg/issue/DESK-1119/eliminate-hard-coded-english-strings-across-desktop) used [Desktop e36d340](https://github.com/Comfy-Org/Comfy-Desktop/tree/e36d340c52b1ef49304d38a5f55d58f98f59f541) with shell-ui 0.1.35. Its 67 interface strings break down as follows.

| Surface                                | Strings | Where to look                                                                                                                                                                                                    |
| -------------------------------------- | ------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser sign-in and Mac passkey notice |      25 | Desktop callback HTML, Firebase browser page and injected passkey notice. Keep provider names and errors as data.                                                                                                |
| Terminal and logs                      |      13 | Desktop tab, buttons, accessible names and pop-out windows. Reopen a window to pick up a language change. Keep terminal and log output intact.                                                                   |
| Draft apps                             |      18 | Desktop supplies 15 link, paste and card strings. A stale link response is discarded silently. The shell translates Open and uses its shared Close control and Escape. The previous Cancel option had no button. |
| Settings and progress                  |      11 | The shell renders four argument hints, six progress labels and one required prompt fallback. Preserve flag values, status identifiers and custom validation.                                                     |

## Failure results

[DESK-1121](https://linear.app/comfyorg/issue/DESK-1121/translate-remaining-desktop-failures-that-reach-users) covers literal `message` values and template strings on `ok: false` results in production main-process code. The row numbers below start at 1 in the failure table attached to DESK-1119. Numbers refer to the original code, even where several branches now share one helper.

| Disposition                     | All sites | Sites under `src/main/lib/ipc` |
| ------------------------------- | --------: | -----------------------------: |
| Localized replies               |       120 |                             93 |
| Internal replies and log output |        23 |                              1 |
| Already removed                 |         2 |                              2 |
| Total                           |       145 |                             96 |

Of 88 distinct templates, 69 have only localized sites, 17 are internal, one was removed and one spans both paths. The mixed message is `Installation not found.` in row 1. The 52 IPC templates are included in the 88.

### Localized replies

| Display path                 | Audit rows                        | Sites | What the caller can report                                                                                                                                                                     |
| ---------------------------- | --------------------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build details and snapshots  | 1                                 |     9 | The build can disappear between opening a view and choosing an action. Nine installation, session and snapshot replies now use `errors.missingBuild`. Two old picker replies are listed below. |
| File dialogs                 | 2                                 |     6 | App and snapshot actions explain that the dialog needs a window. Closing the chooser stays silent.                                                                                             |
| Snapshot import and preview  | 6, 19, 22, 46, 47, 48             |    11 | Distinguish invalid JSON, an expired preview, a missing file, a failed comparison, an import failure and a read failure. Include the original error when available.                            |
| Build from snapshot          | 45, 63, 67, 73, 83, 85            |     6 | Explain the folder collision, missing or incompatible release, unsupported platform or unavailable variant. Name the selected release or variant.                                              |
| Export and performance tests | 57, 58, 68, 86                    |     4 | The share or export action can report an empty history or invalid image. On partial submission, tell people how many runs the server accepted. Keep the server’s diagnostic.                   |
| Workspace access             | 5, 8, 10, 12, 15                  |    16 | Sign-in, missing workspace, permissions, changed workspace and activation failures go through the workspace or build action response.                                                          |
| Deploy and manage builds     | 7, 23, 25, 26, 28, 34, 39, 56, 71 |    14 | Explain a missing, changed or ineligible build, a draft created elsewhere, an invalid name or a deployment in progress. Keep IDs, titles and workspace checks.                                 |
| Install from a workspace     | 16, 24, 51, 53, 55, 65            |     8 | Report invalid input, missing integrity data, a duplicate start or an incompatible build. The install flow still chooses its recovery step from `reason`.                                      |
| Install or copy a build      | 9, 11, 37, 61, 66, 79, 80, 81     |    12 | Name missing selections, input and folder problems. For a generated folder, suggest changing the build name. For a chosen path, suggest changing the location.                                 |
| Build actions and updates    | 3, 4, 18, 30, 41, 64              |    15 | Report unsupported actions, an operation in progress, missing channels or paths and release lookup failures. Preserve the action ID and diagnostics.                                           |
| Adopt an installation        | 38, 82                            |     2 | Translate the clone fallback and unexpected Python output. Preserve the command output.                                                                                                        |
| Remove a build               | 44, 74, 75                        |     3 | Explain why a marker check prevented deletion. Distinguish forgetting a record from deleting files.                                                                                            |
| Restore a snapshot           | 40, 76, 77                        |     3 | Distinguish a failed source restore from a completed restore whose history could not be saved. Show adaptations and the recovery result separately.                                            |
| Update or rebuild            | 14, 33, 36, 60, 69, 78            |     7 | Translate displayed cancellation, missing Python and missing source failures. Keep any recorded path and rollback result. Preserve the separate cancellation sentinel.                         |
| Change PyTorch               | 29, 52, 87, 88                    |     4 | Report unfinished work, a missing environment and whether rollback succeeded. Keep the original error and any metadata or recovery error.                                                      |

The snapshot toolbar ignores the result of some exports. Other callers, including sharing, can surface the same failure. These counts describe replies, not a count of dialogs. [DESK-213](https://linear.app/comfyorg/issue/DESK-213) covers how IPC exposes and normalizes errors. Keep existing cancellation signals and the caller’s choice of when to display a message.

### Internal replies and diagnostics

| Display path             | Audit rows                    | Sites | Why the literal stays                                                                                                                                                                                                                                                                                  |
| ------------------------ | ----------------------------- | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unused picker replies    | 1, 17, 21, 27, 31, 32, 49, 84 |    12 | `pickerUpdateField` and `pickerRunAction` in `index.ts` and `titlePopup.ts` return missing build, source, field, payload, inactive picker and action failures. `InstancePickerView` declares these methods but does not call them. The settings shim uses `pickerSettingsRunAction`, a separate route. |
| Global Settings          | 50, 54                        |     2 | `GlobalSettingsView` and `GlobalStorageSections` await `globalSettingsUpdateField` without reading its return value. The inactive popup and invalid field replies have no text consumer.                                                                                                               |
| Migration cancellation   | 13                            |     2 | Both `aborted` results in `desktopAdopt.ts` follow the abort signal. The prompt handler cancels and the migration handler returns to the detail view without the message.                                                                                                                              |
| Launch cancellation      | 59                            |     1 | `launch.ts` consumes `Launch cancelled` through the `cancelled` flag and returns that flag without text.                                                                                                                                                                                               |
| Automatic PyTorch repair | 35, 42, 43, 62, 70, 72        |     6 | `maybeRepairTorch` records package, index, bundle, environment and version errors in telemetry and process output. Launch receives a boolean. Keep the diagnostic text in the log.                                                                                                                     |

If a new screen starts displaying any of these replies, translate its explanation and remove the matching [lint exception](../../scripts/eslint/ui-copy-exceptions.json). Preserve diagnostics that people may need to copy into a support request.

### Removed before this work

Row 20 had two `Not available.` branches in `registerManagedBuildsHandlers.ts`. [#2803](https://github.com/Comfy-Org/Comfy-Desktop/pull/2803) removed both when it deleted the managed builds feature flag.

Native menu copy stays with [DESK-247](https://linear.app/comfyorg/issue/DESK-247/app-menu-and-quit-dialog-labels-are-english-only). Terminology, fonts and the earlier language QA list stay with [DESK-903](https://linear.app/comfyorg/issue/DESK-903/chinese-ui-string-and-font-problems-found-in-125-qa).
