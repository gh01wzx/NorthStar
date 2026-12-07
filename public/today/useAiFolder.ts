import { remoteWorkspace } from '../workspace/device-connection.ts';
import { useEffect, useRef } from 'react';
import { readAiFolder } from '../../src/client/insights.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { updateAiFolder } from '../workspace/ai-texts.ts';

// Keeps the AI folder current: once a day while the app is open, if a folder was chosen. A folder
// that cannot be reached is retried while the app is open; Settings shows the error.
export function useAiFolder(today: string | undefined) {
  const updating = useRef(false);
  useEffect(() => {
    if (remoteWorkspace()) return;
    if (!today) return;
    // After the first screen has settled, so writing never competes with it.
    const run = () => {
      if (updating.current) return;
      updating.current = true;
      void readAiFolder().then(async status => {
        if (status.folder && (status.error || !status.written || localDay(new Date(status.written)) !== today)) await updateAiFolder();
      }).catch(() => {}).finally(() => { updating.current = false; });
    };
    const timer = setTimeout(run, 8000), retry = setInterval(run, 5 * 60_000);
    return () => { clearTimeout(timer); clearInterval(retry); };
  }, [today]);
}
