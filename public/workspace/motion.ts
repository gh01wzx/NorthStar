import { MotionGlobalConfig } from 'motion/react';

const system = window.matchMedia('(prefers-reduced-motion: reduce)');
let chosen = false;

// Whether changes show their result at once, because the system or Settings asks for that. The style
// sheet, the animation library and the scrolling of pages all follow this one answer.
export const still = (): boolean => MotionGlobalConfig.skipAnimations === true;

function apply(): void {
  MotionGlobalConfig.skipAnimations = chosen || system.matches;
  document.documentElement.dataset.motion = still() ? 'reduced' : 'full';
}
export function reduceMotion(value: boolean): void { chosen = value; apply(); }
system.addEventListener('change', apply);
apply();
