# Architecture

FocusFlow runs a React renderer, a loopback HTTP service and SQLite on the same computer. Electron selects the data profile before opening the service. The browser development entry uses the same service. The renderer receives state and submits checked requests through typed clients. Besides React, the renderer may use only the Motion animation library; the Inter interface font is copied from its package at build time and served by the local service.

## Code map

| Area | Entry points |
| --- | --- |
| Desktop and startup readiness | [Desktop entry](../src/desktop/main.ts), [tray](../src/desktop/tray.ts), [profile selection](../src/runtime/profile.ts), [startup checks](../src/runtime/startup.ts) |
| UI | [Workspace shell](../public/workspace/WorkspaceShell.tsx), [Personal](../public/today/TodayApp.tsx), [Projects](../public/projects/ProjectsApp.tsx) |
| Requests and composition | [Client modules](../src/client), [HTTP checks](../src/http/request.ts), [workspace service](../src/workspace/server.ts), [store composition](../src/workspace/store.ts) |
| Personal tasks, recurrence and points | [Tasks](../src/tasks), [calendar rules](../src/shared/calendar.ts), [habit rules](../src/shared/habits.ts) |
| Ideas for later, goals and long-term history | [ideas](../src/tasks/someday.ts), [goals](../src/tasks/goals.ts), [history marks](../src/shared/history.ts) |
| Reviews and statistics | [Review rules](../src/shared/insights.ts), [periods](../src/shared/periods.ts), [statistics](../src/shared/stats.ts), [review data](../src/tasks/insights.ts), [wording](../public/today/review-text.ts) |
| Files for AI tools | [Folder](../src/workspace/ai-folder.ts), [instructions and reports](../public/workspace/ai-texts.ts) |
| Backups, export, start at login and reminders | [Data care](../src/workspace/care.ts), [export](../src/database/export.ts), [reminder checks](../public/workspace/useReminders.ts) |
| Projects, the step in front, and links to Personal | [Projects](../src/projects), [the path](../src/shared/path.ts), [steps in Today](../src/projects/today.ts), [habits that carry a step](../src/projects/habits.ts), [the book](../src/projects/book.ts) and [its rules](../src/shared/book.ts) |
| Notes for an AI app | [Links and answers](../src/shared/notes.ts), [note folders](../src/workspace/notes.ts), [rows and cutting](../src/projects/split.ts), [wording](../public/projects/note-text.ts) |
| GitHub and linked work | [GitHub](../src/github), [publication](../src/publication), [comparison](../src/sync) |
| Database and recovery | [Database](../src/database), [recovery instructions](DEVELOPMENT.md#backup-and-recovery) |

## State and boundaries

UI components own drafts and visual state. A few Personal conveniences live only in the browser: the running timer, whether today was closed, the reviewed week and month, the last view of Reviews, folded cards and the AI app chosen last ([local state](../public/today/local-state.ts)); saved tasks, logs and focus are the record. Controllers load, save and reconcile through local clients. The HTTP service checks request origin, input and scope before calling domain services. Services own business rules and use typed repositories for SQL. Workspace composition passes one transaction into operations that must commit together.

The desktop confirms app readiness only after the renderer has loaded usable task data. Personal also waits up to two seconds for points, so the first screen does not shift after the window opens. Closing the window hides it to the tray or menu bar; Quit from the tray menu shuts the app down. Automated previews skip the tray and close normally. A blank window or stalled startup has a bounded failure path. Shutdown stops transport and owned services and drains accepted handlers before closing SQLite. The local service makes verified snapshots once a day or at quit, and serializes backups, exports and imports. An import is staged beside the data file and applied at the next start, before the database opens. For reminders it decides which habits are due; the renderer writes the text in the chosen language and the desktop shows it from the tray. A start at login passes `--background`, which keeps the window hidden after readiness. Everyday and review launches use separate directories. The everyday profile may keep its data folder elsewhere: moving makes a verified copy, keeps replaced data as a backup file and restarts the app on the new folder. Fresh databases start without example tasks.

Each Personal scoring rule also stores its habit plan: cue, time, place, two-minute version, pairing and identity, plus optional check-in and maintain amounts on the way to the target. A goal bonus is an earned entry with no minutes and no rate. Personal recurrence follows the local calendar. Month-based schedules (repeating tasks only) keep the day of month they start on, falling on the last day of shorter months. The store catches up missed periods before servicing task requests. Logging and points are transactional. Accumulated logs carry a minutes or count unit and their original rate. The legacy minutes quantity field stores either unit; an appended migration preserves existing minute logs. Repeated tasks and habits share this logging behavior, with separate category progress. History uses dated entries and original scoring rates, including when a duration log is corrected. Personal data never enters a project's note.

Every saved plan also appends a dated plan version, so history and reviews judge a day by the plan it had. Versions older than this table are recovered once, read-only, from local backups and marked as recovered. Entries may store when an activity started and ended; without them a start is worked out from the saved time and used only when it is plausible.

Reviews are computed from saved records when they are opened; only week notes are stored. (Migration 34 also made `personal_experiments`, which nothing uses now; applied migrations stay as they are.) `stats.ts` holds exact tests, ranges and the correction for many tests, and knows nothing about habits. `insights.ts` turns records into achievements, comparisons and patterns without reading the clock or the database; `periods.ts` builds the two views of Reviews on it, data that was counted (today included) and analysis of days that are over. The service keeps the records it read until something is saved, so moving between periods reads nothing again. A run has one rule, `runsOf`, for a habit's card and for the longest run. Pattern tests use 182 days, keep the newest 56 aside to confirm what the earlier days suggest, and share one Benjamini-Hochberg correction. Wording stays in the renderer. The screen shows one sentence and opens details on request; counts, ranges and test results go into the monthly report of the AI folder.

The AI folder is the one automatic place where Personal data leaves the profile, and only as local files after the owner picks a folder. FocusFlow writes only inside a `FocusFlow-AI` folder it marked as its own, refuses links and folders with other files, and never writes to its `ai` subfolder. It reads back one analysis file per month and shows it as plain text.

Projects calls a milestone a stage and a ticket a step; code and data keep the older names. `placeOf` derives where a project stands from saved data: the first stage without `finished_at`, its steps in order without those that were cut, the first one that can be worked on, and what is waiting. A stage is finished only by the owner. A cut step keeps the list of its parts in `ticket_ai` and waits for them through prerequisites; it is done with the last part and open again with one of them, level by level, in the same write.

A step put into Today makes a task and a link (`ticket_tasks`), which remembers the step's status before and the task status it last followed. Inside every task or project transaction the store applies what changed on either side since then, so no state depends on which page was open. Only the status moves between them. A habit that carries a step (`ticket_habits`) is read, never written: the amount is the sum of what was logged for it since the link, and Today names the step only while its stage is the current one. Project views carry these amounts for the owner's eyes.

The book of a project is `project_books` (the answers as JSON, locked once) and `project_log` (what happened since, in order). The service refuses to change locked answers and to remove signs, additions, crossings and reviews; only the linked habit may change. Adding a crossing finishes its stage unless the decision is to stop, and adding a sign inserts its answer as the first step, in the same write. `endOf` and `dueOf` derive from the log whether a project is open, waits for its review or is closed, and whether the day written down has come. Effort is never stored: it is the minutes logged for the linked habit between the lock and the review, for habits of steps between the link and `done_at`, and the minutes noted with a line.

## Notes for an AI app

FocusFlow calls no model. The renderer writes a note in the chosen language from project data; only the note of the whole book adds the project's effort. A note that is answered in a file is a folder of its own outside every profile (`FocusFlow-notes` beside the profile root), so the AI app that opens it sees that note and no data; its id is in `ai_notes`. The answer is read from a plain file there of limited size, from the clipboard after a click, or pasted. `readAnswer` takes JSON anywhere in the text or a plain list, keeps at most seven entries and returns the rest as text. What the owner ticks becomes rows still to be saved or lines of the log.

An ordinary conversation needs no folder: a short note is in the link, a longer one is copied and the link opens an empty conversation. Only Claude documents such a link; for ChatGPT the note is copied. Notes are removed after use, and after 30 days otherwise.

A code step is handed over in the project's folder, with the note inside the link, or as a file the link names when it would be too long for the system. The service builds links from a fixed form for Claude and ChatGPT; the desktop opens only these forms, and only when an installed app answers to them. No link sends anything by itself or can choose a model. Where no app opens, the note is copied.

Tables of the earlier in-app planning, coding, approval and preview stay in the database, because applied migrations stay as they are. Nothing reads them, apart from the list of a step's parts in `ticket_ai`.

## GitHub

A step is sent as one Issue after the owner saw its text, with saved operation receipts. A lost reply is reconciled against remote evidence before another write. When All projects opens, at most every five minutes for a step, FocusFlow looks for a pull request whose text closes the Issue. An open one moves the step to Review and is not kept, because anyone can open one; a merged one is linked and makes the step Done. GitHub credentials use desktop OS-protected storage, separate from project records.

## Making changes

Keep product data out of source and fixtures out of startup. Retain supported migrations and recovery. Run static boundaries and type checking before review. Use the [development guide](DEVELOPMENT.md) for launch and recovery commands and the PR for exact verification evidence.
