'use client';

import { useEffect, useState } from 'react';
import { disablePush, enablePush, pushState, type PushState } from '@/lib/push';

const NOTE: Partial<Record<PushState, string>> = {
  unsupported: 'This browser cannot receive notifications. On an iPhone, add A-health to the Home Screen first.',
  unconfigured: 'Push notifications are not set up on this server yet.',
  denied: 'Notifications are blocked for this site. Allow them in the browser settings, then try again.',
};

/**
 * Per browser, not per account: turning this on at the ward computer does not
 * turn it on for the phone, and the label says so.
 */
export function PushToggle() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void pushState().then(setState).catch(() => setState('unsupported'));
  }, []);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      setState(state === 'on' ? await disablePush() : await enablePush());
    } catch {
      setError('Could not change notifications. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (state === null) return null;
  const on = state === 'on';
  const usable = state === 'on' || state === 'off';

  return (
    <div>
      {usable && (
        <button onClick={toggle} disabled={busy} aria-pressed={on}
          className="flex min-h-10 items-center gap-2 rounded-md border border-line bg-white px-3 text-sm font-medium text-ink shadow-sm disabled:opacity-50">
          <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${on ? 'bg-teal' : 'bg-ink-soft'}`} />
          {on ? 'Notifications on for this browser' : 'Turn on notifications for this browser'}
        </button>
      )}
      {NOTE[state] && <p className="mt-2 text-sm text-ink-soft">{NOTE[state]}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-clay">{error}</p>}
    </div>
  );
}
