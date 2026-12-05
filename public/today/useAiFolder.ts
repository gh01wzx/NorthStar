import { remoteWorkspace } from '../workspace/device-connection.ts';
import { useEffect, useRef } from 'react';
import { readAiFolder } from '../../src/client/insights.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { updateAiFolder } from '../workspace/ai-texts.ts';

// Keeps the AI folder current: once a day while the app is open, if a folder was chosen. A folder
// that cannot be reached is tried again the next day; Settings shows the error.
export function useAiFolder(today: string | undefined) {
  const tried = useRef('');
  useEffect(() => {
    if (remoteWorkspace()) return;
    if (!today || tried.current === today) return;
    // After the first screen has settled, so writing never competes with it.
    const timer = setTimeout(() => {
      tried.current = today;
      void readAiFolder().then(async status => {
        if (status.folder && (!status.written || localDay(new Date(status.written)) !== today)) await updateAiFolder(today);
      }).catch(() => {});
    }, 8000);
    return () => clearTimeout(timer);
  }, [today]);
}
