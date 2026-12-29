# Development

Use Node.js 24 (24.12 or later) and install dependencies with `npm ci`. Open the app from source with `./Start-NorthStar.command` (Mac) or `Start-NorthStar.cmd` (Windows).

## Where information belongs

| Information | Place |
| --- | --- |
| Setup and everyday use | [README](../README.md) and [Usage](USAGE.md) |
| Product decisions | [Product baseline](PRODUCT_BASELINE.md) |
| Code layout | [Architecture](ARCHITECTURE.md) |
| Commands, data paths and recovery | This file |
| Rules for working on the code | [AGENTS.md](../AGENTS.md) |
| Plans and work to do | GitHub Issues |
| Results of a change | Its pull request and Git history |

Use the [task template](../.github/ISSUE_TEMPLATE/task.md) and the [pull request template](../.github/pull_request_template.md).

## Commands

| Command | What it does |
| --- | --- |
| `./Start-NorthStar.command` / `Start-NorthStar.cmd` | Opens your everyday app. Rebuilds only when the source or dependencies changed and NorthStar is not already running from that build. |
| Add `--review NAME` to a launcher | Builds and opens a separate workspace. |
| `npm start` / `npm run start:web` | Opens a development workspace in Electron or a browser. |
| `npm run typecheck` | Checks module boundaries and types. |
| `npm run check:language` | Checks that source and docs are in English. |
| `npm run build` | Rebuilds `dist`. Stops if NorthStar is running from it. |
| `npm run test:source` / `npm test` | Runs the tests from source, or from `dist`. |
| `npm run diagnose:desktop` | Starts the built desktop runtime once, without task data. |
| `npm run package:mac` / `npm run package:windows` | Builds the Mac disk image or the Windows installer into `release`. |

Tests use throwaway folders, a simulated GitHub and no personal data. No test opens an AI app. Never run tests or builds against your everyday data or the build of a running app.

GitHub workflows run only by hand. **Desktop checks** has a `mac-source` job that opens a fresh review workspace on a GitHub-hosted Mac. GitHub setup is in [Connecting GitHub](GITHUB_CONNECTION.md).

## Releases

1. Set the version in `package.json` and `package-lock.json`, and push to `main`.
2. In GitHub Actions, run **Release** with the tag `vVERSION`. It runs the type checks and source tests, builds `NorthStar-VERSION-x64.exe` and `NorthStar-VERSION-arm64.dmg`, opens each app once without data, and attaches both to a draft release.
3. Write the release notes and publish the draft.

The packages are not signed. They use the same everyday data as the source launcher, so never open data with an older version than the one that last saved it.

## Styles

The top of `public/today/style.css` names every text size, weight, line height, color, space, corner and shadow. Both style sheets use those names and write no such value of their own. To change the look, change a variable; to add one, first see whether a present one fits. `test/style.test.ts` checks this, the contrast of text, and that no variable is left unused. A new color also needs a value in the block for the dark theme, unless it looks right in both.

## Motion

- A window opens inside `DialogPlace`, or is a `ModalSheet`, so that it fades out with its content (`public/today/components/ModalSheet.tsx`).
- A change of page goes through `turnPage` (`public/workspace/turn-page.ts`). What a page shows while it reads is `Loading`; the page before stays until that is gone.
- `still()` in `public/workspace/motion.ts` says whether motion is off. The style sheet and the animation library follow it on their own; only scripts that count or scroll ask it.
- A part that switches its controls off while it saves has `data-saving`, so that they do not fade.

`scripts/interface-ui.ts` checks each of these in a browser.

## Keyboard and contrast themes

- `public/workspace/keep-place.ts` watches the whole page. When the control with the keyboard is switched off or goes away, it finds the next place. A component needs nothing for this, as long as saving sets `data-saving` and a page has one `h1`. It moves nothing after a press with the pointer.
- Give a second way to do the same thing, such as the ring of a card, to the pointer alone.
- A contrast theme drops backgrounds and shadows. When a new style shows with a background what is chosen or how much there is, add it to the `forced-colors` rules at the end of its style sheet.
- Something to press is at least 24 pixels wide and high. Where it looks smaller, an empty `::before` around it takes the press.

