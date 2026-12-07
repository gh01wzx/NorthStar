# FocusFlow audit and execution plan

Audit date 2026-12-07 (Pacific/Auckland). Audit base `287731103826ce85620b16d98148e7cd75404cd9`. Version 1.1.0. See the execution ledger for the status of the approved behavior-preserving work.

## 1. How to use this document

Read sections 2 through 5 before taking a ticket. Each ticket has a file allowlist, reproduction, expected result, guardrails, test, rollback and suggested commit. The findings table supplies the evidence, impact and source lines for the corresponding tickets. Line numbers refer to the audit SHA. Resolve moved lines by symbol and recheck the finding on the execution SHA. Stop if the premise changed. The owner prioritizes one trustworthy copy, one-time pairing and quiet offline operation.

Evidence labels: **Run** means a check on the named source with disposable data. **Read** means an observation in source. **Risk** describes a consequence that needs an additional condition. **Unknown** means the environment or product decision is missing. Repeated simulated failures do not establish a failure rate on an owner's device.

**Freeze** both supported languages, accessible names and tab order, navigation, defaults, error messages and error classes, HTTP method/path/query/headers/status/body, accepted input including old data, write order, authorization and denial order, SQL schema and migrations, log keys and privacy, filenames and bytes where promised. Record existing exceptions per transport. Preserve restart, retry, simultaneous writers, offline edits and cancellation. A confirmed bug that requires different observable behavior stays in the approval queue.

## 2. Repository map and behavioral baseline

The tracked tree has 347 paths. Counts: 14 root files, 6 under `.github`, 1 build icon, 5 existing docs, 96 public, 26 scripts, 161 src, 38 test files. The architecture check reads 252 application TS/TSX modules. Generated `dist`, installed packages and user profiles are outside the source inventory.

| Surface and entry | Current contract | Regression witness |
|---|---|---|
| Desktop and web. `Start-FocusFlow.cmd`, `Start-FocusFlow.command`, `src/desktop/main.ts`, `src/main.ts` | Default owner launcher uses personal data. Named review and development profiles are separate. The default source-web command uses a development profile. A hidden window continues running. Quit drains work and closes the DB. Readiness includes real task data. Windows tray and Mac menu bar/login differ. | `test/profiles.test.ts`, `startup.test.ts`, `shutdown.test.ts`, `login-agent.test.ts`, installed review smoke. Test filenames in this table are under `test/` unless prefixed otherwise. |
| Personal. `public/today/app.tsx` mounts `WorkspaceApp`. `TodayApp.tsx`, controllers, `src/client`, `src/tasks` | Today, focus, Later, one-off/repeating tasks, habit plans, reminders, pause, completion/undo, points, rewards, goals, reviews, statistics and history. Dates use the workspace calendar. Older dates keep their plan/rate. A timer that spans midnight settles once on its starting date. History pages return rows plus a cursor (40 rows). | `tasks.test.ts`, `recurrence.test.ts`, `weekdays.test.ts`, `insights.test.ts`, `personal-plans.test.ts`, `goals.test.ts`, `someday.test.ts`, `stats.test.ts`, `browser-workspace.test.ts` |
| Projects. `public/projects/ProjectsApp.tsx`, `src/projects` | Project book and locked answers, stages, dependencies, split steps, blockers, result, ideas, personas, ideal life, archive/trail and links to Today, habits and Later. Changes to linked records share transactions. Drafts may outlive a failed save. | `book.test.ts`, `blockers.test.ts`, `project-edit.test.ts`, `projects.test.ts`, `draft-queue.test.ts`, `trail.test.ts` and project browser smoke |
| External actions. `src/workspace/notes.ts`, `ai-folder.ts`, `src/github`, `src/publication`, `src/sync` | AI notes and exports use a chosen local destination. Model calls are external to this app. GitHub linking, publishing, editing and reading linked work are distinct actions. A merged PR must target the verified default branch and the linked Issue must be closed before automatic completion. Tokens stay in native protected storage. | `notes.test.ts`, `github.test.ts`, `publication.test.ts`, `linked-work.test.ts`. Simulated provider only. |
| Workspace and UI state. `public/workspace/WorkspaceApp.tsx`, `SettingsPanel.tsx`, `public/today/local-state.ts` | Personal/Projects, General/Reminders/Data/Device sharing as applicable. EN and zh-CN, font size, sound/volume and reduced motion. SQLite stores shared records, React owns form and busy/error state, browser storage keeps selected device preferences. Preserve role=status/alert, setting autosave, native dialog focus, and conflict review. User text stays as typed. | `scripts/settings-ui.ts`, `scripts/task-window-ui.ts`, `scripts/project-ui.ts`. Device- and screen-reader-specific behavior needs a device check. |
| Native persistence. `src/database/{connection,migrate,schema,backup,data-file,export}.ts`, `src/workspace/care.ts`, `src/runtime/{profile,location}.ts` | `tracker.db`, application ID `0x46464c57`, format `focusflow-tasks`, schema 43. Tasks/recurrences/focus, points/dated plans, project graph/book/trail, receipts, timer and replica metadata. Preserve PK/FK/trigger behavior, migration backups, staged import on restart, checked copies, manifest/checksum, JSON/CSV and SQLite exports, selected location and per-device settings. | `migration.test.ts`, `care.test.ts`, `review-fixes.test.ts`. Compare pre/post DB state in throwaway folders. |
| Mac host and Windows. `src/workspace/{server,device-access,windows-client,windows-replication}.ts`, `src/database/windows-replica.ts` | Sharing is opt-in on a private interface. Normal offline use starts after a successful verified seed. Windows keeps a separate SQLite replica and pending writes. Reconnection compares with last confirmed Mac copy. Independent bundles can merge. Conflicts, revocation, switching workspaces and deliberately disconnecting are distinct. Do not substitute an empty DB, re-pair on an ordinary outage or add global banners. | `device-sharing.test.ts`, `windows-pair.test.ts`, `browser-workspace.test.ts`, `device-certificate.test.ts` |
| Browser. `public/today/device-worker.ts`, `public/workspace/{OfflineBrowserConnection,browser-workspace,browser-enrolment}.*`, `src/browser` | Single-use invite, enrolled key/session renewal, secure origin, cached shell/assets, browser SQLite via worker, confirmed seed and command journal in IndexedDB, guarded replay/receipts, recovery and archive. Default private CA can need first-device trust. First use with no seed and an already-seeded offline start have different screens. | `browser-workspace.test.ts` and `device-sharing.test.ts` cover engine/host paths. Separate worker/storage and actual Safari checks below. |
| Tooling. `scripts`, `electron-builder.json`, `.github/workflows` | TypeScript builds server/desktop and esbuild bundles UI/workers. Asset copy supplies WASM, font and license. Standard unsigned Windows x64 NSIS and Apple silicon DMG. Manual Checks/Desktop/Install-update/Release workflows. No automatic deployment. | `architecture.test.ts`, `candidate.test.ts`, `installer-process.test.ts`, manual smoke scripts. |
| Documentation | `README.md` for entry/quick start, `docs/PRODUCT_BASELINE.md` for scope, `USAGE.md` for user behavior, `ARCHITECTURE.md` for boundaries, `DEVELOPMENT.md` for build/recovery, `GITHUB_CONNECTION.md` for the native provider. Issue/PR history carries change and verification records. | Verify commands and internal links against source. No new changelog, API spec or README rewrite is required by the current evidence. |

