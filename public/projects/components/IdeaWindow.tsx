import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { placeOf } from '../../../src/shared/path.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { ProjectDialog } from './ProjectDialog.tsx';

// Notes something for a later stage, so it can be out of mind until then.
export function IdeaWindow({ view, state, onClose }: { view: ProjectView; state: ProjectController; onClose(): void }) {
  const place = placeOf(view), later = view.milestones.filter(stage => !stage.finishedAt && stage.id !== place.stage?.id);
  const [text, setText] = useState('');
  const [stage, setStage] = useState(later[0]?.id ?? '');
  return <ProjectDialog title={t("An idea for later")} locked={state.busy} onClose={onClose}>
    <form className="step-form" onSubmit={event => {
      event.preventDefault();
      void state.run(() => client.addIdea(view.selectedProjectId!, text, stage || null), 'Noted. It shows up when its stage comes.').then(saved => { if (saved) onClose(); });
    }}>
      <textarea rows={3} value={text} maxLength={1000} required autoFocus disabled={state.busy} aria-label={t("An idea for later")} onChange={event => setText(event.target.value)} />
      {later.length > 0 && <label className="field">{t("For which stage")}<select value={stage} disabled={state.busy} onChange={event => setStage(event.target.value)}>
        {later.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}<option value="">{t("Not sure yet")}</option></select></label>}
      {state.error && <p role="alert" className="error">{t(state.error)}</p>}
      <div className="care-actions"><button className="primary" disabled={state.busy || !text.trim()}>{t("Note it")}</button></div>
    </form>
  </ProjectDialog>;
}
