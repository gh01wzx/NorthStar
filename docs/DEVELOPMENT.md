# Development

Use Node.js 24.12 or a later 24.x version. Install exact dependencies with `npm ci`. Open the app from source with `Start-FocusFlow.cmd` on Windows or `./Start-FocusFlow.command` on Mac. Releases are built by the manual **Release** workflow; see [Releases](#releases). Automatic updates are outside scope.

## Where information belongs

| Information | Location |
| --- | --- |
| Launch and everyday use | [README](../README.md) and [Usage](USAGE.md) |
| Product decisions and code layout | [Product baseline](PRODUCT_BASELINE.md) and [Architecture](ARCHITECTURE.md) |
| Data paths, commands and recovery | This document |
| Collaboration rules | [AGENTS.md](../AGENTS.md) |
| Work to do and owner acceptance | GitHub Issues, including [Windows acceptance](https://github.com/gh01wzx/focusflow/issues/68) |
| Results for a change, known failures and development history | Its pull request and Git history |

## Tasks and PRs

Use the [task template](../.github/ISSUE_TEMPLATE/task.md) and [PR template](../.github/pull_request_template.md). Use the assigned Issue number in the branch and PR title. Explain the user-facing change, how to try the proposed build and what remains unverified. Record the exact revision and profile for each observed result.

## Commands

| Command | Purpose |
| --- | --- |
| `Start-FocusFlow.cmd` / `./Start-FocusFlow.command` | Open the everyday app, rebuilding first only when the source or dependencies changed since the last successful launcher build |
| Add `--review NAME` to either launcher | Build and open a named, separate workspace |
| `npm start` / `npm run start:web` | Open a development workspace in Electron or a browser |
| `npm run typecheck` | Check module boundaries and compile all TypeScript without writing output |
| `npm run check:language` | Check maintained source and documentation language |
| `npm run build` | Always rebuild the ignored `dist` directory |
| `npm run package:windows` / `npm run package:mac` | Build the Windows installer or, on a Mac, the Apple silicon disk image into the ignored `release` directory |
| `npm run diagnose:desktop` | Try the built desktop runtime once without opening task data |
| `npm test` / `npm run test:source` | Run compiled tests or source tests in disposable folders, never against everyday data or a running app's build |

Use [GitHub connection](GITHUB_CONNECTION.md) for authorization. GitHub verification workflows are manual-only. With owner authorization, select **Desktop checks > mac-source** to open a fresh review workspace on a standard public macOS runner. It records native window readiness, the selected database and its shutdown. Tests use disposable storage, a simulated GitHub and no personal data. No test opens an AI app: checks replace the hook that opens links, and only the owner follows them. Record build checks, hosted results, Windows owner acceptance and live GitHub evidence separately.

## Releases

1. Set the version in `package.json` and `package-lock.json`, and push it to `main`.
2. In GitHub Actions, run **Release** with the tag `vVERSION`. It checks the tag, creates a draft release, builds `FocusFlow-VERSION-x64.exe` on Windows and `FocusFlow-VERSION-arm64.dmg` on macOS, opens each packaged app once without task data, and attaches both files.
3. Write the release notes, then publish the draft.

The packages are not code-signed. Installed apps open the same everyday profile as the source launcher, so do not open data with an older version than the one that last saved it.

## Data paths

The root is `%LOCALAPPDATA%\FocusFlow` on Windows. On a Mac it is `~/Documents/tools data/<app name>`, for the installed app and the source launcher alike, with the name taken from `productName` in `package.json`. The folder has an `.app-id` file. After the app gets another name, the folder of the earlier name is found by that file and used where it is; a folder of the new name, if there is one, wins. On the first start of this layout, an earlier `~/Library/Application Support/FocusFlow` is copied there once and left as it was. iCloud can sync and offload Documents: keep **Desktop & Documents Folders** off in iCloud Drive for this Mac, or the database may be moved off the disk.

| Launch | Directory under the platform root |
| --- | --- |
| Platform launcher or source with `--personal` | `desktop` |
| `npm start` or browser development default | `workspaces/development/CHECKOUT_ID/schema-N` |
| `--review NAME` | `workspaces/reviews/NAME/schema-N` |

Each directory stores `data/tracker.db` and its own connection settings. The database uses a rollback journal, so the data stays in that one file. The everyday profile can keep its `data` folder elsewhere; `data-location.json` in the profile records that folder, and launch uses it only while its `tracker.db` exists. An import is copied beside it as `tracker.db.import` and takes its place at the next start, after the current file moves into `backups` as `replaced-<time>.db`. The desktop opens its local service on a port worked out from the profile path (20000 to 39999) and takes another only while those are in use: the browser keeps the running timer, folded cards and answered prompts per address, so the address stays the same over restarts. The development ID comes from the checkout path. A named workspace is shared across checkouts that use the same name and format. Open another name for a fresh workspace. Previous `development` and `reviews` folders stay on disk. Launch uses the current paths in the table.

`FOCUSFLOW_TEST_PROFILE` overrides the desktop test directory. The browser development service accepts `FOCUSFLOW_DATA_DIR`. Use disposable directories for these overrides. The desktop rejects combinations of test, personal and review modes that would make the selected directory ambiguous.

Notes for an AI app are outside the profiles, in `FocusFlow-notes/PROFILE_ID/NOTE_ID` beside the root on Windows and in `ai-notes/PROFILE_ID/NOTE_ID` inside it on a Mac; a test profile keeps them inside itself. Versions up to 1.1 also kept `coding-workspaces`, AI keys and a Codex sign-in in the profile. Nothing uses them now; **Settings > Data** deletes the keys and the sign-in, and the rest stays until the owner removes it.

## Backup and recovery

Migrations take a verified snapshot of recognised existing data before changing its schema. FocusFlow also makes verified `daily-` snapshots, either once each local day (a few seconds after opening, or hourly while it stays open) or each time the app quits, and keeps the newest 30. Backups are stored beside the database in `backups`; a folder chosen in **Settings > Data** receives a copy of each one. Exports go to `exports` in the profile folder. Append migrations without changing already-applied SQL.

After migration 34, the first open reads old plans once from the local backups to fill the plan versions. It opens them with SQLite's `immutable=1`, because an ordinary read-only open of a WAL-mode file can write `-wal` and `-shm` files beside it. Open backups the same way in any tool. Exported AI folders are owner data: keep them out of the repository and out of test fixtures.

Close the app and retain the original database and any WAL/SHM sidecars. Keep a snapshot and its matching `.db.json` manifest together. Restore to a **new** destination:

~~~powershell
node scripts/restore-snapshot.ts BACKUP_DB NEW_DATABASE_PATH
~~~

The helper checks the manifest, checksum, schema and SQLite integrity. For a deliberate migration check, restore to a new review destination such as `%LOCALAPPDATA%\FocusFlow\workspaces\reviews\migration-trial\schema-N\data\tracker.db`, then open `Start-FocusFlow.cmd --review migration-trial` using the candidate build. Keep the source snapshot and use the app version compatible with its format.

Source, committed files and diagnostics must exclude real databases, credentials, private configuration and raw execution logs.