Launch/config anchors: `src/runtime/profile.ts` selects personal, checkout-hashed development, and named/schema-scoped review profiles. `src/runtime/location.ts` reads and writes the absolute data-directory selection; a missing selected drive must not silently become an empty personal DB. Preserve `--personal`, `--review NAME`, `--background`, `--open`, `--runtime-diagnostic`, `FOCUSFLOW_DATA_DIR`, `FOCUSFLOW_TEST_PROFILE`, `FOCUSFLOW_PREVIEW_READY`, `FOCUSFLOW_REVIEW_SHARE` and `FOCUSFLOW_SHUTDOWN_TRACE` with their existing scopes. Mac source data defaults under `~/Documents/tools data/FocusFlow`; the Windows product root normally lives under `%LOCALAPPDATA%\FocusFlow`. Preserve the marked Mac folder after a product rename. Platform OS data roots, GitHub/App settings, host certificate selection and credential stores stay where their owning modules place them. Timezone, language and private browser data are separate concerns.

### HTTP, permissions and data contracts

`src/workspace/server.ts:144` composes local HTTP, the optional Mac HTTPS listener and the Windows shared model. `src/workspace/dispatch.ts:87` also serves the in-browser engine. `src/shared/device-routes.ts:4` is an explicit method/path allowlist. The following map points to the exact matchers. Never regenerate routes from the table or assume every verb works everywhere.

| Family | Contract and authoritative source |
|---|---|
| Personal | Tasks, recurrences and focus including note, resolve, reopen, schedule and stop/resume in `src/tasks/routes.ts`. Personal rule/reward/log/reversal/edit/pause/preferences, timer, insights, habit history, cursor history, goals, someday and interface in `src/workspace/dispatch.ts` and `src/shared/history.ts`. Creation can return 201 and an updated view. Missing records, malformed bodies and stale notes have distinct outcomes. |
| Projects | List/by-ID, project-actions, projects, milestones, project-tickets and project-ideas in `src/projects/routes.ts`. Settings, trail, book, log, habit/path/Today/Later, self/personas and combined ticket edit in `dispatch.ts`. External `work`, `project-actions/check`, folder, suggested repo, context references and notes operations in `server.ts`. |
| Host integrations and care | `src/{github,publication,sync}/routes.ts` bind GitHub connect/poll/inspect/token, publication preview/publish/abandon, and linked-work refresh/edit/accept-remote/link-pr. `src/workspace/care-routes.ts` lists 13 POST actions and GET status. AI folder status/analysis/report and choose/clear/open/titles/write/ask, backup, build info and runtime-ready are dispatched in `server.ts`. Host-path redaction and remote read-only exceptions are part of the contract. |
| Device management and transport | Device-settings incl. link/profile/revoke, device-session/status/receipts/browser-pair/renew, Windows pairing, Windows link control, Windows replica multipart, browser-workspace head/delta/parts/change. Exact method, scope, status and order in `server.ts:158` through `server.ts:378`. First-download 503, revocation, authority mismatch and incompatible version must stay distinct. |
| Files and errors | `server.ts:50` maps public URLs to MIME and build files. `src/http/request.ts` sets headers and enforces host, origin, type, body limit and JSON. Keep 400/401/403/404/409/412/413/415/423/426/500/503 and worker storage 507 where actually returned. Preserve `{error,current}` on applicable conflicts and `retry` where present. Preserve 200 vs 201, omission vs null, timestamps, field order when used for digests, `Vary` and negotiated gzip for project-actions. |

### Environment, install and checks

Node `>=24.12.0 <25`. This audit used Windows x64, Node 24.12.0, npm 11.6.2, SQLite 3.50.4 and installed lockfile versions. Runtime deps: React / React DOM 19.3.1, Motion 14.9.0, Inter 5.3.0. Dev/build includes Electron 45.2.1, electron-builder 26.18.0, esbuild 0.28.2, playwright-core 1.64.1, sql.js 1.14.1, TypeScript 5.9.3 and Node/React types. sql.js ships as browser assets despite its dev dependency classification.

Use `npm.cmd` on Windows PowerShell or `npm` on macOS. Ordinary source launchers above are for the owner. For verification use a **separate checkout**, its own `dist`, private npm installation and an unused named review or a fresh temporary directory. Never install/clean/build in the directory of an open app. No test may use the everyday Mac, Windows or browser profile.

| Purpose | Command and pass condition |
|---|---|
| Clean install | `npm ci` in the separate checkout. The lockfile stays unchanged. `npm ls --depth=0` succeeds. For browser E2E, `npm exec -- playwright-core install chromium` if the matching binary is missing and downloading public test binaries is available. |
| Review launch | `npm run review -- audit-baseline` on a previously unused review profile (choose a new suffix on a rerun). For web module tests prefer `startWorkspaceServer({dataDirectory: tempDir})` as in the smoke script. `npm start` and `npm run start:web` are development commands. |
| Lint-equivalent | There is no `lint` script. Run `npm run check:language` and `npm run check:boundaries`. These enforce language and dependency rules, including runtime cycles. They are not general style linters. |
| Types and source tests | `npm run typecheck` and `npm run test:source`. Zero failures. Record count, platform skips and their names. Windows source baseline is 250 passed, one Mac-only skip. |
| Build and integration | `npm run build`, then `npm test`. Both must pass normally on the implementation environment. Compiled tests contain real temporary SQLite, fake providers and local HTTP integration. |
| Browser E2E | `node dist/scripts/smoke-projects-browser.js`. Require exit zero and `PROJECT_BROWSER_VERIFIED` for the same SHA. A custom resolver or a different browser channel is a separate experiment. |
| Installed acceptance | For an existing matching disposable Windows build, `node dist/scripts/smoke-review.js "FULL_PATH_TO_FOCUSFLOW_EXE"`, `node dist/scripts/smoke-today.js "FULL_PATH_TO_FOCUSFLOW_EXE" --recovery`. No installer, packaging, Release or hosted workflow starts as part of this audit. Mac/Safari/hardware checks are in section 7. |

## 3. Audit findings

P0 = verified immediate critical harm. P1 = data integrity or risk of an incorrect user decision about a saved copy. P2 = reliability, security evidence, or missing regression protection. P3 = limited maintenance cost. No P0 was established. A priority is not permission to change behavior. **Repro** means a disposable experiment or source inspection. Do not run a security reproduction against a live target.

