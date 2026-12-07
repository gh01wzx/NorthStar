import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { t } from './locale.ts';

// When drawing the page fails, show a way back instead of a blank window. Saved data is not touched.
export class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  override componentDidCatch(error: unknown, info: ErrorInfo) { console.error(error, info.componentStack); }

  override render() {
    if (!this.state.failed) return this.props.children;
    return <main className="page-failure" role="alert">
      <p>{t('This page could not be shown. Your saved data is not affected.')}</p>
      <button type="button" className="primary" onClick={() => location.reload()}>{t('Reload the page')}</button>
    </main>;
  }
}
