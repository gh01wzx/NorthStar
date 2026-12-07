import { createRoot } from 'react-dom/client';
import { WorkspaceApp } from '../workspace/WorkspaceApp.tsx';
import { PageErrorBoundary } from '../workspace/PageErrorBoundary.tsx';

// Windows draws classic scroll bars with arrows, so the stylesheet gives it thin rounded ones. A Mac
// and an iPad keep their own bars, which already look that way.
if (navigator.userAgent.includes('Windows')) document.documentElement.dataset.os = 'windows';
const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<PageErrorBoundary><WorkspaceApp /></PageErrorBoundary>);
