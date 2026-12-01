# GitHub project connection

Setup reads metadata and saves a local project link. A separate explicit decision sends one ticket as an Issue. FocusFlow pushes no code, opens no pull request and merges nothing; your AI app and you do that with your own Git access. New live authorization and writes remain unverified.

## Authorization decision

| Route | Local desktop fit | Access and limitations | Decision |
| --- | --- | --- | --- |
| GitHub App device flow | Client ID only; no embedded secret or callback server | Fine-grained permissions and selected installations; user reviews the App at GitHub | Implemented for review |
| OAuth App device flow | Also avoids a client secret | Broad repository scopes for private work; less precise than a GitHub App | Not selected |
| Fine-grained personal access token | Optional manual setup | User selects repositories/permissions, copies, rotates and revokes the secret | Implemented alternative; explicit encrypted-storage consent |

Repository metadata read access is sufficient for connection. Sending a ticket needs Issues read/write; following its pull request needs Pull requests read. The owner grants access at GitHub explicitly; the app never broadens scopes.

## Try with your own App

1. Use the source desktop build and a separate review profile: `.\Start-FocusFlow.cmd --review github-connection` on Windows or `./Start-FocusFlow.command --review github-connection` on Mac.
2. At GitHub App settings, register an App you control, enable Device Flow, and select read-only Repository metadata. Do not add repository content or Issue write permissions for this step. Install it on selected repositories you intend to inspect.
3. In Projects, open a project, choose **Settings**, turn on **This project is about code**, open **Code and GitHub**, choose **Connection settings**, paste the App client ID and choose **Authorize GitHub**.
4. Open the official device page and enter the displayed code. Inspect the App name, permissions and repository selection before approving. Return to FocusFlow.
5. Check the account and repositories. The first 100 accessible repositories are offered; another accessible repository can be entered as owner/name.
6. Inspect the repository. Confirm its full name and Public/Private label, select the confirmation card, then choose Connect repository.
7. Restart the same profile and check its link. Disconnect this profile; project tasks must remain.

Registering an App and live account authorization are owner actions, not automated test steps. No live authorization was performed during implementation.

Alternatively, open Connection settings, follow the official fine-grained token link, choose only the intended repository and permissions, paste the token into the password field and confirm encrypted local storage. Submit clears the input; the token is not returned in status responses and is never part of a note. A refused new token does not invalidate a different existing saved connection. Keep token creation/revocation under your own account control.

## Storage and failures

The desktop uses Electron's asynchronous safeStorage API with Windows DPAPI or the macOS Keychain. On a Mac, allow Keychain access when prompted to save or reopen a connection. Only encrypted bytes are written to `github/connection.bin` within the selected profile, outside `data/tracker.db`. No token is returned to the renderer. Unavailable OS protection refuses connection rather than writing plaintext. If saved credentials cannot be opened while OS protection is available, local disconnect remains available to reset only the GitHub connection. Protection is against other operating system users; it does not protect against another process already running as the same user.

Device codes are memory-only. The encrypted vault retains supported device-flow refresh tokens and rotates them with the access token. An older connection may require one authorization to acquire a refresh token. Revoked access and failed renewal require explicit authorization. Local disconnect clears credentials and keeps project links for reconnection. GitHub App settings handle remote revocation separately.

The section in the project's settings window separates the account, repository selection and connection settings. Setup shows when disconnected and behind a button after connection. All actions use the shared button styles; repository confirmation uses an explicit toggle card.

The browser-only app keeps projects available but cannot connect GitHub. No automatic sign-in, App registration, account scope change or external test write runs on launch. Network failures, rejected permissions and rate limits provide readable messages. The user may cancel locally; an already issued device code remains governed by GitHub's expiry.

## Verification boundaries

Unit/integration tests use simulated GitHub responses, disposable storage and real local HTTP. Windows installed smoke tests exercise actual safeStorage encryption/decryption and simulated repository confirmation/publication UI. These checks cannot prove a live App installation, current provider policy or real account access. An implementation may merge under the owner's explicit batch authorization; live authorization/write acceptance remains recorded separately until demonstrated at an exact build.

Official references:

- [GitHub App user tokens and device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
- [OAuth device flow and polling rules](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)
- [OAuth App scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)
- [Repository metadata API](https://docs.github.com/en/rest/repos/repos)
- [Issue list, create and update API and required permissions](https://docs.github.com/en/rest/issues/issues)
- [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)
