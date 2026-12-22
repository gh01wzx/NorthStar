import { historyRoute } from './history.ts';

// Each shared method is opt-in. Route additions on the desktop stay private by default.
export function sharedRoute(method: string | undefined, path: string): boolean {
  if (method === 'GET' && historyRoute.test(path)) return true;
  if (method === 'GET') return /^\/api\/(?:tasks|personal|habits\/history|goals|someday|self|timer|build|interface|project-actions|projects(?:\?projectId=[a-f0-9-]{36})?|projects\/[a-f0-9-]{36}\/(?:trail|settings)|project-tickets\/[a-f0-9-]{36}\/linked-work|insights\/(?:day|week|(?:stats|analysis)\/(?:all|week|month|year)(?:\/[\d-]{4,10})?))$/.test(path);
  if (method !== 'POST') return false;
  const details = [
    /^\/api\/(?:tasks|tasks\/order|recurrences|focus|goals|someday|projects|milestones|project-tickets|interface|insights\/note)$/,
    /^\/api\/(?:tasks\/[a-f0-9-]{36}\/(?:resolve|reopen|reschedule|note)|recurrences\/[a-f0-9-]{36}\/(?:stop|resume))$/,
    /^\/api\/personal\/(?:rule|remove|reward|pin|log|redeem|reverse|edit|pause|resume)$/,
    /^\/api\/(?:goals\/[a-f0-9-]{36}\/(?:done|drop|carry)|someday\/[a-f0-9-]{36}\/(?:schedule|remove|project))$/,
    /^\/api\/projects\/[a-f0-9-]{36}\/(?:details|ideas|archive|delete|book|log|habit|path|settings)$/,
    /^\/api\/milestones\/[a-f0-9-]{36}\/(?:details|move|finish|remove|later)$/,
    /^\/api\/project-tickets\/[a-f0-9-]{36}\/(?:details|edit|first|remove|blocker|result|prerequisites|status|today|habit)$/,
    /^\/api\/(?:project-log\/[a-f0-9-]{36}\/remove|project-ideas\/[a-f0-9-]{36}\/(?:remove|step))$/,
    /^\/api\/self\/(?:personas|life|persona\/[a-f0-9-]{36}\/(?:name|remove|traits)|trait\/[a-f0-9-]{36}\/(?:text|away))$/,
    /^\/api\/timer\/(?:start|stop|cancel)$/,
  ];
  return details.some(pattern => pattern.test(path));
}
