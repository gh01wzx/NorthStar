# Connecting GitHub

A project about code can link a GitHub repository. FocusFlow then does two things, each only when you choose it:

- It sends one step as an Issue, after you have read its full text.
- It watches for a pull request that closes that Issue. It marks the step Done once the pull request has merged into the verified default branch and the Issue is closed.

FocusFlow never pushes code, opens a pull request or merges. You and your AI app do that with your own Git access.

## Ways to sign in

| Way | What you do | Choice |
| --- | --- | --- |
| GitHub App with device flow | Register your own App, then approve it with a code at GitHub. No secret is stored in FocusFlow. | Recommended |
| Fine-grained personal access token | Create a token for one repository and paste it. You renew and revoke it yourself. | Alternative |
| OAuth App | Needs broad repository access. | Not supported |

Permissions needed:

- Connect: Repository **Metadata** (read).
- Send a step: **Issues** (read and write).
- Follow its pull request: **Pull requests** (read).

FocusFlow never asks for more than you granted.

## Set it up

Try it first in a separate workspace: `./Start-FocusFlow.command --review github` (Mac) or `.\Start-FocusFlow.cmd --review github` (Windows).

1. In GitHub's App settings, register an App you own. Turn on **Device Flow** and give it the permissions above. Install it on the repositories you want.
2. In FocusFlow, open a project, choose **Settings**, turn on **This project is about code**, open **Code and GitHub** and choose **Connection settings**.
3. Paste the App's client ID and choose **Authorize GitHub**. Open the GitHub page, enter the code shown, check the App and its permissions, and approve.
4. Back in FocusFlow, pick the repository (or type `owner/name`), check its name and whether it is public or private, tick the confirmation and choose **Connect repository**.

For a token instead: in **Connection settings**, follow the link to create a fine-grained token for that one repository, paste it and confirm.

**Disconnect** removes the saved sign-in and keeps the project's link, so you can connect again.

## How the sign-in is stored

The sign-in is encrypted with Electron's safeStorage: the Mac Keychain or Windows DPAPI. Only the encrypted bytes are saved, in `github/connection.bin` in the profile, apart from your task data. The interface never receives the token. Without system encryption, FocusFlow refuses to connect rather than save plain text. On a Mac, allow Keychain access when asked.

The encryption keeps other users of the computer from reading the saved file. It does not protect against programs running as you. While FocusFlow runs, its local service accepts requests from any program on this computer, whichever user started it. Such a program can ask FocusFlow to act on GitHub with your sign-in, within the permissions you granted.

A GitHub App sign-in renews itself. If access is revoked or renewal fails, sign in again. The browser-only version cannot connect to GitHub.

## What the tests cover

Tests use a simulated GitHub and throwaway folders. They cannot prove a real App installation or real account access; check those yourself on the build you use.

## GitHub documentation

- [GitHub App user tokens and device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
- [Issues API and permissions](https://docs.github.com/en/rest/issues/issues)
- [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)
