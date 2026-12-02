// Keep the existing module entry while SQL and business rules live separately.
export { createGoalRepository } from './goals-repository.ts';
export { createGoals } from './goals-service.ts';
export type { Goals } from './goals-service.ts';
