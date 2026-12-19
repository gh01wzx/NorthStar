# NorthStar

NorthStar is a desktop app for Windows and macOS. It keeps your tasks, habits and projects on your own computer. Local use needs no account. [Share from a Mac](docs/USAGE.md#share-this-mac-workspace) to use the same workspace from the Windows desktop app or a browser over HTTPS on your local network.

- **Personal** shows what to do today: tasks, habits, points and rewards. Reviews show what you did by week, month and year.
- **Projects** starts with nine questions that set the direction. Then it shows one small step at a time and keeps a record of the project, called the book.
- **AI** is optional. NorthStar calls no model and needs no API key. It opens the Claude or ChatGPT app you already have, with a note filled in. You press send.

![Today in Personal: each habit shows only its way in until you start, and a finished round turns light blue](docs/images/today.png)

![A project: one small step at a time, with where it may die kept in view](docs/images/project.png)

## Download

Get the latest version from [Releases](https://github.com/gh01wzx/NorthStar/releases).

- **Windows:** `NorthStar-VERSION-x64.exe`. The installer is not signed. If Windows shows "Windows protected your PC", choose **More info**, then **Run anyway**.
- **Mac with Apple silicon:** `NorthStar-VERSION-arm64.dmg`. Drag NorthStar to Applications. The app is not notarized. The first time, open it, then go to **System Settings > Privacy & Security** and choose **Open Anyway**.

## Run from source

Install Git and Node.js 24 (24.12 or later). A Mac needs macOS 13.5 or later.

~~~sh
git clone https://github.com/gh01wzx/NorthStar.git
cd NorthStar
./Start-NorthStar.command      # Mac
.\Start-NorthStar.cmd          # Windows
~~~

You can also double-click the launcher in Finder or File Explorer. The first start installs dependencies and builds the app. The launchers update dependencies when the lockfile changes and rebuild when the inputs or outputs change. The general settings show the build version and source commit.

Closing the window keeps NorthStar running in the Windows tray or the Mac menu bar. Click the icon to open it again. To quit, choose **Quit NorthStar** from the icon's menu, or press Cmd+Q on a Mac. On a Mac you can close the Terminal window or the editor that started NorthStar; the app keeps running.

## Your data

The installed app and the source launcher keep the data in one folder, the same on both computers:

- Mac: `~/Documents/tools data/NorthStar`
- Windows: `Documents\tools data\NorthStar`, in the Documents folder Windows reports

The everyday data sits in that folder directly. Earlier versions kept it in `tools data/FocusFlow/desktop` on a Mac and in `%LOCALAPPDATA%\FocusFlow\desktop` on Windows. The first start of a newer version moves it there, with the review workspaces and the notes for AI apps, and removes the old folders. Electron's own browser data, such as caches, stays out of Documents, in `NorthStar\browser` in the local app data.

NorthStar makes a checked backup once a day. **Settings > Data** opens, moves, exports and imports it. Keep the live data file in a local folder. If macOS syncs Documents through iCloud, choose a local data folder in Settings and put the backup copy where you want it. Paired devices get a working copy after their first download and can use it while the Mac is offline.

To try a change without touching your data, open a separate workspace: `./Start-NorthStar.command --review my-test` (Mac) or `.\Start-NorthStar.cmd --review my-test` (Windows). A new name starts empty.

## More

- [Using NorthStar](docs/USAGE.md)
- [Development, data paths and recovery](docs/DEVELOPMENT.md)
- [Architecture](docs/ARCHITECTURE.md) and [product scope](docs/PRODUCT_BASELINE.md)
- [Connecting GitHub](docs/GITHUB_CONNECTION.md)
