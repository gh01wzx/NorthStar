import { createContext, useContext } from 'react';
import { t } from './locale.ts';

type BrowserStatus = {
  offline: boolean;
  received: number;
  unconfirmed: number;
  refresh: boolean;
  check: () => void;
};

export const BrowserConnectionStatus = createContext<BrowserStatus | undefined>(undefined);

export function BrowserDevices() {
  const status = useContext(BrowserConnectionStatus);
  if (!status) return null;
  return <section className="settings-section">
    <h3>{t('Device sharing')}</h3>
    <p>{t(status.refresh ? 'FocusFlow changed on the Mac. Refresh this page before saving.'
      : status.offline ? 'The Mac is unreachable.' : 'Connected to your Mac.')}</p>
    {status.received > 0 && <p>{t('The Mac confirmed {0} earlier save(s).', status.received)}</p>}
    {status.unconfirmed > 0 && <p role="alert">{t('The Mac could not confirm {0} earlier save(s). Check the current data before trying again.', status.unconfirmed)}</p>}
    <button type="button" className="secondary-button" onClick={status.check}>{t('Retry')}</button>
  </section>;
}
