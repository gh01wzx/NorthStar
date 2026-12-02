// Keep the existing module entry while SQL and business rules live separately.
export { createPersonaRepository } from './personas-repository.ts';
export { createPersonas } from './personas-service.ts';
export type { Personas } from './personas-service.ts';
