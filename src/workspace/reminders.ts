import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { calendarTimeZone } from '../shared/calendar.ts';
import { translate } from '../shared/translate.ts';
import { EVENING_REMINDER, REMINDER_WINDOW_MINUTES } from '../shared/reminders.ts';
import type { ReminderHabit } from '../shared/reminders.ts';

type Due = { today: string; paused: boolean; habits: ReminderHabit[] };
type Notify = (title: string, body: string) => boolean;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export function desktopReminders(profile: string, clock: () => Date, free: () => Promise<void>, enabled: () => boolean,
  due: () => Due, language: () => string, notify?: Notify) {
  if (!notify) return () => {};
  const path = join(profile, 'reminder-receipts.json');
  let sent = new Set<string>(), day = '';
  try {
    const previous = JSON.parse(readFileSync(path, 'utf8')) as { day: string; keys: string[] };
    if (typeof previous.day === 'string' && Array.isArray(previous.keys)) {
      day = previous.day; sent = new Set(previous.keys.filter(key => typeof key === 'string'));
    }
  } catch { /* This may be the first time reminders have run. */ }
  async function check() {
    try {
      await free();
      if (stopped || !enabled()) return;
      const current = due(), date = clock();
      if (current.paused) return;
      if (current.today !== day) { day = current.today; sent = new Set(); }
      const time = new Intl.DateTimeFormat('en-GB', { timeZone: calendarTimeZone(date), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
      const t = (source: string, ...values: (number | string)[]) => translate(language(), source, ...values);
      function send(key: string, title: string, body: string) {
        if (sent.has(key) || !notify!(title, body)) return;
        sent.add(key);
        writeFileSync(path + '.tmp', JSON.stringify({ day, keys: [...sent] }), { mode: 0o600 });
        renameSync(path + '.tmp', path);
      }
      for (const habit of current.habits) {
        if (!habit.open || !habit.time || habit.time > time || minutes(time) - minutes(habit.time) > REMINDER_WINDOW_MINUTES) continue;
        send(habit.id + '@' + habit.time, t('Time for {0}', habit.title), habit.starter ? t('Start with: {0}', habit.starter) : t('Two minutes is enough to show up.'));
      }
      const open = current.habits.filter(habit => habit.open).length;
      if (open > 0 && time >= EVENING_REMINDER) send('evening', t('{0} habits still open today', open),
        t('A two-minute check-in keeps the chain. Close the day when you are ready.'));
    } catch { /* Retry delivery on the next clock check. A submitted reminder stays marked in memory. */ }
  }
  let stopped = false;
  const first = setTimeout(() => void check(), 3000), timer = setInterval(() => void check(), 60_000);
  first.unref(); timer.unref();
  return () => { stopped = true; clearTimeout(first); clearInterval(timer); };
}
