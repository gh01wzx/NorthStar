# Architecture

NorthStar runs three parts on the host computer: a React interface, a local HTTP service on the loopback address, and SQLite. Electron picks the data profile, starts the service and opens the window. `npm run start:web` runs the same service for a browser. The interface talks to the service only through typed clients. Besides React, the interface uses only the Motion animation library. The Inter font is copied from its package at build time and served locally.

## Code map

| Area | Where |
| --- | --- |
| Desktop, tray, profiles, start at login | [desktop](../src/desktop/main.ts), [tray](../src/desktop/tray.ts), [profiles](../src/runtime/profile.ts), [startup checks](../src/runtime/startup.ts), [Mac login agent](../src/runtime/login-agent.ts), [moved login entries](../src/runtime/login-item.ts) |
| Interface | [shell](../public/workspace/WorkspaceShell.tsx), [Personal](../public/today/TodayApp.tsx), [Projects](../public/projects/ProjectsApp.tsx) |
| Requests and service | [clients](../src/client), [request checks](../src/http/request.ts), [service](../src/workspace/server.ts), [store](../src/workspace/store.ts) |
| Tasks, repeats, habits, points | [tasks](../src/tasks), [calendar](../src/shared/calendar.ts), [habits](../src/shared/habits.ts) |
| Later, goals, history | [ideas](../src/tasks/someday-service.ts), [goals](../src/tasks/goals-service.ts), [history](../src/shared/history.ts) |
| Reviews and statistics | [review rules](../src/shared/insights.ts), [periods](../src/shared/periods.ts), [statistics](../src/shared/stats.ts), [review data](../src/tasks/insights-service.ts), [wording](../public/today/review-text.ts) |
| AI folder | [folder](../src/workspace/ai-folder.ts), [instructions](../public/workspace/ai-texts.ts) |
| Backups, export, reminders | [data care](../src/workspace/care.ts), [export](../src/database/export.ts), [reminders](../src/workspace/reminders.ts) |
| Projects | [projects](../src/projects), [path](../src/shared/path.ts), [steps in Today](../src/projects/today-service.ts), [habits for steps](../src/projects/habits-service.ts), [book](../src/projects/book-service.ts), [book rules](../src/shared/book.ts) |
| Notes for AI apps | [links and answers](../src/shared/notes.ts), [note folders](../src/workspace/notes.ts), [cutting steps](../src/projects/split-service.ts), [wording](../public/projects/note-text.ts) |
| GitHub | [GitHub](../src/github), [publication](../src/publication), [linked work](../src/sync) |
| Database | [database](../src/database), [recovery](DEVELOPMENT.md#backup-and-recovery) |

## Layers

- **Components** own drafts and what is on screen. A few view settings live only in the browser ([local state](../public/today/local-state.ts)): folded cards, the last review period, the chosen AI app. Saved records are the truth.
- **Controllers** load and save through the clients.
- **The HTTP service** checks origin, input and scope, then calls services.
- **Services** hold the rules. **Repositories** (`*-repository.ts`) hold the SQL. Work that must commit together shares one transaction.

`npm run check:boundaries` enforces these layers. It also rejects `fetch` inside components: they go through the clients.

## Desktop

- The window counts as ready only after the interface has loaded real task data. A blank window or a stuck start fails with a clear message.
- The place and size of the window are in `window.json`, beside the browser data of this computer. A window whose screen is gone moves to the middle of the main screen, and no window opens larger than its screen.
- Closing the window hides it to the tray or menu bar. **Quit** shuts down: it stops the service, ends requests to the Mac, finishes accepted requests, then closes SQLite. A quit that takes over 20 seconds records the steps it reached in `logs/errors.log` and ends the app anyway, so it never stays hidden in the background.
- A source run writes `dist/in-use/<process id>` with its program path while it runs, so a rebuild waits. Windows reuses process numbers, so a mark whose number now runs another program, or no program, is removed. Signing out or shutting down Windows removes the mark first, because Windows may end the app before the quit finishes.
- If the page process ends after startup, the window reloads it, at most three times a minute.
- Start at login passes `--background`, which keeps the window hidden. The page then knows that it is hidden, so it rests until the window opens. Windows uses its login item. A Mac uses a launch agent, because a Mac login item cannot pass arguments to a source run.
- Both name the program, and for a source run the checkout folder, by full path. When that program or folder is gone, because the checkout or the installed app was moved or renamed, the next start of the everyday profile points the saved entry at itself. On Windows it keeps the entry on or off in Task Manager as it was. An entry that still starts another copy is left alone.
- On a Mac the launcher opens the app with `open`, so it belongs to no Terminal window or editor.
- The service makes checked backups daily or at quit, and runs backups, exports and imports one at a time. An import is applied at the next start, before the database opens.
- The service runs in the same process as the window, so nothing may stop it for long. While another program holds the data file, a request tries again every 50 ms for up to 3 seconds and lets other work go on in between. Only a read or a single transaction is repeated. Work in several steps first waits until the file is free.
- The desktop service checks reminders even when the window is hidden. It records a receipt only after submitting the reminder to the system.
- The page draws the title bar. The system window buttons sit over the top of the page: top right on Windows, top left on a Mac.
- The installed Windows app sets the app ID `dev.focusflow.desktop`, which its shortcuts share. A source run sets none, so the taskbar shows the window icon instead of the icon of Electron. The Windows start-at-login entry has that ID as its name in both.

## The first name

The app was called FocusFlow. People see NorthStar, but whatever was saved or agreed under the first name keeps it, because a new name would lose data or break pairing:

- the name inside the app (`app.setName`), under which a Mac keeps the key of the Windows link in its keychain;
- the `FocusFlow-AI` folder and the `FocusFlow` folder made inside a chosen data folder;
- the app ID `dev.focusflow.desktop` and the Mac launch agent `dev.focusflow.desktop.login`;
- the `.focusflow` data file, the `focusflow-tasks` database mark and the export and recovery formats;
- browser storage keys, the device cookie, the `X-FocusFlow-*` headers, the pairing and discovery strings, the certificate names and the seeds of stable record IDs;
- the `<!-- focusflow-ticket: -->` mark in GitHub Issues that NorthStar sent;
- the `FOCUSFLOW_*` environment variables and the launchers' dependency stamps.

The data folder follows the name of the app. See [Data paths](DEVELOPMENT.md#data-paths).

## Shared workspace

An optional HTTPS listener binds to one private IPv4 address selected on the Mac. It checks that the peer belongs to that interface's subnet and that the browser uses the exact address and port. Forwarded requests are refused. A revocable session protects the shared application routes. Administration and external actions stay on the loopback desktop listener. Shared project settings omit the host folder.

The Mac's OpenSSL tool creates a local certificate authority and signs a certificate for the selected IP address. Windows pins that authority. Safari can trust the same authority through an Apple certificate profile shared from the Mac, or use an existing public certificate for the owner's hostname. The TLS server name and HTTP host must agree. The Mac keeps the private keys in its profile. While sharing is on, the `dns-sd` tool of macOS announces the local name of the Mac. It is started again when it ends, and a small shell ends it together with NorthStar, also after a crash.

The Windows desktop app can find a Mac when the owner opens pairing. Discovery gives the local address. Before the Mac grants a session, both computers display a number derived from the Mac's certificate and fresh pairing values. The owner confirms on both computers. The Windows protected store keeps the Mac's certificate and device credential.

A browser pairs through a five-minute, single-use link. The invitation is in the URL fragment and is sent as a same-origin request. Session digests live in the Mac profile outside the database. A verified move binds them to the new copy of the same workspace. Importing, restoring or switching to another database invalidates their access to that history.

The browser caches the app shell and a bundled SQLite runtime. It downloads a checked projection in parts, keeps the confirmed copy and a journal of commands in IndexedDB, and runs the same workspace services in a worker. A save succeeds after the journal transaction completes. A stale browser tab retries against the latest local revision. The Mac replays browser commands with the same record IDs and checks that they still apply. A receipt commits with each result. A disputed command stays local for review while independent commands can continue.

Windows runs the same shared routes against a separate SQLite copy. Each shared write there is also kept as a command in the local `windows_journal` table, in the same transaction, with its record IDs, its time and guards: the state before of each shared record it changed. Windows sends waiting commands in order to the Mac, which replays each through the same path as a browser change and keeps a receipt for its ID. A command whose guards no longer match is turned down and kept on Windows for review; the rest go on. Windows then installs the Mac image and applies its still waiting commands on top. Host paths, credentials and native settings stay outside the shared image. Only a Windows pairing can use the sync endpoints.

A whole Windows image replaces the Mac records only when the owner chooses this Windows PC as the latest. The Mac checks its expected digest and commits the image and a receipt in one transaction. Large images move in checked parts. Windows saves the push before sending it, and after a lost reply asks the Mac for its receipt. A changed database identity stops the usual sync until the owner chooses a copy.

Each question from Windows wakes a sleeping Mac. So the Mac adds `rest` to its answer while nobody uses it, and Windows then waits 5 minutes instead of 5 seconds before it asks again. The Mac keeps counting that PC as connected, and waits longer for its answer to **Sync now**.

The active timer is one database row. Stopping it and recording the activity use one transaction. Only the request that finds the matching active timer can settle it. A timed habit keeps the calendar date on which it started.

## Personal

- Each scoring rule stores its habit plan. Every saved plan also adds a dated plan version, so a past day is judged by the plan it had.
- Repeats follow the local calendar. Monthly repeats keep their day, or the last day of a shorter month. The store catches up missed periods before it answers task requests.
- Logs carry minutes or counts and the rate at the time. Points and logs are written in one transaction.
- Reviews are worked out from saved records when opened; only week notes are stored. `stats.ts` holds the statistics and knows nothing about habits. `insights.ts` turns records into achievements and patterns without reading the clock or the database. Pattern tests use 182 days, keep the newest 56 to confirm, and share one Benjamini-Hochberg correction. `runsOf` is the one rule for runs.
- The AI folder is the only automatic way Personal data leaves the profile, and only as local files in a folder the owner picked. NorthStar writes only inside its own `FocusFlow-AI` folder and never writes to its `ai` subfolder.
- Personal data never goes into a project's note, except the book's note: the project's habits and their hours.

## Projects

- Code and data call a stage a `milestone` and a step a `ticket`.
- `placeOf` works out where a project stands: the first unfinished stage, its steps in order, the first one that can be worked on, and what is waiting. Only the owner finishes a stage.
- A cut step lists its parts in `ticket_ai` and waits for them. It is done with its last part.
- **Step in Today:** `ticket_tasks` links a step to a task. Every task or project transaction applies changes from either side, so the state never depends on which page was open. Only status moves; the task's note is the step's `result`.
- **Habit for a step:** `ticket_habits` is read only. The amount is the sum logged since the link.
- **Step in Later:** `ticket_someday` links a step to an idea. Anything that makes it pointless removes it in the same transaction.
- **The book:** `project_books` holds the answers as JSON, locked once. `project_log` holds what happened since. The service refuses to change locked answers or remove drifts, additions, crossings and reviews. `begin` creates the stages and steps from the path and adds new persona lines. `readAnswers` reads books saved in older forms. `endOf` and `dueOf` work out whether a project is open, waiting for review or closed. Effort is never stored; it is worked out from logged minutes.
- **The trail:** database triggers write every change to a project, stage or step, and every line taken out of a book, into `project_trail` with before and after as JSON. A trigger also sets a step's `started_at`. `archived_at` hides a project; only archived projects can be deleted. `tables.ts` writes projects as CSV for the AI folder.
- **Personas** (`personas`, `persona_traits`) and `ideal_life` belong to no project. A book keeps a line's wording as it was.

## Notes for AI apps

NorthStar calls no model. The interface writes a note from project data in the chosen language.

- A plain conversation needs no folder. A short note goes in the link; a longer one is copied. Only Claude supports a link that fills in a conversation; for ChatGPT the note is copied.
- A note answered in a file gets its own folder outside every profile (see [data paths](DEVELOPMENT.md#data-paths)), so the AI app sees that note and no data. Its id is in `ai_notes`. Notes are removed after use, or after 30 days.
- A code step opens in the project folder, with the note in the link, or in a file when the link would be too long.
- The desktop opens only the fixed Claude and ChatGPT link forms, and only when an installed app handles them. No link sends anything or picks a model.
- `readAnswer` reads JSON or a plain list from the answer, keeps at most seven items and shows the rest as text.

Tables from the earlier in-app AI planning and coding stay in the database, because applied migrations never change. Nothing reads them except `ticket_ai`.

## GitHub

A step is sent as one Issue after the owner has read it, with saved receipts. A lost reply is checked against GitHub before another write. When **All projects** opens, at most every five minutes per step, NorthStar looks for a pull request that closes the Issue. An open one can move the step to Review. A merge into the verified default branch completes the step once the linked Issue is closed. The GitHub sign-in uses the system's protected storage, apart from project data. See [Connecting GitHub](GITHUB_CONNECTION.md).

## Changing the code

Keep product data out of source and fixtures out of startup. Add migrations, never edit applied ones. Run `npm run typecheck` before review. Commands and recovery are in [Development](DEVELOPMENT.md).
