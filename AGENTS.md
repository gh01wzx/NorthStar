# NorthStar development rules

## Scope and permission

- Follow [the product baseline](docs/PRODUCT_BASELINE.md): one user, local data, Windows and macOS desktop builds, and opt-in private browser access to a Mac host.
- The app runs from source with `Start-NorthStar.cmd` (Windows) or `Start-NorthStar.command` (macOS). GitHub releases are in scope: an unsigned Windows x64 installer and an Apple silicon disk image, built by the manual Release workflow. Signing, notarization, automatic updates and other native packages are out of scope.
- The owner has approved the public repository gh01wzx/NorthStar (formerly gh01wzx/focusflow) and desktop development. Do not ask again. New account scopes and other outside actions still need approval.
- Write the feature code even when live GitHub, account or model behavior cannot be checked yet. Report it as unverified.

## Working with the owner

- Talk with the owner in Chinese. Write source, comments, docs, Issues, commits and PRs in simple English. Keep the interface in English and Simplified Chinese. Keep user-entered text as typed; escape non-English test fixtures.
- Work through the approved batch in order, review your own work, and open one implementation PR at a time. The owner tests everything locally at the end.
- Local tests (`npm run typecheck`, `npm run test:source`) may run when a change needs them. Record what ran and any failures. No live model trials, paid services, deployment or new account scopes without separate approval. Merge finished code within the approved batch. Publish a release only when the owner asks.
- A coding task is done only when its PR is seen merged.
- When the owner says to go straight to main, commit on `main` and push it, without an Issue or PR. The commit message then records what changed, what ran and what was not checked.
- The Issue number is the task ID: `[ID] Plain-English outcome` for Issue and PR titles, `ID-short-outcome` for branches, and `Closes #ID` in the PR.
- Keep lasting rules here. Keep status, approvals and history in GitHub, not in this file.

## Explaining and finishing work

- An Issue says why the user needs the change, what they can do, and how to check it. Explain unfamiliar terms.
- A PR starts with what changed, how to try the exact build, and known problems. Put implementation details in a collapsed engineering notes section.
- Put information where [the development guide](docs/DEVELOPMENT.md#where-information-belongs) says. Plans go in Issues; results go in the PR. Audits, findings and open decisions are plans too: they go in Issues, not in files in the repository.
- When replacing code, remove what is no longer used and fix its references, tests, commands and docs in the same change. Keep migrations, compatibility behavior and tools that still have a user.
- After a merge, update the Issue. Do not copy temporary PR status into other documents.
- Keep apart what was run, what was read in the code, what the owner reported, and what is guessed. Tie checks and approvals to a commit SHA; a later change voids them.
- A passing retry does not explain a failure, and a workaround is not a fix. After a native crash, stop relaunching and plan one controlled next test.

## CI cost

- No paid CI. Automatic workflows may run only in public repositories on standard GitHub-hosted Windows and Linux runners. The manual Mac check may use a standard GitHub-hosted macOS runner. Keep artifact uploads and caches off. Paid runners, storage or services need the owner's approval.
- During local acceptance, workflows run only by hand. Keep the workflow files and their history, but do not start test, packaging or installer runs. Run Release only when the owner asks. Local tests are fine.

## Code and data

- Keep components, state coordination, HTTP, task rules and SQL separate. Follow [Architecture](docs/ARCHITECTURE.md) and the boundary check. Add abstractions only when needed now.
- Use strict TypeScript everywhere. Generated JavaScript stays in ignored build output.
- Never run tests against everyday data or a running app's build. Each platform has one source launcher for the owner. Never claim a build, test or live check passed without running it.
- Tests use throwaway folders and never use a live model or write to GitHub with real credentials. Review steps name the build and the data profile.
- Never commit databases, credentials, personal settings, logs or installer output. User data stays outside the source and install folders.
- Keep existing schedules and applied migrations. New schema changes add a migration and keep the checked backup and recovery.
- Keep personal data stable across checkouts and schema versions. Keep preview and development workspaces separate; new ones start empty. Never move or reset existing data automatically.
