import { t } from '../../workspace/locale.ts';
import { addDays, localDay } from '../../../src/shared/calendar.ts';
import type { DayMark, HabitHistory } from '../../../src/shared/history.ts';
import { dateText } from '../view-options.ts';

const markText: Record<DayMark, string> = { goal: 'Goal met', maintain: 'Maintained', check: 'Checked in', low: 'Started',
  rest: 'Rest day', missed: 'Missed' };

// About half a year as a grid: a column per week from Monday, a square per day. A missed day is an
// empty square, like a day before the habit began: the grid shows what was done.
export function Heatmap({ habit, from, to }: { habit: HabitHistory; from: string; to: string }) {
  const first = addDays(from, -((new Date(from + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const days: string[] = [];
  for (let day = first; day <= to; day = addDays(day, 1)) days.push(day);
  return <div className="heatmap" role="img" aria-label={t("{0}: the last six months", habit.title)}>
    {days.map(day => {
      const mark = day < from ? undefined : habit.days[day];
      return <i key={day} data-mark={mark ?? ''} title={dateText(day) + (mark ? ' · ' + t(markText[mark]) : '')} />;
    })}
  </div>;
}

export function HeatmapLegend() {
  return <p className="heatmap-legend" aria-hidden="true">{t("Less")}<i />{(['low', 'check', 'maintain', 'goal'] as const).map(mark => <i key={mark} data-mark={mark} />)}{t("More")}
    <span><i data-mark="rest" />{t("Rest day")}</span></p>;
}

// Habits that graduated or stopped keep their days, and can start again.
export function StoppedHabits({ habits, from, to, busy, onResume }: { habits: HabitHistory[]; from: string; to: string; busy: boolean; onResume(id: string, title: string): Promise<void> }) {
  return <ul className="stopped-habits">{habits.map(habit => <li key={habit.id}>
    <div className="heatmap-heading"><strong>{habit.title}</strong>
      <span className="task-meta">{t("Stopped {0}", dateText(localDay(new Date(habit.stoppedAt!))))}</span>
      <button type="button" className="quiet-button" disabled={busy} onClick={() => void onResume(habit.id, habit.title)}>{t("Start again")}</button></div>
    <Heatmap habit={habit} from={from} to={to} />
  </li>)}</ul>;
}
