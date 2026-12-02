# FocusFlow

FocusFlow is a local Windows and macOS app for personal tasks, habits and project work. Use it without an account. A project begins with eight questions that find its direction, then shows one small step at a time and keeps a book of it. What you learn becomes lines of a persona that your next project starts with. To look something up, hand a note to the Claude or ChatGPT app you already have.

## Download

Get the latest version from [Releases](https://github.com/gh01wzx/focusflow/releases):

- **Windows:** `FocusFlow-VERSION-x64.exe`. The installer is not signed, so Windows may show "Windows protected your PC": choose **More info**, then **Run anyway**.
- **Mac with Apple silicon:** `FocusFlow-VERSION-arm64.dmg`. Drag FocusFlow to Applications. The app is not notarized, so the first time, open it, then go to **System Settings > Privacy & Security** and choose **Open Anyway**.

The installed app and the source launcher use the same everyday data.

## Run from source

Install Git and Node.js 24.12 or a later 24.x version with npm. On Windows, double-click `Start-FocusFlow.cmd` or run this from the checkout.

~~~powershell
.\Start-FocusFlow.cmd
~~~

On a MacBook, use macOS 13.5 or later and the Node.js build for your Mac (Apple silicon or Intel). In Terminal:

~~~sh
git clone https://github.com/gh01wzx/focusflow.git
cd focusflow
./Start-FocusFlow.command
~~~

After cloning, you can also double-click `Start-FocusFlow.command` in Finder. The first launch downloads the pinned dependencies and builds the app. Later launches rebuild only when the source or dependencies changed, so they open faster. The Mac launcher refreshes dependencies when the lockfile changes. On Windows, run `npm ci` if dependencies change after a Git update.

Closing the window keeps FocusFlow running in the Windows notification area or the Mac menu bar. Click the tray icon, or open the launcher again, to bring the window back. To end FocusFlow, choose **Quit FocusFlow** from the tray icon's menu, or press Cmd+Q on a Mac. The launcher window closes once the app opens on Windows; on a Mac the launcher opens FocusFlow through macOS, so closing the Terminal window or the editor that ran it keeps FocusFlow running. Review workspaces opened with `--review` keep their launcher window open.

Everyday data stays outside the checkout, in `~/Documents/tools data/FocusFlow/desktop` on Mac and `%LOCALAPPDATA%\FocusFlow\desktop` on Windows. On a Mac the folder is named after the app, and backups and notes for AI apps are in it too. New profiles start empty. **Settings > Data** opens, moves, exports or imports your data file.

Personal opens on **Today**. Add a one-off task, a repeating task or a habit, track points and redeem your own rewards. Keep planned tasks and undated ideas in **Later** and set up to three **Goals** each quarter. **Reviews** shows what you achieved by month and year. FocusFlow backs up your data once a day and can export it as JSON or CSV. In **Projects**, answer what you will do, how you get there, what you expect and where it may die, lock it, and do the one small step in front of you while what you hold on to stays in sight. Decide at every crossing, and look back at the end. A step can go into Today, a stage into Later, and a habit can give its time to a project.

To try a change with separate data, run `./Start-FocusFlow.command --review my-review` on Mac or `.\Start-FocusFlow.cmd --review my-review` on Windows. A new review workspace starts empty. Opening the same name with the same database format retains its changes.

## Your AI app and GitHub

FocusFlow needs no API key and calls no model. It opens the Claude or ChatGPT app on your computer with a note filled in; you choose the model there and press send. For a project about code, link a repository in the project's settings to send a step to GitHub. In **Settings**, choose English or Simplified Chinese, the startup workspace and the interface size.

FocusFlow keeps its task database on this computer. A note goes to an AI app, and a step to GitHub, only when you choose it, and you can read the text first. **Settings > Data** can also write your records to a folder you choose, for an AI tool you run yourself; this is off by default.

## More information

- [Using FocusFlow](docs/USAGE.md)
- [Development, data locations and recovery](docs/DEVELOPMENT.md)
- [Architecture](docs/ARCHITECTURE.md) and [product scope](docs/PRODUCT_BASELINE.md)
- [Windows acceptance](https://github.com/gh01wzx/focusflow/issues/68) and [AI and habits follow-up](https://github.com/gh01wzx/focusflow/issues/108)