| ID | Evidence, file and line | Consequence and reproduction | Recommended action, risk and verification |
|---|---|---|---|
| F01 P1 | **Run.** `src/browser/workspace-worker.ts:96` restores a new entry as `{change}`. `public/workspace/browser-workspace.ts:126` skips entries with `failure`. | Create a note conflict in a fake workspace, export JSON, clear the local entry with the normal Mac choice, restore that JSON to the same authority. One pending edit remained, but the held count went from 1 to 0. It becomes eligible for another sync attempt. Mac guards still apply. | T01 characterizes it. H01 proposes retaining valid review state. A stricter parser or unexpected automatic replay can change recovery behavior. Verify guards, old files, existing entries and persisted state after reopen. |
| F02 P1 | **Run at the UI/worker seam.** `public/workspace/browser-workspace.ts:36,50` times out the caller, drops late replies, and creates a new command ID for a new invocation. `src/browser/workspace-worker.ts:156` can still commit the original. | Delay the reply to a synthetic task POST past its simulated 30-second timer, deliver late success, invoke the same form action again. Two different IDs were sent. **Risk** duplicate additions if both commits succeed. No observed duplicate in an owner's DB. | T02 locks the current boundary. H02 needs an interaction decision. Do not deduplicate typed content or block legitimate repeated entries. Verify late success/error plus two intentional identical adds. |
| F03 P1 | **Run.** `src/browser/workspace-worker.ts:74` ignores individual archived replay results before SQLite export. Raw JSON includes the journal. `public/workspace/BrowserConnectionStatus.tsx:46` presents both actions. | Archive a workspace with a note that cannot replay over the confirmed Mac note. In the same fixture JSON contained the browser note, and SQLite contained the Mac note. Someone keeping only SQLite may expect to recover both. Original archive remained available. | T01 adds the paired export assertion. H03 proposes explaining the two exports in both languages. Change to visible wording needs approval. Verify both formats independently. |
| F04 P2 | **Run with injected storage-open failure.** `src/browser/workspace-worker.ts:23` saves one promise. `src/browser/workspace-storage.ts:22` rejects an unsuccessful open. | In the same worker, fail the storage open once, then request status twice. Both return the original error. Open was called once. Actual OS failure frequency is unknown. | T03 characterizes it. H04 proposes a retry on the next request. Protect transaction ordering, repeated failures and disposal of a late-opened connection. |
| F05 P2 | **Read.** `public/workspace/SettingsPanel.tsx:31` clears pending state then calls asynchronous save without ordering in-flight replies. `public/workspace/WorkspaceApp.tsx:76` applies completed saves. | Resolve the second of two autosaves first in a controlled transport. Last acknowledgement can apply an older settings snapshot. User-visible incidence and persistence with a real server are unmeasured. | T04 isolates the ordering; H05 requires approval before serializing writes. Preserve change-on-input, debounce, close flush, device-local keys and error copy. |
| F06 P2 | **Read + coverage gap.** `scripts/settings-ui.ts:4` checks open, labels, click close and return focus. `public/workspace/SettingsPanel.tsx:89` has role/keyboard logic. `scripts/smoke-projects-browser.ts:21` starts at desktop dimensions. | Existing exercise does not check arrow wrap, keyboard-only dismissal, focus return at a narrow viewport or zh-CN. Existing behavior can regress under a layout cleanup. | T05 adds focused tests without changing UI. Manual Safari/VoiceOver remains required for accessibility claims. |
| F07 P2 | **Read.** `src/shared/offline-assets.ts:2`, `scripts/build-renderer.ts:25` and `src/workspace/server.ts:50` list URLs, fingerprinted files and public mappings separately. | Compare all three lists, including CSS aliases and font filenames. A future one-list edit can leave old offline content under a current cache key. No current mismatched byte proved. | T06 checks the built cache contract. Keep build format/hash order and existing licenses. No bundler replacement. |
| F08 P2 | **Read.** `src/workspace/server.ts:562` maps unexpected errors to the generic 500 body. `src/http/local-server.ts:60` destroys a response on a rejected handler. `public/today/app.tsx:6` mounts with no custom React error boundary. | For an unexpected failure, the transport alone may not distinguish failing stages. Existing native crash/reload and shutdown diagnostics cover different cases. No observed renderer crash. | T07 freezes 500/privacy in a fixture. New production diagnostics, monitoring or fallback UI would change exposure or behavior, so are held under H06. |
| F09 P2 | **Run.** `package.json:32` and `package-lock.json:1` pin versions. `.github/workflows/ci.yml:18` uses a lockfile install. `npm audit` advisory request failed and `npm outdated` failed with EACCES. | Locally resolved versions agree with direct pins. Advisory coverage and currently outdated versions are unknown. | T08 reruns information-only checks against the registry. No update, new scope or audit-fix command. Escalate confirmed findings separately with runtime reachability. |
| F10 P2 | **Read.** `src/database/data-file.ts:47` checks each expected schema object. It does not require exactly the expected object set. `src/database/backup.ts:107` uses the same inspection. | Extra schema objects can coexist with the expected set. This is an import compatibility/trust decision. No incident established. Inspect the loop and versioned format tests; do not run a crafted active payload. | T09 characterizes a benign extra index. H07 holds any policy change. Rejecting old files or stripping schema objects changes accepted data. |
| F11 P3 | **Measured.** `src/database/data-file.ts:42` constructs an in-memory reference DB on every inspection. | Reproduce with section 4. On the populated fixture median full inspection was 14.36 ms; constructing the reference alone was 10.93 ms. This concerns repeated file checks, not the native window startup. | T10 may cache expected schema metadata for one version after T09. Keep actual-file integrity and FK checks every call. Require repeated A/B and drop the patch if thresholds fail. |
| F12 P3 | **Read.** `docs/GITHUB_CONNECTION.md:6`, `docs/USAGE.md:202` and `docs/ARCHITECTURE.md:94` shorten GitHub completion to "merged". `src/github/issues.ts:21` and `src/sync/service.ts:43` require the default branch and closed Issue. `public/projects/components/StepCard.tsx:115` has the same shortened label. | Read the linked-work test with the Issue still open. The published description can set the wrong expectation for a step left in Review. | T11 corrects documentation only. H08 holds the label. Verify the service truth table without changing it. |
| F13 P3 | **Read.** `scripts/architecture.ts:26` mentions a QR exception, while the allowlist on the following lines grants no such exception. | `git grep -in -E 'qr([ -]?code)?\b\|qrcode' BASE -- AGENTS.md README.md docs src public scripts package.json` found only this comment at the baseline (replace BASE with the SHA above). | T12 edits that single comment. Keep all boundary rules and fixtures. |
| F14 P3 | **Read.** `src/shared/history.ts:24` checks only the habit-history envelope. `src/client/history.ts:7` checks only pagination envelope types, then casts rows. | A correctly shaped envelope can contain malformed rows. Stronger rejection would change what the client accepts. No malformed response observed from the app's own server. | T13 tests present parser behavior. H09 holds stricter rejection/error handling. Preserve old payloads, names and fallbacks. |
| F15 P3 | **Read.** `src/workspace/server.ts:536` repeats the object-to-fields expression in the same file's `requestFields` at line 635. | Compare returns for null, scalar, array and object; a future edit in just one branch could diverge. | T15 replaces one initializer with the existing helper. No new abstraction, accepted-input or error changes. Verify AI-folder and shared permissions tests. |

### Areas examined with no automatic change proposed

Architecture: the AST boundary check passed across 252 modules. It checks runtime cycles, literal imports, re-exports and selected layer rules. The server is about 637 source lines and composes many scopes. Before considering a split, freeze route/order/error contracts. Size alone is insufficient evidence for a rewrite. Several object-narrowing helpers differ on accepted values or location in the dependency graph. No shared replacement is approved.

