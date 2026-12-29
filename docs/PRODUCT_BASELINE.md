# Product baseline

What NorthStar is, and the decisions it keeps. The owner's latest decisions win over anything older. Their history is in GitHub Issues.

## Product

- A desktop app for one person, on Windows and macOS. Data stays on the computer. No account.
- Runs from source with `Start-NorthStar.cmd` or `Start-NorthStar.command`, or installed from a GitHub release. Both use the same everyday data. `--review NAME` opens a separate workspace that starts empty.
- Easy every day: it opens fast, shows the next thing to do, and shows details only when asked.
- Personal opens on Today. Projects opens on the one step in front of each project.
- The source is public. Personal data and credentials stay private.
- The interface is in English and Simplified Chinese. Source and docs are in English. What the user types keeps its language.

## Interface design

These choices follow what people tend to like across cultures. The effects are small, so clarity always wins.

- **One set of styles.** Text sizes, weights, colors, spacing, corners and shadows each come from one short scale. All windows look and move alike, and so do all switches.
- **System fonts.** San Francisco and PingFang on a Mac, Segoe UI and Microsoft YaHei UI on Windows. The app carries no font. Wide spacing and capitals are for small English labels only.
- **Rounded shapes.** Surfaces share one corner scale. Icons have rounded line ends, one line width, and one meaning each.
- **Easy to read.** Clear contrast (at least 4.5:1 for all text), steady alignment, familiar patterns. Card titles are short and in normal case.
- **Simple first.** A page opens with one sentence and at most three numbers; the rest opens on request. Statistics decide what is worth saying and stay out of sight.
- **Calm Today.** Today shows only what helps now. Management tools live where they are used, such as the task editor.
- **Name and icon.** The app is NorthStar. Its icon is a faceted indigo four-point star on light glass, with no text.
- **Colors.** Blue and violet are the brand. Avoid dark yellow, olive and brown. Warnings use a clean red-orange. Light and dark themes change colors only, never sizes or places.
- **Window.** The page reaches the top edge, under the system window buttons. Scrollbars are thin and rounded. Soft gradient washes mark the sidebar, panels and window headers, in moderation.
- **Natural motion.** Animations are short and ease like real objects. What opens with one closes with one, and one page fades into the next. With reduced motion, from the system or from Settings, every change shows its result at once.
- **Buttons.** One colored button for the main action, white buttons for the rest, round icons at the end of a row. Red only confirms a deletion. Page buttons sit top right; card and window buttons bottom right, main one last; delete bottom left; add is the last line of a list; edit is at the end of a row. The button of a single message stands under it, in the middle.
- **In the middle or at the edge.** What the app says stands in the middle: window titles, questions, messages, empty lists, and the answers when they are looked over. What the owner fills in or looks through keeps one left edge: fields, lists, tables. Pages of Personal have one middle axis with the title on it; page titles in Projects stay top left.
- **Saving is quiet.** Saving never greys out the page or takes the cursor away. Controls that wait keep their look; when it takes a while, the button that was pressed shows it.
- **The keyboard keeps its place.** After every action it stays where it was, or goes to the next card, to what opened a window, or to the title of a new page. Each thing to do has one control. In a contrast theme of the system, what is chosen and how far things are still show.
- **Good endings.** Finishing something gets a small, quiet moment. The day and the week end with a short review.

## Personal

- Quick dated one-off tasks that stay open, with their date, until done or cancelled.
- Repeating tasks: daily, weekly, monthly, quarterly or yearly. A missed period is recorded once; missed occurrences do not pile up.
- Habits with a plan: cue, time, place, way in, pairing, identity and a daily goal. The way in is the first small move that starts the habit, so small it needs no decision, and it is required.
- **One card each.** On Today every habit and task is a card in a row of its own, never a grid of squares: the ring on the left, the name and its lines in the middle, the star and one button on the right. The day so far and the next way in stand above them, and what is done once a day at the end. The owner drags the cards into an order, which stays from day to day and is the same on every device. The first quick amount of a count is always one.
- **Low cost first.** Each day a habit shows only its way in: no amounts, steps, chain or goal. Once something is logged, the steps toward the goal show. A finished round brings the way in back with the rounds done so far, in light blue. There is never a target for how many rounds.
- **Points count what was done.** Reaching the goal and each round past it add a small bonus. Days in a row are shown and never multiply points, so a point keeps its worth.
- Reviews by day, week, month and year lead with what was achieved and never shame a bad day. Showing up, keeping up and reaching the goal are separate; below the goal is not "not done". A change is named only when it is more than chance. No review claims a cause.
- AI analysis happens outside NorthStar. NorthStar only writes files to a folder the owner picks, off by default. One **Ask AI** button in Reviews opens the owner's AI app there. There is no other AI in Personal.
- Simple reminders: at a habit's planned time until it is checked in, and one evening note for habits still open.

## Projects

Projects is project management for people. AI helps, and code is one kind of project. Success is the right direction times enough effort: Personal is for effort, a project is for direction. A project starts with questions that make it hard to fail, then answers one question: which small step now?

