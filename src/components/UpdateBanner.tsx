import { useEffect, useState } from 'react';
import type { UpdateState } from '../lib/store';

const RELEASES_URL = 'https://github.com/kbman99/slp-planner/releases/latest';

/** "Version X is ready — Restart to update" bar, shown once an update has downloaded in the background. */
export function UpdateBanner() {
  const [state, setState] = useState<UpdateState | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const u = window.desktop?.updates;
    if (!u) return;
    u.state().then(setState);
    return u.onState(setState);
  }, []);
  if (!state || hidden) return null;
  // Unsigned Macs can't install updates themselves: point to the download page and the steps in Settings.
  if (state.manualMac && state.status === 'available')
    return (
      <div className="update-bar">
        Version {state.version} is available.
        <button type="button" className="btn btn-small btn-primary" onClick={() => void window.desktop?.openLink(RELEASES_URL)}>
          Open download page
        </button>
        <button type="button" className="btn btn-small" onClick={() => setHidden(true)}>
          Later
        </button>
        <span className="muted">(steps are in Settings → About &amp; updates)</span>
      </div>
    );
  if (state.status !== 'ready') return null;
  return (
    <div className="update-bar">
      A new version ({state.version}) is ready.
      <button type="button" className="btn btn-small btn-primary" onClick={() => void window.desktop?.updates.install()}>
        Restart to update
      </button>
      <button type="button" className="btn btn-small" onClick={() => setHidden(true)}>
        Later
      </button>
      <span className="muted">(it also installs the next time you close the app)</span>
    </div>
  );
}
