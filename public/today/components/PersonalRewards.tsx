import { t } from '../../workspace/locale.ts';
import { Loading } from '../../workspace/Loading.tsx';
import { useState } from 'react';
import { points } from '../../../src/shared/personal.ts';
import type { ActivityEntry, Reward } from '../../../src/shared/personal.ts';
import type { PersonalController } from '../usePersonal.ts';
import { CloseIcon, PencilIcon, StarIcon, UndoIcon } from './Icons.tsx';
import type { HistoryPoint } from '../../../src/shared/history.ts';
import { dateText } from '../view-options.ts';
import { HistoryBrowser } from './HistoryBrowser.tsx';

function RewardForm({ initial, state, onClose }: { initial: Reward; state: PersonalController; onClose: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [cost, setCost] = useState(String(initial.cost / 100));
  return <form className="inline-settings reward-form glass" onSubmit={async event => {
    event.preventDefault();
    if (await state.mutate('reward', { ...draft, cost: Math.round(Number(cost) * 100) })) onClose();
  }}>
    <label>{t("Name")} <input required maxLength={160} value={draft.title} autoFocus onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
    <label>{t("Cost")} <input type="number" required min=".01" max="1000000" step=".01" value={cost} onChange={event => setCost(event.target.value)} /></label>
    <label>{t("Note")} <input value={draft.note} maxLength={500} onChange={event => setDraft({ ...draft, note: event.target.value })} /></label>
    <label className="check-label"><input type="checkbox" checked={draft.onceOnly} onChange={event => setDraft({ ...draft, onceOnly: event.target.checked })} /> {t("Redeem once")}</label>
    <div className="actions"><button type="button" className="secondary-button" disabled={state.busy} onClick={onClose}>{t("Cancel")}</button>
      <button className="primary" disabled={state.busy}>{t("Save reward")}</button></div>
  </form>;
}

export function RewardShop({ state }: { state: PersonalController }) {
  const [editing, setEditing] = useState<Reward>();
  const [redeeming, setRedeeming] = useState<{ item: Reward; id: string }>();
  // Archived rewards leave the shop for good, so archiving takes a second click.
  const [archiving, setArchiving] = useState<string>();
  const data = state.data;
  if (!data) return state.error ? null : <Loading label={t('Loading rewards.')} />;
  return <section className="rewards-shop" aria-label={t("Rewards shop")}>
    <div className="rewards-heading glass">
      <p><strong>{points(data.balance)}</strong> {t(data.balance === 100 ? 'point available' : 'points available')}</p>
      <p className="group-note">{t("Choose rewards you genuinely look forward to. They make the habit worth repeating.")}</p>
      {!editing && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setEditing({
        id: crypto.randomUUID(), title: '', cost: 3000, note: '', onceOnly: false, archived: false, used: false,
      })}>{t("Add reward")}</button>}
    </div>
    {editing && <RewardForm key={editing.id} initial={editing} state={state} onClose={() => setEditing(undefined)} />}
    {data.rewards.length === 0 && !editing && <p className="list-note">{t("Add a reward to work toward, such as a favorite meal or an hour of gaming.")}</p>}
    {data.rewards.length > 0 && <ul className="reward-list glass">{data.rewards.map(item => {
      const share = Math.min(1, Math.max(0, data.balance) / item.cost);
      return <li className="reward-row" key={item.id}>
        <div className="reward-info">
          <strong>{item.title}</strong>
          <p>{t('{0} points', points(item.cost))}{item.note ? ' · ' + item.note : ''}{data.preferences.pinnedReward === item.id ? t(' · Pinned') : ''}</p>
          <span className="meter" aria-hidden="true"><span style={{ transform: `scaleX(${share})` }} /></span>
        </div>
        {redeeming?.item.id === item.id ? <div className="confirm-actions">
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setRedeeming(undefined)}>{t("Cancel")}</button>
          <button type="button" className="primary" disabled={state.busy} onClick={async () => {
            if (await state.mutate('redeem', { id: redeeming.id, subject: item.id, cost: redeeming.item.cost })) setRedeeming(undefined);
          }}>{t("Spend")} {t('{0} points', points(redeeming.item.cost))}</button>
        </div> : archiving === item.id ? <div className="confirm-actions" role="group" aria-label={t("Archive {0}?", item.title)}>
          <span>{t("Remove from the shop? History stays.")}</span>
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setArchiving(undefined)}>{t("Keep")}</button>
          <button type="button" className="danger-button" disabled={state.busy} onClick={async () => {
            if (await state.mutate('reward', { ...item, archived: true })) setArchiving(undefined);
          }}>{t("Archive")}</button>
        </div> : <div className="row-actions">
          <button type="button" className="secondary-button" disabled={state.busy || data.balance < item.cost || (item.onceOnly && item.used)}
            onClick={() => setRedeeming({ item, id: crypto.randomUUID() })}>
            {item.onceOnly && item.used ? t('Redeemed') : data.balance < item.cost ? t('{0} points to go', points(item.cost - data.balance)) : t('Redeem')}
          </button>
          <button type="button" className={`icon-button star ${data.preferences.pinnedReward === item.id ? 'on' : ''}`} disabled={state.busy} aria-pressed={data.preferences.pinnedReward === item.id}
            aria-label={t("Pin {0}", item.title)} title={data.preferences.pinnedReward === item.id ? t('Unpin') : t('Pin')} onClick={() => void state.mutate('pin', {
              pinnedReward: data.preferences.pinnedReward === item.id ? '' : item.id,
            })}><StarIcon /></button>
          <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Edit {0}", item.title)} title={t("Edit")} onClick={() => setEditing(item)}><PencilIcon /></button>
          <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Archive {0}", item.title)} title={t("Archive")}
            onClick={() => setArchiving(item.id)}><CloseIcon /></button>
        </div>}
      </li>;
    })}</ul>}
    <HistoryBrowser kind="points" today={data.day} revision={data} render={page => <ActivityHistory state={state} page={page} />} />
  </section>;
}

