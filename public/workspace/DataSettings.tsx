import { t } from './locale.ts';
import { SettingsNote } from './SettingsNote.tsx';
import { useEffect, useState } from 'react';
import { backupNow, cancelImport, chooseBackupFolder, chooseDataFolder, chooseImport, clearBackupFolder, defaultDataFolder, exportData, importData,
  moveData, readCare, removeSavedKeys, revealData, saveCarePreferences } from '../../src/client/care.ts';
import type { CareStatus, DataImport, DataMove, DataMoveMode } from '../../src/shared/care.ts';

const when = (iso: string) => new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
const failed = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback;

type Place = 'start' | 'file' | 'backups' | 'export' | 'keys';

// Backups, export, reminders and the data file all take effect at once. Settings reads them once
// and shares them between its sections. The note keeps the section it belongs to; a failed first read has none.
export function useCare(enabled = true) {
  const [status, setStatus] = useState<CareStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ at: Place | null; message?: string; error?: string } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void readCare().then(value => { if (active) setStatus(value); }).catch(() => { if (active) setNote({ at: null, error: 'Could not read backup settings.' }); });
    return () => { active = false; };
  }, [enabled]);
  const fail = (at: Place, failure: unknown) => setNote({ at, error: failed(failure, 'Could not finish this action.') });
  async function run<T>(at: Place, work: () => Promise<T>, done?: (value: T) => string): Promise<T | undefined> {
    setBusy(true); setNote(null);
    try {
      const value = await work();
      if (value && typeof value === 'object' && 'dataFile' in value) setStatus(value as unknown as CareStatus);
      if (done) setNote({ at, message: done(value) });
      return value;
    } catch (failure) { fail(at, failure); return undefined; }
    finally { setBusy(false); }
  }
  return { status, busy, note, run, fail, setBusy, clearNote: () => setNote(null) };
}
type Care = ReturnType<typeof useCare>;

const Feedback = ({ care, at }: { care: Care; at: Place | null }) =>
  care.note?.at === at ? <SettingsNote message={care.note.message} error={care.note.error} /> : null;

export function ReminderSettings({ care }: { care: Care }) {
  const { status } = care;
  return <>
    <section className="settings-section" aria-labelledby="settings-start">
      <h3 id="settings-start">{t("Start and reminders")}</h3>
      {status && status.loginItem !== null && <label className="toggle-row"><input type="checkbox" checked={!!status.loginItem} disabled={care.busy}
        onChange={event => void care.run('start', () => saveCarePreferences({ loginItem: event.target.checked }))} />{t("Start NorthStar quietly when I sign in to this computer")}</label>}
      <label className="toggle-row"><input type="checkbox" checked={!!status?.reminders} disabled={care.busy || !status}
        onChange={event => void care.run('start', () => saveCarePreferences({ reminders: event.target.checked }))} />{t("Remind me of habits at their planned time")}</label>
      <p className="group-note">{t("A reminder comes at a habit's planned time until it is checked in, and at 8 PM for habits still open. Paused habits stay quiet.")}</p>
      <Feedback care={care} at="start" />
    </section>
    <Feedback care={care} at={null} />
  </>;
}

// The data file: where it is, moving it to another folder, and importing another data file. Each
// change is confirmed first, then the app restarts; nothing is deleted.
function DataFile({ care, status }: { care: Care; status: CareStatus }) {
  const [move, setMove] = useState<DataMove | null>(null);
  const [incoming, setIncoming] = useState<DataImport | null>(null);
  const [restarting, setRestarting] = useState(false);
  async function apply(work: () => Promise<void>) {
    care.setBusy(true); care.clearNote();
    try { await work(); setRestarting(true); }
    catch (failure) { care.fail('file', failure); care.setBusy(false); }
  }
  const choosing = !!move || !!incoming;
  return <section className="settings-section" aria-labelledby="settings-data-file">
    <h3 id="settings-data-file">{t("Data file")}</h3>
    <p className="group-note">{t(status.defaultData ? "Your tasks, habits and settings are one file in the default folder:" : "Your tasks, habits and settings are one file in:")}</p>
    <p className="care-path">{status.dataFile}</p>
    {restarting ? <p role="status" className="care-message">{t("Restarting NorthStar...")}</p>
      : move ? <div className="care-confirm" role="group" aria-label={t("Use this folder")}>
        <p className="care-path">{move.directory}</p>
        <p>{move.existing ? t("This folder already has NorthStar data, last changed {0}.", when(move.existing))
          : t("NorthStar copies your data here with a verified backup, then restarts. The current folder keeps its copy.")}</p>
        {move.existing && <p className="group-note">{t("Replacing keeps the data that was there as a backup file in its backups folder.")}</p>}
        <div className="actions">
          <button type="button" className="secondary-button" disabled={care.busy} onClick={() => setMove(null)}>{t("Cancel")}</button>
          {move.existing ? <>
            <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void apply(() => moveData(move, 'replace'))}>{t("Replace it with my current data")}</button>
            <button type="button" className="primary" disabled={care.busy} onClick={() => void apply(() => moveData(move, 'switch' satisfies DataMoveMode))}>{t("Use the data there")}</button>
          </> : <button type="button" className="primary" disabled={care.busy} onClick={() => void apply(() => moveData(move, 'copy'))}>{t("Copy and restart")}</button>}
        </div>
      </div>
      : incoming ? <div className="care-confirm" role="group" aria-label={t("Import this file")}>
        <p className="care-path">{incoming.file}</p>
        <p>{t("Import the checked copy of this file, last changed {0}? Your current data is kept in the backups folder, then NorthStar restarts.", when(incoming.changedAt))}</p>
        <div className="actions">
          <button type="button" className="secondary-button" disabled={care.busy} onClick={() => { void care.run('file', () => cancelImport(incoming)); setIncoming(null); }}>{t("Cancel")}</button>
          <button type="button" className="primary" disabled={care.busy} onClick={() => void apply(() => importData(incoming))}>{t("Import and restart")}</button>
        </div>
      </div>
      : <div className="actions">
        {status.canReveal && <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void care.run('file', revealData)}>{t("Open the folder")}</button>}
        {status.canMoveData && <button type="button" className="secondary-button" disabled={care.busy}
          onClick={() => void care.run('file', chooseDataFolder).then(value => { if (value) setMove(value); })}>{t("Move to another folder")}</button>}
        {status.canImport && <button type="button" className="secondary-button" disabled={care.busy}
          onClick={() => void care.run('file', chooseImport).then(value => { if (value) setIncoming(value); })}>{t("Import a data file")}</button>}
        {status.canMoveData && !status.defaultData && <button type="button" className="secondary-button" disabled={care.busy}
          onClick={() => void care.run('file', defaultDataFolder).then(value => { if (value) setMove(value); })}>{t("Use the default folder")}</button>}
      </div>}
    <Feedback care={care} at="file" />
    {!choosing && !restarting && <p className="group-note">{t("Keep the data file on this computer or a drive that stays connected. For a cloud drive such as OneDrive, choose it as the backup folder instead: syncing a file in use can damage it.")}</p>}
  </section>;
}

