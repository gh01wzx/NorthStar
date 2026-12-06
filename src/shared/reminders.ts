// What a reminder check needs. The desktop delivers reminders for its own active workspace.
export interface ReminderHabit { id: string; title: string; time: string; starter: string; open: boolean }
// The evening nudge for habits not yet checked in.
export const EVENING_REMINDER = '20:00';
// A planned time older than this is left to the evening nudge, so opening the app late is quiet.
export const REMINDER_WINDOW_MINUTES = 180;
