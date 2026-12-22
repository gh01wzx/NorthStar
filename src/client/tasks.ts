import { jsonOptions, requestJson } from './request.ts';
import { parseTaskView } from '../shared/task-codec.ts';
import type { TaskDraft, TaskResolution, TaskView } from '../shared/tasks.ts';

export function createTaskClient(transport: typeof fetch = fetch) {
  async function request(path: string, value?: unknown): Promise<TaskView> {
    const payload = await requestJson(transport, path, jsonOptions(value), 'Could not save. Please try again.', 'Could not read local tasks. Restart NorthStar and try again.');
    const view = typeof payload === 'object' && payload !== null && 'view' in payload ? payload.view : payload;
    return parseTaskView(view);
  }

  return {
    read: () => request('/api/tasks'),
    add: (draft: TaskDraft) => request(draft.frequency === 'none' ? '/api/tasks' : '/api/recurrences', draft),
    resolve: (id: string, status: TaskResolution) => request(`/api/tasks/${encodeURIComponent(id)}/resolve`, { status }),
    reopen: (id: string) => request(`/api/tasks/${encodeURIComponent(id)}/reopen`, {}),
    note: (id: string, text: string, previous?: string) => request(`/api/tasks/${encodeURIComponent(id)}/note`, { text, previous }),
    reschedule: (id: string, plannedDate: string) => request(`/api/tasks/${encodeURIComponent(id)}/reschedule`, { plannedDate }),
    setFocus: (day: string, taskIds: string[]) => request('/api/focus', { day, taskIds }),
    // One list of Today as it was dragged, by subject.
    setOrder: (subjects: string[]) => request('/api/tasks/order', { subjects }),
    resumeRecurrence: (id: string) => request(`/api/recurrences/${encodeURIComponent(id)}/resume`, {}),
    stopRecurrence: (id: string) => request(`/api/recurrences/${encodeURIComponent(id)}/stop`, {}),
  };
}
