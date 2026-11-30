import { t } from '../../workspace/locale.ts';
import type { ExecutionMode } from '../../../src/shared/projects.ts';

export function ExecutionChoice({ id, value, disabled, onChange }: {
  id: string; value: ExecutionMode; disabled: boolean; onChange(value: ExecutionMode): void;
}) {
  return <>
    <label htmlFor={id}>{t("Work type")}</label>
    <select id={id} value={value} disabled={disabled}
      onChange={event => onChange(event.target.value as ExecutionMode)}>
      <option value="manual">{t("Anything")}</option><option value="codex">{t("Code")}</option>
    </select>
    <p className="project-description">{t("A code ticket can be handed to your AI app and sent to GitHub. Both wait for your click.")}</p>
  </>;
}