## Texts and dates

- Write a text with a number in the plural, such as `t('{0} points', count)`. `translate` says "1 point" on its own, from the words in `ONE` (`src/shared/translate.ts`). Where the verb changes too, write a second text.
- Show a day with `dateText` or `dayIn` (`public/today/view-options.ts`), and a moment with `momentText` (`public/workspace/locale.ts`). Date fields follow the system.
- The menu bar of a Mac, the tray menu and native dialogs use the language of the page. The items of the Mac menus come from Electron; their names are translated in `src/shared/zh-CN.ts`.
- The installers keep four languages of Electron (`electronLanguages` in `electron-builder.json`). They name the date picker and little else.

## Icons

The app icons all show the same faceted star; change them together.

- `build/icon.png` (1024 pixels, with room for its shadow) is the app icon. electron-builder makes the Windows and Mac icons from it, and a source run shows it in the Dock or the taskbar.
- `build/touch-icon.png` (512 pixels, filling its square) is the Home Screen icon for paired browsers. Phones and tablets round its corners.
- The tray and menu bar icons are PNGs inside `src/desktop/tray-icon.ts`: 16, 20, 24 and 32 pixels for Windows, one for each usual scale, and a black template image for the Mac.
- The sidebar draws the star from its points in `public/workspace/WorkspaceShell.tsx`.

## Data paths

The root folder is `Documents/tools data/<app name>` on both computers, where the name is `productName` in `package.json`. On Windows it is in the Documents folder Windows reports, also after the owner moved it. The folder has an `.app-id` file, so after a rename the folder of the earlier name is found and renamed.

At the first start, earlier folders move into the root and the old ones are removed:

- Mac: a marked folder of an earlier name, such as `tools data/FocusFlow`. An older `~/Library/Application Support/FocusFlow` is still copied once and left in place.
- Windows: `%LOCALAPPDATA%\FocusFlow` and `%LOCALAPPDATA%\FocusFlow-notes`.

Then the everyday data moves up out of `desktop`. The profile keeps its earlier path in `.moved-from`, so its port and its notes stay the same. If data is in two places, or another NorthStar still uses the old folder, NorthStar says so, changes nothing and stops. To another drive, the old folder is first renamed to `FocusFlow.moving`, then copied whole, and only then removed; the next start finishes a move that stopped.

| Launch | Folder in the root |
| --- | --- |
| Launcher, installed app, or `--personal` | the root itself |
| `npm start` or `npm run start:web` | `workspaces/development/CHECKOUT_ID/schema-N` |
| `--review NAME` | `workspaces/reviews/NAME/schema-N` |

Each folder holds `data/tracker.db` and its settings. The database is one file. If the everyday data was moved in Settings, `data-location.json` in the profile names the folder, and it is used only while `tracker.db` is there. An import waits beside the data as `tracker.db.import` and replaces it at the next start; the old file goes to `backups` as `replaced-<time>.db`. Unexpected service errors are written to `logs/errors.log` in the profile (beside the database for `npm run start:web`); past 1 MB the previous log is kept as `errors.old.log`. The desktop app also writes there when a quit fails or takes over 20 seconds, naming the shutdown steps it reached.

Electron keeps its browser data apart from the data: caches, page storage, and on Windows the key that protects the saved Mac and GitHub connections. It is in `NorthStar/browser/` in the local app data (`%LOCALAPPDATA%` on Windows, `~/Library/Application Support` on a Mac): `personal` for the everyday profile, and a name from its path for a workspace. A profile that still has it inside moves it there once, before Electron starts.

Each profile keeps the same local port (between 20000 and 39999, worked out from its path, or from `.moved-from`), so the browser keeps its saved view settings and drafts across restarts.