Security: checked tracked text for recognizable private-key headers, GitHub token prefixes and AWS access-key patterns with **zero matches**. This covers the current tree, not repository history or arbitrary secrets. Reviewed parameterized SQL, trusted table-name sources/identifier escaping, untrusted text leaving as CSV, `safeStorage`, listener/origin rules, revocation, `nodeIntegration:false`, context isolation, sandbox and navigation handlers. Existing tests cover these boundaries with synthetic data. No live intrusion/adversarial run. Dependency advisories remain unresolved. Reference: [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) and [Electron security](https://www.electronjs.org/docs/latest/tutorial/security).

UX/i18n: a literal-call scan of `t('...')` in renderer TS/TSX found only the brand `Windows` unchanged among candidate English words in zh-CN. This does not cover variable error strings, templates, screen-reader speech, contrast, zoom or layout. Inspect native dialog focus/close, live regions, busy/empty/error states, narrow layouts and both languages in section 7. Existing form drafts, alerts, tab order and animation preferences are protected. Reference: [WAI modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).

Legacy/deletion: no executable deletion meets the evidence bar in this review. Imported compatibility re-exports, migration SQL, source and installed launchers, manual workflows, dynamic route names, asset aliases, diagnostic scripts and licenses stay. For a future deletion, attach TS symbol references plus `git grep` over scripts/config/templates/docs/tests, dynamic lookup and external/public compatibility review, and a behavior test on the exact SHA. A zero-hit text search alone cannot prove no external caller.

## 4. What actually ran

| Check on audit SHA | Result and limit |
|---|---|
| Source and remote | Clean tracked checkout at start. Remote compare against main returned identical, 0 ahead, 0 behind. Commands ran in a fresh archive of that SHA with the installed dependencies linked in. The everyday app and data were not opened. |
| Types / boundaries / language | `npm run typecheck` passed, including the 252-module architecture test and four TS targets. `npm run check:language` passed on 344 maintained files before adding this plan and on 345 after adding it. `npm ls --depth=0 --json` passed. |
| Source | `npm run test:source` returned 0, 251 tests, 250 passed, one Mac-only certificate test skipped, 0 failed. |
| Standard build | `npm run build` returned 1 at esbuild. TypeScript and the asset-copy stage completed. esbuild reported access denied when reading an ancestor directory and then could not resolve an existing entry file. A second location under `C:\workspace` could not be created. A successful normal build on an unrestricted checkout is an open gate. |
| Compiled tests | In the disposable archive only, a resolver supplied file contents explicitly to the same three renderer entry points, keeping the asset hash loop. On those outputs `npm test` returned 0, 250 passed, the same one skipped. The resolver changes module resolution; bundle equivalence and the normal build remain unverified. |
| Browser E2E | Standard `node dist/scripts/smoke-projects-browser.js` returned 1 before launching because the pinned Playwright headless Chromium was missing. An isolated attempt using installed Edge produced no completion or UI assertion result in over five minutes and was stopped. No Safari, device, screen-reader, installer or actual UI pass claimed. |
| Security and freshness | `npm audit --json` failed to contact the registry advisory endpoint. `npm outdated --json` failed to fetch metadata with EACCES. No all-clear or version recommendation inferred. No paid check, new account scope, CI, release, real model or live provider writes. |
| Targeted characterization | Real worker/SQL.js, deterministic simulated storage: restored held entry became pending; archived JSON kept the conflicting text; exported SQLite read back the Mac text. A stubbed window/worker verified timeout and two different change IDs. A rejected storage adapter verified one open for two status messages. These are different from a real Safari persistence or quota test. |

### Performance baseline and reproducible fixture

Windows x64, Ryzen 5 5600X, process-local warm-up, loopback only, no UI, one process, disposable schema 43. Seed A = empty. Seed B = 200 one-off tasks and 20 empty projects. Fixed application clock. Three warmups per measurement; nearest-rank p50 and p95 in ms. Opening an existing DB is only the database portion of startup. HTTP timings include fetch and consuming the complete uncompressed response.

| Operation | A p50 / p95 | B p50 / p95 |
|---|---:|---:|
| Existing store open + close, 15 runs | 4.83 / 6.48 | 3.63 / 4.48 |
| Full file inspection, 20 runs | 15.15 / 16.10 | 14.36 / 14.84 |
| Build reference schema only, 20 runs | 11.92 / 18.06 | 10.93 / 11.23 |
| GET `/api/tasks`, 25 runs | 1.01 / 1.39, 145 B | 1.67 / 2.37, 49,234 B |
| GET `/api/project-actions`, 25 runs | 0.92 / 1.01, 2 B | 5.81 / 7.86, 9,251 B |

On B, a fresh replica-host projection was 7.059 / 11.765 ms. A repeated head on the same revision was 0.003 / 0.005 ms (25 samples after 3 warmups). With `node --expose-gc`, RSS moved from 73.06 to 73.40 MiB and used JS heap stayed at 10.42 MiB across 200 cached reads. This short sample is insufficient for conclusions about retained memory over days. The diagnostic bundle had app.js 1,036,570 B, workspace worker 198,683 B, service worker 2,119 B, sql.js loader 45,001 B, WASM 659,730 B. These are file sizes for the alternate resolver only. No bundle change proposed on that basis. Real first paint, cold native launch, Safari offline startup, installed package size and network transfer on hardware remain unmeasured.

For T10, save the following verbatim as `audit-bench.mjs` at the root of **each isolated audit checkout** and run `node audit-bench.mjs`. Keep it outside the PR. It creates its own input DB under the OS temp directory; remove only that generated fixture after both runs are recorded. Seeding and shutdown are outside the timed HTTP sections. Do not subtract independent medians to predict a speedup.

~~~js
import { performance } from 'node:perf_hooks';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openWorkspaceStore } from './src/workspace/store.ts';
import { startWorkspaceServer } from './src/workspace/server.ts';
import { inspectDataFile } from './src/database/data-file.ts';
import { MIGRATIONS } from './src/database/schema.ts';
const root = await mkdtemp(join(tmpdir(),'focusflow-bench-'));
const clock = () => new Date('2026-11-02T12:00:00Z');
async function measure(label, repetitions, f) {
  const times = [];
  for(let i=-3;i<repetitions;i++) {
    const t = performance.now(); await f(); if(i>=0) times.push(performance.now()-t);
  }
  times.sort((a,b)=>a-b);
  console.log(label, [0.5,0.95].map(p=>times[Math.ceil(p*times.length)-1].toFixed(2)).join(' / '));
}
for(const count of [0, 200]) {
  const dir=join(root,'fixture-'+count),file=join(dir,'tracker.db');
  await mkdir(dir);
  const store=await openWorkspaceStore(file,clock);
  for(let i=0;i<count;i++) store.tasks.add({title:'Task '+i,plannedDate:'2026-11-02'});
  for(let i=0;i<count/10;i++) store.projects.addProject({title:'Project '+i});
  store.close();
  await measure(count+' existing open+close',15,async()=>{(await openWorkspaceStore(file,clock)).close()});
  await measure(count+' inspectDataFile',20,()=>inspectDataFile(file));
  await measure(count+' construct reference schema only',20,()=>{const db=new DatabaseSync(':memory:');try{for(const m of MIGRATIONS) db.exec(m.sql);}finally{db.close();}});
  const server=await startWorkspaceServer({dataDirectory:dir,clock});
  try{for(const route of ['/api/tasks','/api/project-actions']) {
    let size=0;
    await measure(count+' '+route,25,async()=>{const res=await fetch(server.origin+route,{headers:{'Accept-Encoding':'identity'}});if(res.status!==200)throw Error(String(res.status));size=(await res.arrayBuffer()).byteLength;});
    console.log('decoded bytes',size);
  }}finally{await server.close();}
}
~~~

To reproduce the cache/memory sample, use the same imports, clock and B seed in a fresh process. Before closing its store, create `makeHost = () => createReplicaHost(store, 'a'.repeat(64), 'UTC')` from `src/workspace/windows-replication.ts`. Time `makeHost().head()` versus `host.head()` after one seed call on the same host. Run 3 warmups and 25 measured iterations. For memory samples call `global.gc()` before both `process.memoryUsage()` reads. No asynchronous writes between the two memory samples.

## 5. Execution rules for phases D and E

1. Wait for the owner's approval of a batch. A confirmation of the audit or of tests alone does not authorize an H ticket. If main moved, diff the affected symbols and redo the relevant baseline first. Keep prior source and candidate SHAs in the results.
2. **G0 before each batch** isolated clean checkout, `npm ci` if dependencies are missing, `npm run check:language`, `npm run typecheck`, `npm run test:source`, `npm run build`, `npm test`, `node dist/scripts/smoke-projects-browser.js`. Establish the ordinary build and pinned browser on this environment before implementation. A failed baseline is a blocker for that batch, never a reason to relax a test. Do not touch a running build, everyday data or an owner account.
3. **G1 after each ticket** listed targeted command, then `git diff --check`, review the file allowlist and verify the result against the baseline. For **every batch**, repeat the full G0 suite as G2. Use the target browser/hardware in section 7 when a change touches that surface. Shell commands here are separate commands. A command returning nonzero stops dependent work. `npm outdated` may return 1 with valid data; the T08 ticket states how to distinguish that from a failed fetch.
4. Each ticket is one reversible change. Rollback for a committed ticket = `git revert <that-ticket-SHA>` (reverse dependent tickets first). For an uncommitted patch retain the diff and remove only its own hunks. Never reset a worktree, replace a DB or revert another person's changes. Test fixtures are disposable. All file allowlists exclude ongoing status except a single status line in the ledger below.
5. A failing check or surprising behavior: record SHA, command, environment, seed/profile, expected/actual, first failing assertion or sanitized reason. Stop. Never print secrets, local note text, full paths of personal records, exports or network credentials. Never weaken snapshots, double-update expectations or turn a failure into a skip. After a native crash stop relaunching.
6. Default acceptance for every ticket includes all field names, counts, error semantics, persistence boundaries and permissions described above. For a behavior-changing H ticket, the single approved delta is the sole exception. The corresponding old-behavior characterization is updated only in that ticket, with the approval cited.

