# Product baseline

Source: the owner's Personal & Projects Tracker brief v0.1 and later approvals. The latest owner decisions override the earlier brief, including the personal-use delivery scope below.

## Product

- Windows first with macOS source support, personal use, single user, local data, no Tracker account.
- Run from source with Start-FocusFlow.cmd on Windows or Start-FocusFlow.command on macOS. Personal data uses a stable profile; --review NAME opens a separate workspace that starts empty.
- Low effort daily use: open easily, show the next action, reveal detail when needed.
- Personal opens Today. Projects opens an action center with Review, work in progress and the next eligible Ticket.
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

- Project > Milestone > Ticket; checklists/acceptance criteria, no unlimited nesting.
- Ticket fields: title, description, status, acceptance criteria, milestone, work type (anything or code) and optional dependencies.
- States: Backlog, In Progress, Review, Done. Blocked is an independent notice: unfinished prerequisites link to their tickets; a manual reason can be added and cleared explicitly. Only unblocked Backlog work is eligible to start.
- Tickets that are not code have no GitHub or coding controls.
- Projects and Personal connect by hand only: a ticket can be put into Today, and an idea can become a project. A ticket and the task made from it share their status and nothing else (owner decision, 2026-12-01).
- Full hierarchy and Kanban remain available behind the simpler action center.

## AI and GitHub

FocusFlow is not an AI app. It uses no API and no key: it hands a note to the AI desktop app the owner already pays for, and reads back text (owner decision, 2026-12-01). This replaced the in-app planning, coding runs, previews and reviews of earlier versions.

1. The owner starts everything with a click and presses send in the AI app, where the model, effort, permissions and limits are chosen.
2. **Split** is the main use, for any project. The AI asks at most three questions and suggests at most seven short tickets that can start now. The owner chooses which to add. AI can only add; it never changes or deletes.
3. **Let AI do it** is for code tickets: the owner's app opens in the project folder with the ticket filled in. Branches, checks and pull requests follow the repository's own rules.
4. A ticket reaches GitHub only when the owner sends that ticket and has seen its full text.
5. Only an observed PR merge makes a ticket on GitHub Done. Other tickets are Done when the owner says so.
6. Notes hold one project and nothing of Personal. Answers are text: what cannot be read is shown and never acted on.

Never press send for the owner, drive another app's window, start the next ticket automatically or use a subscription in the background.

## Personal-use delivery and quality

The target is a useful local tool for the owner. GitHub releases provide an unsigned Windows x64 installer and an Apple silicon disk image (owner decision, 2026-11-28). Code signing, notarization, update feeds, automatic updates and installer rollback are outside scope. Running from source stays supported.

Each platform launcher builds the source when it changed since the last successful build and opens the fixed personal profile. Named review workspaces are separate and start empty. Existing personal data retains verified migration snapshots and separate-path recovery; these remain necessary for personal use.

The owner requested implementation first and unified manual acceptance later. Local test suites may run (owner decision, 2026-11-22); live model trials stay off. Keep source, Issues/PRs and concise usage/architecture docs readable, and distinguish source delivery from verified behavior.

## MVP acceptance

- Personal works across days and restarts: recurring instances reset correctly, temporary tasks remain pending and data persists.
- A project can be split, advanced and completed through the action center and Today.
- FocusFlow improves itself: a ticket is sent to GitHub, handed to the owner's AI app, and Done after its merge is observed. Reopening the same personal profile retains tasks.

Mobile/cloud sync, Tracker accounts, multiple users, unattended execution/merge/deploy, complex calendars and unlimited nesting are out of scope. Simple habit reminders from the tray are in scope (owner decision, 2026-11-22): at a habit's planned time until it is checked in, and one evening note for habits still open.
