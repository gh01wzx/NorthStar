import { createRoot } from 'react-dom/client';
import { WorkspaceApp } from '../workspace/WorkspaceApp.tsx';
import { PageErrorBoundary } from '../workspace/PageErrorBoundary.tsx';

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<PageErrorBoundary><WorkspaceApp /></PageErrorBoundary>);