**Batch order.** Independent rows within one batch remain separate commits. Each batch has at most two tickets. Example order: A1 T01; A2 T01b + T02; A3 T03 + T04; A4 T05 + T06; A5 T07 + T14; A6 T08 + T09; A7 T10; A8 T11 + T12; A9 T13 + T15. H tickets each form a separate later batch, gated by their matching tests and a written decision. T10 is optional even after G0 passes. Measure first and keep it only if it earns its cost.

**Execution ledger**

| Ticket | Result |
|---|---|
| T01, T01b, T03–T05 | Playwright cases added for real browser storage and the settings UI. Execution stopped before launching Chromium. The pinned binary is missing and the download was denied in this environment. The installed Edge probe crashed in its GPU process. |
| T02 | The built smoke script passed its controlled caller/worker exchange. An acknowledged first save is still simulated. A browser test that proves the late write survives reload remains open. |
| T06 | Built smoke script passed the asset, MIME and cache-fingerprint check with HTTP against a disposable local server and the alternate renderer build. |
| T07, T09, T11–T15 | Source and compiled suites passed with the new contract cases and the existing GitHub/AI-folder checks. |
| T08 | Direct versions verified. Both npm advisory queries and `npm outdated` could not contact the registry. Advisory and freshness coverage remains open. |
| T10 | Populated repeated-inspection p50 (ms) in three paired runs went from 15.18, 14.80, 14.75 to 2.14, 2.42, 2.34. Cold first-call median over seven fresh processes went from 16.75 to 16.36 ms on one disposable file. Existing file, schema, migration and care tests passed. |
| H01–H09 | Existing app behavior and policies retained pending the decisions above. |