Notes for AI apps live in `ai-notes/` inside the root, apart from the data.

For tests, `FOCUSFLOW_TEST_PROFILE` sets the desktop profile folder, which then keeps its browser data inside and leaves the root alone. `FOCUSFLOW_DOCUMENTS` stands in for the Documents folder, and `FOCUSFLOW_DATA_DIR` sets the browser server's data folder. Use throwaway folders.

Versions up to 1.1 kept API keys, a Codex sign-in and `coding-workspaces` in the profile. Nothing uses them now. **Settings > Data** deletes the keys and the sign-in.

## Try device sharing

Use a separate checkout and run `FOCUSFLOW_REVIEW_SHARE=1 ./Start-NorthStar.command --review device-sharing` on the Mac. The review must show **Separate workspace**. Only one profile can use the fixed sharing port at a time. Follow the [device setup](USAGE.md#share-this-mac-workspace), using sample tasks and habits.

To try the Windows desktop connection, also start Windows from the same source revision with `Start-NorthStar.cmd --review windows-link`. Open Windows pairing on the Mac, use **Settings > Device sharing > Connect to Mac** on Windows, compare the numbers and confirm on both. Check that a Mac task appears on Windows. Quit NorthStar on the Mac, restart Windows, add a task and log a habit, then open NorthStar on the Mac. Check the synced task and one habit log. Edit the same note on both computers while apart. Check that neither version is overwritten, and that selecting the Mac version creates a restorable Windows backup. **Disconnect** opens the connection screen.

On a paired browser, wait for the first copy to finish. Quit the Mac app, close the browser tab, reopen it and record a task or habit. Close and reopen again with the Mac still down. Bring the Mac back and check that it receives each entry once. Edit the same note in two browsers and check that Device sharing keeps both versions. Revoke access and check that the device can still export its saved copy and cannot sync. Try iPhone, iPad split view, the keyboard and the Home Screen icon. Record the commit, OS and browser for each result.

`npm run test:source` checks the two listeners with simulated requests and throwaway SQLite data. On macOS it also generates a local certificate, checks the Windows certificate pin and runs a TLS handshake over in-memory streams. On real Safari devices, try the default address with the AirDropped profile as well as an existing trusted hostname.

## Backup and recovery

Before a schema change, NorthStar makes a checked backup. It also makes a `daily-` backup once a day or at each quit, and keeps the newest 30 in `backups` beside the database. Exports go to `exports` in the profile. New schema changes add a migration; never edit one that has run.

Browser settings can keep the device's note after a conflict, import a recovery file for the same workspace, or keep a checked copy before switching to a new Mac workspace. Export the previous workspace as a data file to open its saved records on a desktop. A data file imported through desktop settings keeps this device's external folder and privacy choices.

On Windows, the shared copy is in `mac-replica/tracker.db` inside the profile. Its `mac-replica/backups` folder holds checked copies of pending work and snapshots saved before using the Mac version. The Mac takes a checked backup before receiving Windows changes, at most once per ten minutes of incoming sync. Conflict backups are kept until the owner removes them. Use the restore script below to open any checked backup in a separate review workspace.

Old backups may be in WAL mode. Open them read-only with SQLite's `immutable=1`, or a plain read can write `-wal` and `-shm` files beside them.

To restore by hand:

1. Close NorthStar. Keep the current database and any `-wal`/`-shm` files.
2. Keep each backup with its `.db.json` file.
3. Restore to a **new** path. The script checks the manifest, checksum, schema and integrity:

~~~sh
node scripts/restore-snapshot.ts BACKUP_DB NEW_DATABASE_PATH
~~~

To try a restore safely, restore into a review folder such as `workspaces/reviews/restore-test/schema-N/data/tracker.db` under the root, then open it with `--review restore-test`.

Never commit databases, credentials, personal settings, AI folders or raw logs.
