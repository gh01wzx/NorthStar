# Product baseline

Source: the owner's Personal & Projects Tracker brief v0.1 and later approvals. The latest owner decisions override the earlier brief, including the personal-use delivery scope below.

## Product

- Windows first with macOS source support, personal use, single user, local data, no Tracker account.
- Run from source with Start-FocusFlow.cmd on Windows or Start-FocusFlow.command on macOS. Personal data uses a stable profile; --review NAME opens a separate workspace that starts empty.
- Low effort daily use: open easily, show the next action, reveal detail when needed.
- Personal opens Today. Projects opens with the one step in front of each project.
- Source and published development records are public; personal data and credentials remain private.
- The interface supports English and Simplified Chinese. Source and docs use English. User-entered data keeps its language.

## Interface design

These choices follow findings about what people tend to prefer across cultures. The effects are modest averages, so they guide choices and never outrank clarity.

- **Curves over sharp corners.** Surfaces use the shared corner scale, with smooth (squircle) corners where the browser supports them. Icons use rounded line ends; sharp text symbols are not used as icons.
- **Easy to read.** Clear contrast, consistent alignment and familiar patterns. Text meets WCAG AA contrast (4.5:1 for small text). Card titles are short, in normal case and darker than row details.
- **Simple first.** Every page opens with one sentence and at most three numbers; the rest opens on request. Keep functions, show less: statistics decide what is worth saying and stay out of sight (owner decision, 2026-11-30).
- **Moderate complexity.** Today shows only what helps now. Before adding anything to Today, check that it does not make the page busier; management tools belong where they are used, such as the task editor.
- **Colors.** Blue and violet carry the brand. Avoid dark yellow, olive and brown, which people widely dislike; warnings use a clean red-orange.
- **Natural motion.** Animations ease like physical objects (springs or eased curves), never move at a constant speed, and respect reduced motion.
- **Three buttons, five places.** One colored button for what a screen is for, white buttons for the rest, round icons at the end of a row; red only confirms a deletion. A page's buttons are at its top right, a card's or window's at its bottom right with the main one last, deleting is at the bottom left, adding is the last line of a list, and editing a row is at its end (owner decision, 2026-12-01).
- **Good peaks and endings.** Finishing something gets a small, quiet moment, and the day and week end with a short review.

## Personal

- Quick dated temporary tasks, completion/cancellation and basic history.
- Pending temporary tasks remain visible until resolved and retain their planned dates.
- Daily and weekly recurrence; repeating tasks can also repeat monthly, quarterly or yearly.
- Missed recurring periods remain recorded without accumulating overdue instances.
- Recurrence editing, timezone and week-boundary defaults need explicit design/tests.
- Day, week, month and year reviews lead with what was achieved and never shame a bad day. Showing up, maintaining and reaching the goal are separate; below the goal is not "not done". A change is named only when it is more than chance, and no review claims a cause (owner decision, 2026-11-30).
- Analysis by AI happens outside FocusFlow: it only writes files to a folder the owner picks, off by default (owner decision, 2026-11-30). One **Ask AI** button in Reviews opens the owner's AI app there; there is no AI anywhere else in Personal (owner decision, 2026-12-01).

## Projects

Projects is project management for people; AI helps, and code is one kind of project (owner decision, 2026-12-01). Success is the right direction times enough effort: Personal is for effort, a project is for direction. No direction is known to be right ahead, so a project begins with questions that make it hard to fail, and then answers one question: which small step now?

- **Eight questions, in this order** (owner decision, 2026-12-02): the goal; the path, backwards, with its steps; what is expected, as cause, effect and a number; where it may die; who would do it with ease, and what they do; whether it helps towards the ideal life; what is lost; what there is and what is missing, where each missing thing names the step that solves it. One on the screen at a time; only the goal, the path and one way to fail are needed. A question names what it refers to and can be answered before the work begins.
- **Guesses are judged at the end only,** beside the number that was seen. A crossing does not ask about them (owner decision, 2026-12-02). One time proves nothing; several projects become the owner's own experience.
- **A persona is a name and what they do, in one.** The lines are collected across projects and outlive them: from the questions, from what is found on the way, and from guesses that came true, which are marked as seen to work. A project holds on to at most five. Lines are set aside, not deleted. They are not tied to the identities of habits for now (owner decision, 2026-12-02).
- **The ideal life is a blank page** for now, shown beside its question (owner decision, 2026-12-02).
- **Expectations are locked at the start.** Answers may be added to, never changed. Only the habits that give their time may change, because they are links.
- **What the owner holds on to is always in sight** on the project's page, and only there, so that the work does not drift: first what the persona does, below it what happens otherwise, without alarm colors. After a drift, the owner names one small step that puts it right, and it comes in front. More ways to fail may be added on the way.
- **Avoid a loss you cannot afford,** not every failure. Judge a decision apart from its result. When less than 60% of the planned time was given, the direction counts as untested.
- **Stages are in a line, not a loop.** A personal work such as a text cannot be released as a smallest product, but how to find out before it is finished is asked. The path is written backwards, from the end down to what can begin today, and saved in the order it is done in.
- **Linear and concrete.** One way, one stage, one step. Questions and examples ask for things one can point at: a verb, a number, a time (owner feedback, 2026-12-01).
- **A record, and few words on the screen.** Drifts, lines after a step, crossings and the review make one book. Judgements cannot be deleted.