export function DataSettings({ care }: { care: Care }) {
  const { status } = care;
  const exported = (files: string[]) => files.length ? t('Exported to {0}', files.join(', ')) : '';
  if (!status) return <Feedback care={care} at={null} />;
  return <>
    <DataFile care={care} status={status} />
    <section className="settings-section" aria-labelledby="settings-backups">
      <h3 id="settings-backups">{t("Backups")}</h3>
      <div className="field-stack"><label htmlFor="settings-backup-mode">{t("Back up")}</label><select id="settings-backup-mode" value={status.backupMode} disabled={care.busy}
        onChange={event => void care.run('backups', () => saveCarePreferences({ backupMode: event.target.value === 'quit' ? 'quit' : 'daily' }))}>
        <option value="daily">{t("Once a day")}</option><option value="quit">{t("Each time NorthStar quits")}</option>
      </select></div>
      <p className="group-note">{t("NorthStar keeps the last 30 backups beside your data.")}{' '}
        {status.lastBackup ? t("Last backup: {0}.", when(status.lastBackup)) : t("No backup yet.")}</p>
      <div className="actions">
        <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void care.run('backups', backupNow, () => t('Backup saved.'))}>{t("Back up now")}</button>
      </div>
      <p className="group-note">{status.folder ? t("Each backup is also copied to {0}.", status.folder)
        : t("Choose a folder that a cloud drive syncs, such as OneDrive, to keep a copy off this computer.")}</p>
      {status.canChooseFolder && <div className="actions">
        <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void care.run('backups', chooseBackupFolder)}>
          {t(status.folder ? "Change backup folder" : "Choose backup folder")}</button>
        {status.folder && <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void care.run('backups', clearBackupFolder)}>{t("Stop copying")}</button>}
      </div>}
      {status.folderError && <p role="alert">{t(status.folderError)}</p>}
      <Feedback care={care} at="backups" />
    </section>
    <section className="settings-section" aria-labelledby="settings-export">
      <h3 id="settings-export">{t("Export")}</h3>
      <p className="group-note">{t("A data file is one complete copy you can import again. JSON has everything as text; CSV has tasks and points as tables for a spreadsheet.")}</p>
      <div className="actions">
        <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void care.run('export', () => exportData('file'), exported)}>{t("Export a data file")}</button>
        <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void care.run('export', () => exportData('json'), exported)}>{t("Export JSON")}</button>
        <button type="button" className="secondary-button" disabled={care.busy} onClick={() => void care.run('export', () => exportData('csv'), exported)}>{t("Export CSV")}</button>
      </div>
      <Feedback care={care} at="export" />
    </section>
    {status.savedKeys && <section className="settings-section" aria-labelledby="settings-keys">
      <h3 id="settings-keys">{t("Keys from earlier versions")}</h3>
      <p className="group-note">{t("Earlier versions of NorthStar saved AI keys or a Codex sign-in, protected by your operating system. Nothing uses them any more.")}</p>
      <div className="actions"><button type="button" className="danger-button" disabled={care.busy} onClick={() => void care.run('keys', removeSavedKeys, () => t('Deleted.'))}>{t("Delete them")}</button></div>
    </section>}
    {/* Outside its section, which goes away once the keys are deleted. */}
    <Feedback care={care} at="keys" />
  </>;
}
