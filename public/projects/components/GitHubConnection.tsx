import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import type { GitHubStatus, GitHubRepository } from '../../../src/shared/github.ts';
import { createGitHubClient } from '../../../src/client/github.ts';

const client = createGitHubClient();
export function GitHubConnection({ projectId, onRepository }: { projectId: string; onRepository?(value: GitHubRepository | null): void }) {
  const [status, setStatus] = useState<GitHubStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [clientId, setClientId] = useState('');
  const [personalToken,setPersonalToken]=useState('');
  const [tokenConsent,setTokenConsent]=useState(false);
  const [name, setName] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const mounted = useRef(true);
  const generation = useRef(0);
  const busyRef = useRef(false);
  useEffect(() => { onRepository?.(status?.repository ?? null); }, [status, onRepository]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++generation.current; };
  }, []);
  useEffect(() => {
    let active = true;
    const token = ++generation.current;
    void client.read(projectId).then(value => {
      if (active && mounted.current && token === generation.current && !busyRef.current) {
        setStatus(value); setClientId(value.clientId); setError('');
      }
    }, () => {
      if (active && mounted.current && token === generation.current && !busyRef.current) {
        setError('Could not read GitHub connection. Retry later.');
      }
    });
    return () => { active = false; };
  }, [projectId, refresh]);
  async function act(action: string, value?: unknown) {
    if (busyRef.current) return;
    busyRef.current = true;
    const token = ++generation.current;
    setBusy(true); setError('');
    try {
      const next = await client.act(projectId, action, value);
      if (mounted.current && token === generation.current) { setStatus(next); setConfirmed(false); }
    } catch (failure) {
      if (mounted.current && token === generation.current) {
        setError(failure instanceof Error ? failure.message : 'Could not change GitHub connection.');
      }
    } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  }
  useEffect(() => {
    if (!status?.userCode || busy) return;
    const timer = setTimeout(() => { void act('poll'); }, Math.max(1000, status.nextPollAt - Date.now()));
    return () => clearTimeout(timer);
  }, [status, busy, projectId]);
  const [setup, setSetup] = useState(false), [token, setToken] = useState(false);
  const settings = setup || !!status && (!status.connected || !!status.userCode);
  return <section className="settings-section github-connection" aria-label={t("GitHub connection")}>
      <h3>{t("GitHub connection")}</h3>
      <p className="github-hint">{t("Link this project to its code repository. Connecting creates no Issues, branches or pull requests.")}</p>
      {error && <div className="error" role="alert">{t(error)}
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setRefresh(value => value + 1)}>{t("Retry connection")}</button>
      </div>}
      <p className="feedback" role="status" aria-live="polite">{t(status?.message ?? 'Loading GitHub connection.')}</p>
      {status?.available && <fieldset disabled={busy} aria-busy={busy}>
        <legend className="sr-only">{t("Project repository")}</legend>
        <div className="github-account-row">
          <p>{t("Account:")} <strong>{status.account ?? t('Not connected')}</strong></p>
          <span className="github-badge" data-connected={status.connected}>{status.connected ? t('Connected') : t('Not connected')}</span>
        </div>
        {status.repository && <div className="github-linked">
          <span className="github-field-title">{t("Linked repository")}</span>
          <strong>{status.repository.fullName}</strong>
          <span className="github-visibility">{status.repository.private ? t('Private') : t('Public')}</span>
        </div>}
        {status.connected && <section className="github-repository" aria-label={t("Choose a repository")}>
          <div className="github-section-heading">
            <h3>{t("Project repository")}</h3>
            <button type="button" className="secondary-button" onClick={() => void act('check')}>{t("Check account and repositories")}</button>
          </div>
          <label htmlFor={'github-repository-' + projectId}>{t("GitHub URL or owner/name")}</label>
          {!status.repository && <button type="button" className="secondary-button" disabled={busy} onClick={async () => {
            try {
              const response = await fetch('/api/projects/' + projectId + '/repository-suggestion');
              const item = await response.json() as { name?: string };
              if (response.ok && item.name) setName(item.name);
              else setError('Save a local GitHub repository folder in project settings or enter its URL.');
            } catch { setError('Could not read the local Git remote.'); }
          }}>{t("Use local Git remote")}</button>}
          <div className="github-input-row">
            <input id={'github-repository-' + projectId} value={name} maxLength={140} placeholder={t("owner/repository")}
              autoCapitalize="none" spellCheck={false} onChange={event => {
                setName(event.target.value); setConfirmed(false);
                setStatus(current => current ? { ...current, preview: null } : current);
              }} list={'github-repositories-' + projectId} />
            <button type="button" className="secondary-button" disabled={!name.trim()} onClick={() => void act('inspect', { name })}>{t("Inspect repository")}</button>
          </div>
          <datalist id={'github-repositories-' + projectId}>{status.repositories.map(repo => <option key={repo.id} value={repo.fullName}>{repo.private ? t('Private') : t('Public')}</option>)}</datalist>
          {status.preview && <div className="github-preview">
            <div className="github-section-heading">
              <strong>{status.preview.fullName}</strong>
              <span className="github-visibility">{status.preview.private ? t('Private repository') : t('Public repository')}</span>
            </div>
            <p className="github-hint">{t("Check the full name and visibility before linking this repository.")}</p>
            <button type="button" className="github-confirm" aria-pressed={confirmed}
              aria-label={t("I confirm this repository for this project.")} onClick={() => setConfirmed(value => !value)}>
              <span>{confirmed ? t('Repository confirmed') : t('Confirm this repository for this project')}</span>
              <span className="github-choice-state" aria-hidden="true">{confirmed ? t('Confirmed') : t('Confirm')}</span>
            </button>
            <div className="actions">
              <button type="button" className="primary" disabled={!confirmed}
                onClick={() => void act('connect', { confirmed, repositoryId: status.preview!.id })}>{t("Connect repository")}</button>
            </div>
          </div>}
        </section>}
        <div className="github-settings">
          {status.connected && !status.userCode && <button type="button" className="secondary-button" aria-expanded={setup} onClick={() => setSetup(!setup)}>{t("Connection settings")}</button>}
          {settings && <div className="github-settings-body">
            <label htmlFor={'github-client-' + projectId}>{t("GitHub App client ID")}</label>
            <input id={'github-client-' + projectId} value={clientId} maxLength={100} autoCapitalize="none" spellCheck={false}
              onChange={event => setClientId(event.target.value)} />
            <p className="github-hint">{t("Use your GitHub App with device flow enabled. It needs repository metadata. Sending a step also needs Issues write access, and following its pull request needs Pull requests read access. No client secret is needed.")}</p>
            <div className="actions">
              {!status.userCode && <button type="button" className="secondary-button" disabled={!clientId.trim()}
                onClick={() => void act('start', { clientId })}>{t("Authorize GitHub")}</button>}
              <a href="https://github.com/settings/apps" target="_blank" rel="noreferrer">{t("GitHub App settings")}</a>
            </div>
            {status.userCode && <div className="github-device">
              <p>{t("Device code:")} <strong>{status.userCode}</strong></p>
              <p className="github-hint">{t("Enter the code at GitHub and review the App name, permissions and repository access.")}</p>
              <div className="actions">
                <a className="secondary-button" href="https://github.com/login/device" target="_blank" rel="noreferrer">{t("Enter code at GitHub")}</a>
                <button type="button" className="secondary-button" onClick={() => void act('cancel')}>{t("Cancel authorization")}</button>
              </div>
            </div>}
            <button type="button" className="secondary-button" aria-expanded={token} onClick={() => setToken(!token)}>{t("Use a fine-grained GitHub token instead")}</button>
            {token && <>
              <p>{t("Create a token for only the selected repository. It needs Metadata. Sending a step also needs Issues write access, and following its pull request needs Pull requests read access.")}</p>
              <p><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">{t("Create a fine-grained token at GitHub")}</a></p>
              <label>{t("Fine-grained token")}<input type="password" value={personalToken} autoComplete="off" maxLength={1100} spellCheck={false} onChange={event=>setPersonalToken(event.target.value)} /></label>
              <label><input type="checkbox" checked={tokenConsent} onChange={event=>setTokenConsent(event.target.checked)} />{t("Protect this token with my operating system and save it on this computer.")}</label>
              <div className="actions"><button type="button" className="secondary-button" disabled={!personalToken||!tokenConsent} onClick={()=>{const token=personalToken;setPersonalToken('');setTokenConsent(false);void act('token',{token,confirmed:true});}}>{t("Connect with token")}</button></div>
            </>}
          </div>}
        </div>
        <div className="github-disconnect">
          <div className="actions"><button type="button" className="secondary-button delete" onClick={() => void act('disconnect')}>{t("Disconnect this profile")}</button></div>
          <p className="github-hint">{t("Removes saved GitHub access in this profile. Repository links and project tasks stay for when you reconnect. Revoke remote authorization separately in GitHub App settings.")}</p>
        </div>
      </fieldset>}
  </section>;
}
