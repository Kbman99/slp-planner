import { useEffect, useState } from 'react';
import type { UpdateState } from '../lib/store';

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
  if (!state || state.status !== 'ready' || hidden) return null;
  return (
    <div className="update-bar">
      ✨ A new version ({state.version}) is ready.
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
