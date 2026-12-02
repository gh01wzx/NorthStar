// Keep the existing module entry while SQL and business rules live separately.
export { createInsightRepository } from './insights-repository.ts';
export { createInsights } from './insights-service.ts';
export type { Insights } from './insights-service.ts';