- **Nine questions, in order:** the goal; the path, the goal taken apart into stages, with its steps; what is expected, as cause, effect and a number; where it may die; who would do it with ease, and what they do; whether it helps the ideal life; what is lost; what there is and what is missing, where each missing thing names the step that solves it; who else needs to do something for it to succeed, and why they would want to. One question on screen at a time. Only the goal, the path and one way to fail are required.
- **A look over, then a reminder.** Before the lock, every answer shows on one page and each can be changed. After the lock, the project says plainly that all of it is a guess about how things are, and only doing it will tell. The reasons of others are a guess too, judged at the end beside what they did.
- **Expectations are locked at the start.** Answers can be added to, never changed. Only the linked habits can change.
- **Guesses are judged only at the end,** beside the number that was seen.
- **A persona is a name and what they do.** Lines come from the questions, from the way, and from guesses that came true (marked as seen to work). They outlive projects. A project keeps at most five in sight. Lines are set aside, never deleted.
- **The ideal life is a blank page,** shown beside its question.
- **What the owner holds on to stays in sight** on the project page: what the persona does, and below it what happens otherwise. After a drift, the owner names one small step that puts it right, and it goes first.
- **Avoid losses you cannot afford,** not every failure. Judge a decision apart from its result. Under 60% of the planned time, the direction counts as untested.
- **A stage is a thing one can point at.** The results of its small steps, done in order, make it. A stage stands on its own or belongs to another one it is a part of, like a script in the sound. Together the stages are 100% of the goal; the path asks for what is left out. A part comes before the stage it belongs to, so there is still one order to do them in.
- **One way, one stage, one step.** Questions ask for things one can point at: a verb, a number, a time.
- **A record, with few words on screen.** Drifts, results, crossings and the review form one book. Judgements cannot be deleted.

How projects work:

- Project > Stage > Step (milestone and ticket in code and data). A step can be cut into smaller steps, without unlimited nesting.
- One stage at a time. Later stages are hidden, never locked; the whole path is one click away.
- A stage ends when the owner has what it is named after. It ends at a crossing of three questions: is it there, did you do what your persona does, and go on, change direction, make it smaller or stop, with one fact.
- A step says what to do, the first move, when it is done and what came out. Over 30 minutes asks to be cut. Progress counts the current stage only.
- Finishing brings the next step forward at once. An idea can be saved for a later stage.
- Status, waiting and order live in the step's window and the whole path, not on the page. Code and GitHub show only in a project about code.
- **Enough is kept to analyze projects later, without asking more:** every change to a project, its stages and steps, and every line taken out, with its time; when a step began. A project is archived with its record, or, when it was an experiment, deleted for good after typing a word. A deletion reaches the other devices, but never takes work done there meanwhile. After 14 quiet days a project asks once whether it goes on. The AI folder has every project as tables.
- Projects and Personal connect only by hand: a step into Today, a stage into Later, an idea into a project, a habit giving its time to a project or carrying a step. A step and its task share status and note.

## AI and GitHub

NorthStar is not an AI app. It uses no API and no key. It hands a note to the AI desktop app the owner already has, and reads back text.

1. The owner starts everything with a click and presses send in the AI app, where the model and limits are chosen.
2. Everything works without AI. In a project, AI only looks things up, with sources, and points at up to three gaps, after the owner has written something. It never writes an answer, proposes a path, or changes or deletes anything. The owner ticks what to keep.
3. A plain conversation is the default, because it leaves nothing behind. A folder is for projects about code.
4. **Let AI do it** opens the owner's app in the project folder with a code step filled in. The repository's own rules apply.
5. A step reaches GitHub only when the owner sends it after reading its full text.
6. Only a merged pull request makes a GitHub step Done. Other steps are Done when the owner says so.
7. A note holds one project. Of Personal, only the book's note holds anything: the project's habits and hours per week.

NorthStar never presses send, drives another app's window, starts the next step by itself, or uses a subscription in the background.

## Delivery

- GitHub releases: an unsigned Windows x64 installer and an Apple silicon disk image. No signing, notarization or automatic updates. Running from source stays supported.
- Each launcher rebuilds only when the source changed and opens the everyday profile.
- Existing data keeps checked migration backups and a way to restore to a new path.
- One Mac can share its workspace with the owner's paired Windows app or browsers over HTTPS on the local network. The Mac supplies the calendar and keeps the confirmed database. After the first checked download, Windows and browsers can read and save locally and sync on reconnect. Both versions are kept when a change needs review.
- Host management, native integrations and reminders stay on the Mac for a shared workspace.
- Out of scope: native mobile builds, remote notifications, cloud sync, in-app accounts, more than one user, unattended runs, merges or deploys, complex calendars and unlimited nesting.

## Done means

- Personal works across days and restarts: repeating tasks reset correctly, one-off tasks stay open and data persists.
- A project can be thought through, locked, worked on, decided at its crossings and looked back on, with or without AI.
- NorthStar can improve itself: a step goes to GitHub and to the owner's AI app, and is Done after its merge is seen.