- Project > Stage > Step (milestone and ticket in code and data). A step can be cut into smaller ones; no unlimited nesting.
- Stages are in order and one is worked on at a time. Later stages and their steps stay out of sight, because seeing everything is pressure. They are hidden, never locked: the whole path is one click away.
- A stage begins with its first steps and is over when the owner has what it is named after, not when its steps run out. It ends at a crossing of three questions: is it there, did you do what your persona does, and with which fact do you go on, change direction, make it smaller, or stop.
- A step says what to do, the first move, when it is done and what came out of it; more than 30 minutes asks to be cut. The steps of the current stage are numbers one can switch between, so that a whole stage can be prepared at once (owner feedback, 2026-12-01). Progress counts the current stage only.
- Finishing brings the next step forward at once. An idea can be noted for a later stage and shows up when it comes.
- Status, waiting and order are in the step's window and the whole path, not on the page. Settings open in a window. Code and GitHub show only in a project about code.
- **Enough is kept to analyze projects later, without asking more** (owner decision, 2026-12-03): every change of a project, its stages and steps, and every line taken out, with its time; when a step was begun; projects are archived, and only an archived one can be deleted; after 14 quiet days a project asks once whether it goes on, and stopping leads to the review; the AI folder has every project as tables.
- Projects and Personal connect by hand: a step can be put into Today, a stage into Later where each step gets a day, an idea for later can become a project, and a habit can give its time to a project or carry a step. A step and the task made from it share their status and their note; a habit lends its logged amount. Nothing else moves between them.

## AI and GitHub

FocusFlow is not an AI app. It uses no API and no key: it hands a note to the AI desktop app the owner already pays for, and reads back text (owner decision, 2026-12-01). This replaced the in-app planning, coding runs, previews and reviews of earlier versions.

1. The owner starts everything with a click and presses send in the AI app, where the model, effort, permissions and limits are chosen.
2. Everything works without AI. In a project it only looks things up, with sources, and points at gaps, at most three, after the owner wrote something. It never writes an answer, proposes a path, changes or deletes. The owner ticks what to keep.
   An ordinary conversation is the default, because it leaves nothing to clean up; a folder is for projects about code. The whole book can be handed over for an analysis, which comes back as text.
3. **Let AI do it** is for code steps: the owner's app opens in the project folder with the step filled in. Branches, checks and pull requests follow the repository's own rules.
4. A step reaches GitHub only when the owner sends that step and has seen its full text.
5. Only an observed PR merge makes a step on GitHub Done. Other steps are Done when the owner says so.
6. Notes hold one project. Of Personal, only the note of the whole book has anything: the habit the owner chose for the project and the project's hours per week. Answers are text: what cannot be read is shown and never acted on.

Never press send for the owner, drive another app's window, start the next step automatically or use a subscription in the background.

## Personal-use delivery and quality

The target is a useful local tool for the owner. GitHub releases provide an unsigned Windows x64 installer and an Apple silicon disk image (owner decision, 2026-11-28). Code signing, notarization, update feeds, automatic updates and installer rollback are outside scope. Running from source stays supported.

Each platform launcher builds the source when it changed since the last successful build and opens the fixed personal profile. Named review workspaces are separate and start empty. Existing personal data retains verified migration snapshots and separate-path recovery; these remain necessary for personal use.

The owner requested implementation first and unified manual acceptance later. Local test suites may run (owner decision, 2026-11-22); live model trials stay off. Keep source, Issues/PRs and concise usage/architecture docs readable, and distinguish source delivery from verified behavior.

## MVP acceptance

- Personal works across days and restarts: recurring instances reset correctly, temporary tasks remain pending and data persists.
- A project can be thought through, locked, advanced, decided at its crossings and looked back on, with or without AI.
- FocusFlow improves itself: a step is sent to GitHub, handed to the owner's AI app, and Done after its merge is observed. Reopening the same personal profile retains tasks.

Mobile/cloud sync, Tracker accounts, multiple users, unattended execution/merge/deploy, complex calendars and unlimited nesting are out of scope. Simple habit reminders from the tray are in scope (owner decision, 2026-11-22): at a habit's planned time until it is checked in, and one evening note for habits still open.