const bonusLabels = { goal: 'Goal bonus', round: 'Round bonus', chain: 'Chain bonus' } as const;

export function ActivityHistory({ state, page }: { state: PersonalController; page: HistoryPoint[] }) {
  const [edit, setEdit] = useState<{ entry: ActivityEntry; id: string; minutes: string; day: string }>();
  // Undo is permanent for that entry, so it takes a second click.
  const [undoing, setUndoing] = useState<string>();
  return <section className="activity-history"><h2>{t("Points history")}</h2>
    {!page.length && <p className="list-note">{t("No points activity yet.")}</p>}
    {!!page.length && <ul className="reward-list glass">{page.map(entry => {
      const undone = !!entry.reversed;
      // Rounds and an old chain bonus follow their activity, so only the activity can be corrected or undone.
      const original = entry.kind === 'redeem' || entry.kind === 'earn' && entry.bonus !== 'round' && entry.bonus !== 'chain';
      return <li key={entry.id} className="reward-row">
        <div className="reward-info"><strong>{entry.title}</strong><p>{[dateText(entry.day),
          t(entry.kind === 'reverse' ? 'Undone' : entry.kind === 'edit' ? 'Corrected' : entry.kind === 'redeem' ? 'Redeemed' : entry.bonus ? bonusLabels[entry.bonus] : 'Earned'),
          (entry.amount > 0 ? '+' : entry.amount < 0 ? '-' : '') + t('{0} points', points(Math.abs(entry.amount))), entry.minutes ? t(entry.unit === 'count' ? '{0} counts' : '{0} min', entry.minutes) : ''].filter(Boolean).join(' · ')}</p></div>
        {original && !undone && (undoing === entry.id ? <div className="confirm-actions" role="group" aria-label={t("Undo {0}?", entry.title)}>
          <span>{entry.kind === 'redeem' ? t('Refund these points?') : t('Remove these points?')}</span>
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setUndoing(undefined)}>{t("Keep")}</button>
          <button type="button" className="danger-button" disabled={state.busy} onClick={async () => {
            if (await state.mutate('reverse', { subject: entry.id, id: crypto.randomUUID() })) setUndoing(undefined);
          }}>{t("Undo")}</button>
        </div> : <div className="row-actions">
          {entry.minutes > 0 && <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Correct the log of {0}", entry.title)} title={t("Correct log")} onClick={() => setEdit({
            entry, id: crypto.randomUUID(), day: entry.day, minutes: String(entry.minutes + entry.correction),
          })}><PencilIcon /></button>}
          <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Undo {0}", entry.title)} title={t("Undo")} onClick={() => setUndoing(entry.id)}><UndoIcon /></button>
        </div>)}
        {edit?.entry.id === entry.id && <form className="inline-settings" onSubmit={async event => {
          event.preventDefault();
          if (await state.mutate('edit', { subject: entry.id, id: edit.id, day: edit.day, minutes: Number(edit.minutes) })) setEdit(undefined);
        }}><label>{t(entry.unit === 'count' ? "Counts" : "Minutes")} <input type="number" min="1" max="1440" step="1" required value={edit.minutes}
          onChange={event => setEdit({ ...edit, minutes: event.target.value })} /></label>
          <label>{t("Activity date")} <input type="date" required value={edit.day} max={state.data?.day}
            onChange={event => setEdit({ ...edit, day: event.target.value })} /></label>
          <div className="actions"><button type="button" className="secondary-button" onClick={() => setEdit(undefined)}>{t("Cancel")}</button>
            <button className="primary" disabled={state.busy}>{t("Save correction")}</button></div>
        </form>}
      </li>;
    })}</ul>}
  </section>;
}