The isolated candidate passed typecheck, language and architecture checks. Source and compiled test commands each reported 254 passed, zero failures and one macOS-only skip. The standard build still fails at the esbuild filesystem read. Compiled results used the documented alternate resolver. The remaining browser and straightforward build checks are part of acceptance. See [Issue #150](https://github.com/gh01wzx/focusflow/issues/150) for the PR and exact candidate revision.

## 6. Atomic tickets

In the following cards, **Files** is the complete allowlist apart from the ledger line. **Verify** includes G1 and batch G2. **Undo** uses the single-ticket revert rule in section 5. Source, test fixtures and proposed commit messages are in English. New browser exercises go into the existing Playwright smoke path so the default build/test entry stays the same. Restore globals, page interception and browser contexts in `finally`.

### T01 / P1 / Low risk / Characterize held JSON recovery (F01)

**Files** `scripts/smoke-projects-browser.ts` only. **Needs** G0 including the pinned browser.

**Steps** (1) Add one clearly named recovery exercise and call it once in a fresh browser context of the existing smoke. Seed a disposable Mac store with one task; use `createReplicaHost` and `createBrowserSync` to produce real `head,image,verifiedAt` as in `test/browser-workspace.test.ts`. (2) On its loopback origin start `new Worker('/browser-workspace.js')` in the page. Match replies by ID. Send `install`, `save` of note B based on empty text. Set Mac note A, obtain a real 412 from `sync.apply`, install the new head with that held entry. (3) Export raw JSON, check one held reason and both note versions; resolve by taking Mac, restore the exported JSON, re-open the worker on the same origin, check one pending entry and zero held. Import again, expect no extra ID. Terminate workers and close the disposable context/store.

**Allowed** fixture/expectations matching this SHA. **Forbidden** changing worker, keys, merge policy or UI. **Pattern** existing schema/guard/receipt test plus the smoke's context/restart cleanup.

**Verify** `npm run build`, `node dist/scripts/smoke-projects-browser.js`. Assert actual IndexedDB persistence and full journal identity; a mocked IDB result alone does not pass this ticket. **Undo** revert T01. **Commit** `test: characterize held browser recovery imports`.

### T01b / P1 / Low risk / Compare the two archive formats (F03)

**Files** `scripts/smoke-projects-browser.ts`. **Needs** T01.

**Steps** Reuse the T01 exercise, starting from the held old workspace, before resolving it. In a *separate context/fixture* install a different legitimate authority using explicit `replace:true`. Get the archive ID from `status`. Call `export-archived` with `full:false` and `full:true`. Assert JSON retains B plus failure metadata. Open the returned bytes in a disposable SQLite DB (or sql.js), assert the same task ID has A. Assert the original archive still exports after re-open.

**Allowed** assertions and setup for this one archived conflict. **Forbidden** writing actual user files or changing export behavior. **Pattern** existing `browser-workspace.test.ts` export round-trip.

**Verify** same commands as T01. Inspect row values and journal ID, not just byte length. **Undo** revert T01b. **Commit** `test: distinguish recovery journals from working copies`.

### T02 / P1 / Low risk / Characterize a late browser save (F02)

**Files** `scripts/smoke-projects-browser.ts`. **Needs** T01's disposable browser setup.

**Steps** In a fresh page, install a test-only worker message interceptor before app code. Delay delivery of the first successful `save` reply only; leave the real worker and its journal in place. Use the seeded browser workspace and a fake paired session with the Mac offline. Add one one-off task. Advance the page clock beyond 30 seconds, capture the existing timeout text, then deliver the held reply. Send the same add again and capture both command IDs. Assert they differ and check the saved journal after reopen. Use a second control with two deliberate identical task adds.

**Allowed** page fixture, controlled timer and neutral data. **Forbidden** deduplicating by title, changing timeouts, calling GitHub. **Pattern** Playwright network substitution in `scripts/github-ui.ts`, T01 worker ID correlation.

**Verify** `npm run build` and `node dist/scripts/smoke-projects-browser.js`. Stop if the fixture cannot prove the first durable commit independently of its reply. **Undo** revert T02. **Commit** `test: capture late acknowledgements for browser adds`.

### T03 / P2 / Low risk / Characterize failed worker storage opening (F04)

**Files** `scripts/smoke-projects-browser.ts`. **Needs** T01.

**Steps** Use a separate worker in a fresh browser context. From a same-origin test-only served worker script, substitute the first IndexedDB open with an error callback, then allow successful opens. Load the actual built workspace worker in that worker using `importScripts`. Count calls without exposing personal data. Send two `status` messages and capture the original failure twice; at baseline there is one open attempt. Terminate it, start a new undisturbed worker and assert a status reply is available. Isolate this setup from other test pages.

**Allowed** isolated browser fixture; use Playwright interception only for this context. **Forbidden** production service-worker, CSP or IDB version changes. **Pattern** T01 worker request/reply lifecycle.

**Verify** `npm run build` and `node dist/scripts/smoke-projects-browser.js`. If the browser raises an unhandled worker rejection before the handler can reply, capture that separately and stop; do not replace the observed result with the Node stub outcome. **Undo** revert T03. **Commit** `test: characterize a failed browser storage open`.

### T04 / P2 / Low risk / Freeze general-settings request ordering (F05)

**Files** `scripts/settings-ui.ts`. **Needs** G0.

**Steps** In its disposable settings dialog intercept only POST `/api/interface`. Make two distinct edits after the first save has reached the route. Return their own valid full snapshots in reverse order. Record the two POST bodies, order of responses, final applied display settings and the reopened dialog. Include a normal-order control and a close-before-volume-debounce case. Remove interception and restore the starting settings before returning to the caller. If two saves cannot overlap, record that and close F05 without a runtime fix.

**Allowed** freeze observed semantics on the base SHA, inspect the rendered display size/dataset. **Forbidden** assuming that a simulated late reply proves an out-of-order database write, changing debounce, or changing React state. **Pattern** existing simulated delayed reads in `scripts/github-ui.ts`.

**Verify** `npm run build` and `node dist/scripts/smoke-projects-browser.js`, normal control passes twice and reversed fixture is deterministic. **Undo** revert T04. **Commit** `test: capture general settings save ordering`.

### T05 / P2 / Low risk / Keyboard and small-window settings coverage (F06)

**Files** `scripts/settings-ui.ts`. **Needs** G0.

**Steps** Open using focus plus Enter. Check modal accessible name and selected tab. Press ArrowDown/ArrowUp through the existing enabled sections including wrap; check `aria-selected`, active element and panel label. Tab and Shift+Tab stay inside the dialog, Escape returns focus to Settings. Repeat at 390x844 in a separate disposable context/page or restore starting viewport in `finally`. Exercise Chinese and large text with existing controls, restore original language/size and wait for the save before continuing. Assert no page-level horizontal overflow for the specific settings dialog.

**Allowed** assertions for verified behavior. **Forbidden** patch CSS/tab order/translations to make a new assertion pass. A baseline failure is a recorded UX finding needing owner review. **Pattern** `ProjectDialog` native focus and the existing role locators.

**Verify** normal browser smoke; use localized accessible names, not sleep or screenshot-only checks. **Undo** revert T05. **Commit** `test: cover settings keyboard navigation at narrow width`.

### T06 / P2 / Low risk / Check offline assets against the build (F07)

**Files** `scripts/smoke-projects-browser.ts` only. **Needs** normal build.

**Steps** Add one pre-browser check to the existing disposable loopback smoke. Iterate `offlineAssets`. For each URL require 200 and expected MIME; compare response bytes with the built file using the explicit alias map from `src/workspace/server.ts:50`. Verify the fingerprint in `device-worker.js` equals SHA-256 of those **built** bytes in the order in `scripts/build-renderer.ts`, including both CSS files and fonts. Assert every offline URL maps exactly once, and the worker/cache list excludes API resources.

**Allowed** test-only independent expected list/order. **Forbidden** creating a shared runtime manifest, changing cache keys or comparing only filenames. **Pattern** `createHash` in the build script.

**Verify** `npm run build` then `node dist/scripts/smoke-projects-browser.js`. Leave licenses and binary assets intact. **Undo** revert T06. **Commit** `test: verify offline asset bytes and cache fingerprint`.

### T07 / P2 / Low risk / Freeze unexpected HTTP errors and privacy (F08)

**Files** `test/review-fixes.test.ts`. **Needs** G0.

**Steps** Start a temporary server with an existing injected hook that is awaited by a local route, for example a `desktop.chooseProjectFolder` rejection through the project-folder route. Create a fixture project first. Make the hook throw an unrecognized Error with a unique fictitious marker. Verify the route returns 500 and the exact current generic JSON body without the marker. Check a successful GET still works and close the server. Add no logger or global exception handler.

**Allowed** a synthetic hook and contract test. **Forbidden** live filesystem picker, changing error text/type/headers or logging inputs. **Pattern** existing server/status tests in the same file and `test/shutdown.test.ts`.

**Verify** `node --test test/review-fixes.test.ts` and G2. **Undo** revert T07. **Commit** `test: preserve private HTTP failure responses`.

### T08 / P2 / Low risk / Establish dependency advisory status (F09)

**Files** ledger line only, no manifests. **Needs** registry access on the verification machine.

**Steps** Run `npm ls --depth=0 --json`, `npm audit --json`, `npm audit --omit=dev --json`, `npm outdated --json`. Save transient output away from the repo. Record date, SHA, package/version, advisory ID, dependency chain (`npm explain NAME`), shipped vs build-only path, affected ranges and smallest available fix. Check the Electron runtime and bundled sql.js even when classified as dev dependencies. Distinguish an advisory exit code or an outdated-data response from a registry/permission error.

**Allowed** evidence only. **Forbidden** `audit fix`, manifest/lock edits, upgrades, new tokens. **Pattern** pinned manifest and lockfile, official npm advisory output.

**Verify** parse successful reports for both dependency scopes. A network error leaves status unknown; a finding gets a separately scoped decision. **Undo** revert the ledger line. **Commit** `docs: record dependency audit evidence`.

### T09 / P2 / Low risk / Freeze schema compatibility (F10)

**Files** `test/review-fixes.test.ts`. **Needs** G0.

**Steps** Reuse the existing disposable all-schema fixture. In a separate latest-version fixture add one ordinary, non-unique index on a fixture tasks column. Assert `inspectDataFile` accepts it with the current version. Independently confirm an existing missing required table/column case is rejected. SHA-256 the closed source before/after read-only inspection. Also inspect a valid file twice in a row, then a different invalid file of the same version to guard against caching an actual file result.

**Allowed** benign schema objects and read-only contract assertions. **Forbidden** executing active imported content, changing accepted formats, migrations, or real data. **Pattern** `test/review-fixes.test.ts:28`.

**Verify** `node --test test/review-fixes.test.ts test/migration.test.ts` and G2. **Undo** revert T09. **Commit** `test: freeze compatible FocusFlow import schemas`.

### T10 / P3 / Conditional low-risk performance ticket (F11)

**Files** `src/database/data-file.ts` only. **Needs** T09, section 4 measurements on both checkouts, reviewer can inspect same-version rejection.

**Steps** Keep a private module-local **single-entry** cache containing only the last schema version and its read-only expected `type,name,sql` rows. Construct rows from `MIGRATIONS` exactly as today; publish only after successful construction; close the reference DB in `finally`. Replace only construction of the reference rows. Continue opening the actual file, running integrity/FK/format/ID/version checks, reading actual objects and comparing normalized SQL each time. Do not cache user file data, open handles, exceptions or successful inspections.

**Allowed** internal expected metadata and its lifetime. **Forbidden** new public export, trusting a filename, skipping checks or imposing a new rejection. **Pattern** current protected reference DB creation in `inspectDataFile`.

**Verify** T09 and migration/care tests; compare results for versions 1-43, alternating versions, damaged files after a good file, and extra harmless index. Run the section 4 fixture in three fresh Node processes per revision, alternate base/candidate. Proposed retention rule: at least 20% lower median populated repeated-inspection p50 in each paired run, no reproducible cold first-call regression beyond baseline variation, identical accepted/rejected files and error texts. Measure cold first-call in separate fresh processes against copies of the same already-created file. If not met, discard T10. **Undo** revert T10 alone; no on-disk change. **Commit** `perf: reuse expected import schema metadata`.

### T11 / P3 / Low risk / Correct the three GitHub behavior descriptions (F12)

**Files** `docs/ARCHITECTURE.md`, `docs/GITHUB_CONNECTION.md`, `docs/USAGE.md`. **Needs** G0.

**Steps** Locate the three sentences in F12. Update just the automatic Done condition to verified default-branch merge plus closed linked Issue. Explain when an open closing PR moves a step to Review as implemented. Keep manual steps, prerequisites, link destinations, README, product baseline and UI copy intact.

**Allowed** those three existing sentences. **Forbidden** changing the business rule or promising immediate polling. **Pattern** `src/github/issues.ts:21`, `src/sync/service.ts:43`.

**Verify** `node --test test/linked-work.test.ts test/github.test.ts`, `npm run check:language`, `git diff --check`; compare all three documents and match their verbs to the same code path. **Undo** revert T11. **Commit** `docs: clarify when a linked GitHub step finishes`.

### T12 / P3 / Low risk / Correct one obsolete boundary comment (F13)

**Files** `scripts/architecture.ts`. **Needs** G0.

**Steps** Repeat F13's reference search excluding this newly added audit doc. Inspect renderer imports and allowed third-party rules in `allowedDependency`. Replace only the QR exception sentence with an accurate description of the existing renderer import rule. Keep the rule and all test cases unchanged.

**Allowed** one comment line. **Forbidden** deleting modules, exports, licenses, issue-linked TODOs or other comments. **Pattern** adjacent layer descriptions.

**Verify** `git diff -- scripts/architecture.ts` must be comment-only, `node --test test/architecture.test.ts`, `npm run check:boundaries`. **Undo** revert T12. **Commit** `docs: align renderer boundary comment with its rule`.

### T13 / P3 / Low risk / Characterize history parsing (F14)

**Files** `test/task-client.test.ts` only. **Needs** G0.

**Steps** Exercise `parseHabitHistory` and `readHistory` with a fake transport for client reads. Freeze one valid empty response, one real structured history row, an invalid envelope, and an envelope containing a harmless incomplete nested row. Assert the present returned value or exact existing error; keep the last case clearly labeled as compatibility characterization. Run in isolation with any overridden fetch or sender restored in `finally`.

**Allowed** tests only. **Forbidden** broad casts in production, rejecting new values, changing pagination/cursors or supplying default fields. **Pattern** existing client failure tests and `test/review-fixes.test.ts:145`.

**Verify** `node --test test/task-client.test.ts test/insights.test.ts` and G2. **Undo** revert T13. **Commit** `test: characterize history response envelopes`.

### T14 / P2 / Low risk / Add role-specific HTTP contract snapshots

**Files** `test/device-sharing.test.ts` only. **Needs** G0.

**Steps** Reuse the existing simulated transport and paired device fixtures. Add a small table for the **same** resource family through local, enrolled browser and Windows paths: GET project settings (host path vs cleared field), stale settings POST (412 with current visible value), one harmless allowed read, and a Mac-only care action denied remotely. Pin actual code, body keys and redaction for each combination on the base. Compare JSON semantically; normalize only generated IDs, time or chosen temp paths named in the test. Do not call a live network service or use a real device key.

**Allowed** a table of those specific cases. **Forbidden** generating snapshots from implementation constants, accepting any 4xx as equivalent, changing auth order, routes or error wording. **Pattern** `test/device-sharing.test.ts:122` and `:466` tests.

**Verify** `node --test test/device-sharing.test.ts`. Existing listener/receipt tests remain green. **Undo** revert T14. **Commit** `test: freeze shared settings and permission contracts`.

### T15 / P3 / Low risk / Reuse the same request-field reader (F15)

**Files** `src/workspace/server.ts`. **Needs** T07 and T14.

**Steps** At the AI-folder POST branch replace only the inline `input && typeof input === 'object' ? input as Record<string, unknown> : {}` with `requestFields(input)` already declared in the same module. Inspect the two expressions on the current SHA: both preserve object/array identity and map null, booleans, strings and numbers to an empty object. If they differ, stop.

**Allowed** that single initializer. **Forbidden** changing the helper, sharing it with other modules, altering defaults, validators, route order or accepted inputs. **Pattern** the existing device-settings use in the same file.

**Verify** `node --test test/insights.test.ts test/device-sharing.test.ts test/review-fixes.test.ts`, plus G2. The source diff must have one changed runtime line. **Undo** revert T15. **Commit** `refactor: reuse request fields in the AI folder route`.

### Human decisions and gated tickets

These cards are **not authorized by general approval of low-risk work**. Each names one proposed delta or a decision-only task. Decide against the current behavior in sections 2-3. If a different behavior is requested, replace that card with a new atomic specification before editing. For decision-only cards, verify the evidence and record the answer in the ledger; they authorize no runtime implementation. Retain all unrelated T tests.

| Ticket / prerequisite | Allowed files, steps and reference pattern | Pass criterion, prohibited changes, rollback and commit |
|---|---|---|
| **H01 P1** Keep held state on recovery; needs T01 | `src/browser/workspace-worker.ts`, `scripts/smoke-projects-browser.ts`. If approved, in `restore` only, preserve a valid saved failure with a string reason and optional current value on a newly recovered ID. Existing ID keeps its current local entry; an old change without failure remains pending. For malformed optional failure data, keep today's import-as-pending behavior unless the owner explicitly decides otherwise. Replay/receipt IDs and seeds stay untouched. Pattern: `install` constructs the existing failure shape. | Restore current/legacy/raw copies, reopen, confirm held entries are skipped until chosen; normal and duplicate imports keep counts and the Mac sees unrelated changes exactly once. Run T01 and device-sharing/source suites, G2. Do not alter file version, journal layout or conflict choice. Undo: revert H01 and its changed expectations; no automatic rewrite of existing user journals. Commit `fix: retain reviewed conflicts in browser recovery imports`. |
| **H02 P1** Decide how long an unfinished save may own the form; needs T02 | Decision only, ledger. Option A keeps today's timeout and explicit check-before-retry. Option B keeps the **same submitted action** awaiting its worker result after 30 seconds; requires a defined outcome on worker death, tab close/reopen and intentional identical entries. Compare one late commit, one failed commit and two independent equal adds using T02. | No gold standard for crash/restart is implied. Do not introduce a generic content hash or assume a timeout means rollback. Owner must specify pending action UX and restart behavior before any follow-on implementation ticket. Verify T02 plus a signed-off state table for the four cases; rollback ledger line. Commit `docs: record browser save timeout decision`. |
| **H03 P1** Clarify what each export contains; needs T01b | `public/workspace/BrowserConnectionStatus.tsx`, `src/shared/reliability-zh-CN.ts`, `scripts/smoke-projects-browser.ts`. If the owner chooses guidance only, add one short translated line adjacent to archive export actions when there are pending changes: the recovery JSON retains saved changes for review; the working-copy file holds records that could be applied. Match the existing `t` and status paragraphs. | Verify EN/zh-CN at narrow width, same buttons/order/labels, both files reopen with the T01b results and the archive persists. Run T01b and G2. No change to contents, MIME, names, API or permitted actions. A merged/blocked export is a different decision. Undo: revert H03. Commit `fix: explain archived working copy exports`. |
| **H04 P2** Retry after a failed database open; needs T03 | `src/browser/workspace-worker.ts`, `src/browser/workspace-storage.ts` only if a late open needs closing, `scripts/smoke-projects-browser.ts`. If approved, use one shared in-flight/successful storage open; clear the cached promise on rejection. Acquire it lazily for the next normal request. Inspect `onblocked` then `onsuccess`: close a late unused connection from an already rejected attempt. Pattern: existing `runtime()` memoization resets after failure. | T03 now succeeds after one transient failure and two opens; concurrent commands still share one open, persistent failure still shows the original error, archive/journal content and versions unchanged. Run G2, plus Safari first open and offline reopen. No busy polling, silent reset or forced re-pairing. Undo: revert H04. Commit `fix: reopen browser storage after a failed attempt`. |
| **H05 P2** Order general-setting saves; needs T04 to demonstrate a race | `public/workspace/SettingsPanel.tsx`, `scripts/settings-ui.ts`. If approved, serialize already-flushed snapshots in submission order; keep the pending unsent value, 400 ms volume delay and close flush. A rejected save must allow its successor to run. The next UI snapshot must not be replaced by a late completion. Test close and reopen with an in-flight write; if fixing across mounts requires a different ownership boundary, stop and revise this card. | T04 reverse-reply fixture is changed to hold first acknowledgement, assert no second request is submitted yet, release it, then verify both POSTs/last chosen value and the existing alert on a failed write. Verify device-only preferences stay local. No new fields, retries, status or delays on the first change. G2. Undo: revert H05. Commit `fix: keep general settings saves in order`. |
| **H06 P2** Decide unexpected-error diagnostics; needs T07 | Decision only, ledger. Review generic 500 and existing `FOCUSFLOW_SHUTDOWN_TRACE`, native startup reasons and renderer recovery paths. Options: keep current diagnostics, or an explicit opt-in local category/stage. Specify exact fields, retention and removal before implementation. | Give one synthetic failure example containing no original user input, paths, prompts or secrets. T07 body and status remain fixed. No telemetry, request payloads, new log fields, permission requests or root fallback screen in this audit. Roll back ledger line. Commit `docs: record local diagnostic scope`. |
| **H07 P2** Decide extra SQLite objects; needs T09 | Decision only, ledger. Review compatibility with legitimate older exports and backups. Options: keep current required-object check, or define a version-specific policy for extras with a migration/compatibility plan for existing files. Never drop objects or write into the imported source to make it pass. | Specify accepted file classes, errors, recovery and rollback for historical versions. Verify T09 and all migration tests. No format/permission tightening without separate approval. Roll back ledger line. Commit `docs: record import extension compatibility policy`. |
| **H08 P3** Match the visible GitHub hint to behavior; needs T11 | `public/projects/components/StepCard.tsx` and the **one** existing translation dictionary that owns the old key (`src/shared/zh-CN.ts` or `src/shared/reliability-zh-CN.ts`; locate with `git grep` first). If approved, replace the single visible sentence with the agreed English and Chinese versions mentioning the default branch and closed Issue. Search all references before removing an old translation key; leave it if still used. | Existing status transitions and refresh cadence are unchanged. Verify the hint on a synthetic published step in both languages and run linked-work tests, language check and G2. No other copy or layout changes. Undo: revert H08. Commit `fix: clarify the linked step completion hint`. |
| **H09 P3** Decide malformed history behavior; needs T13 | Decision only, ledger. Compare the current top-level-only guards, typed client recipients and known historical payloads. The choice is to preserve the permissive parser or define individual invalid-row behavior and precise user-facing errors. | Decide skip/reject/fallback and exact scope per endpoint before any follow-up. Run T13. Do not alter current API data, field defaults or error copy. Roll back ledger line. Commit `docs: record history validation compatibility decision`. |

## 7. Acceptance, out of scope and owner input

**Source and contract gate** name the base/candidate SHAs, exact commands, OS, versions, ordinary build outcome, tests passed/skipped, fixture profile, request/response diff, and DB/export comparison. Run G0/G2 in the order listed. Use the same dataset and profile mode on old/new builds. Use disposable clones of the synthetic data; never downgrade a real database for a comparison. A failing or unavailable gate remains recorded as such. Results from the alternate resolver, simulated browser, Mac host fixture or a different commit cannot close a native gate.

**Manual matrix once execution is approved** (fresh review profiles, synthetic words, no personal sign-in):

| Surface | Actions | Pass signal |
|---|---|---|
| Windows/macOS standalone | Launch and reopen a named review, check Today/Projects, set a task, undo, enter a habit observation, stop a cross-midnight synthetic timer, edit a project step, close to tray and quit. Check loading/empty, then induce one controlled save error. | No data/profile crossover; same screens, visible text, amounts, day, draft retention and feedback as base. Startup ready signal and shutdown stages match. Notify/reminder behavior checked only with a disposable native profile. |
| Mac host + Windows replica | Pair once, allow first sync, add separate edits, take Mac offline, restart Windows, edit again, bring Mac back, retry after a lost reply; create and review a same-note conflict. | Local replica remains usable after seeding; status in Settings, no ordinary disconnect banner; independent edits arrive once; both conflicting versions recoverable; authority switch does not silently upload. |
| iPhone/iPad Safari | First link on approved private network, one-time trust if required, wait for offline shell/seed. Reopen installed shell offline, edit, then reconnect. Use two tabs, export raw and working copies, restore, and explicitly switch authority in a disposable fixture. | Existing UI flow, stable enrollment, journal persists across restart, both copies have documented semantics, denied permission/storage failure is visible; normal reconnect requires no new invitation. Record Safari version and storage mode. |
| UX / accessibility | Both languages, narrow phone and desktop, large text, reduced motion, keyboard-only entry, Tab/Shift+Tab, arrows, Escape, busy/empty/error, and text with user-entered Unicode. Read a dialog title, status, alert and conflict choices with VoiceOver or Narrator. | Record actual role/name/focus and what was announced. Compare screenshots/accessibility snapshots with the same data/viewport/locale. Compare static text exactly; mask only named dynamic IDs/dates. A new visible or spoken change needs approval. |
| Data, CLI and external integration | Export native JSON, CSV and `.focusflow` plus browser recovery JSON and working-copy SQLite as applicable, import a valid older checked snapshot, refuse a broken one, reopen. Inspect the recovery file and active file independently; exercise mocked GitHub refresh/publication and a local AI-folder write. | Stable IDs, units, user text, FK/checksum, file formats, host paths, access rules and protected credentials. Older files still open, damaged replacement leaves the active DB intact. Preserve accepted CLI flags, logs and error shapes. |
| Performance | Repeat section 4 with same Node/CPU/storage/seed; compare raw samples and output digests. For renderer/native startup, measure launch-to-ready and navigation-to-ready/paint on a matching installed version, at least 10 fresh and 10 warm runs per platform separately. Collect installed file sizes and long-lived memory only when the proper build exists. | Record distributions, bytes and environment, including different device models. No claims of a renderer/size/sync speedup without comparable before/after runs. Only T10 has a proposed optimization and retention threshold. |

**Do not do** no framework/build replacement, dependency upgrade, destructive cleanup, schema/migration or replica protocol change; do not rewrite entry points/router/controllers, change authentication/trust/permissions, disable sandbox/TLS, invalidate active pairings, deduplicate notes by text, add banners, caches of user file validation, forced diagnostics, new persistence formats, generic telemetry or new paid/hosted services. Keep every documented or potentially external CLI/env/URL, compatibility shim, license, issue-linked TODO and migration. Preserve the four manual workflows. No release or public implementation PR before approval.

**What the owner can decide**

1. Whether to approve the low-risk batches. No credentials, real DB, backup, or personal text are required.
2. For H01/H03, should imported held edits stay pending **manual review**, and should the export UI explicitly describe what the two file types contain? Existing evidence and the exact changed behavior are in F01/F03.
3. For H02, should a slow still-running save keep ownership of the form? Specify what the user should see after a timeout, closing the tab, or reopening it. Identical intentional adds must remain possible. H05 also needs a positive baseline reproduction before considering ordering changes.
4. If device acceptance is desired, provide supported Windows/macOS and iOS/iPadOS/Safari versions (and private CA or configured public certificate). For performance priorities, synthetic task/project counts or a target latency suffice. Device checks, dependency audit, ordinary build and pinned Chromium E2E are outstanding; no personal data is needed.
5. H06/H07/H09 can remain undecided indefinitely. Existing logging, accepted file structure and parser tolerance stay the baseline until the owner specifies otherwise.
