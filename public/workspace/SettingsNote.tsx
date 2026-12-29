import { useEffect, useRef } from 'react';
import { t } from './locale.ts';

// What came of the last button or choice in a section of Settings. It stands beside that section and moves into view,
// because the pane can be longer than the window. The message is translated already; the error is not.
export function SettingsNote({ message, error }: { message?: string | undefined; error?: string | undefined }) {
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => { note.current?.scrollIntoView({ block: 'nearest' }); }, [message, error]);
  if (!message && !error) return null;
  return <div ref={note} className="settings-note">
    {message && <p role="status" className="care-message">{message}</p>}
    {error && <p role="alert">{t(error)}</p>}
  </div>;
}
