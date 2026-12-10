import { useState } from 'react';
import { Mascot } from './Mascot';
import { useNav } from '../lib/nav';
import { useStore } from '../lib/store';
import { track } from '../lib/telemetry';
import { ReportProblem } from './Problems';

/**
 * A save or load problem, said plainly: what happened, whether the data is safe and what to do next.
 * A failed save can be retried; a failed load points to Settings, where a backup can be restored.
 */
export function SaveErrorBanner() {
  const { saveError, lastError, loadFailed, flushNow } = useStore();
  const nav = useNav();
  const [retrying, setRetrying] = useState(false);
  if (!saveError) return null;

  const retry = () => {
    track('feature', 'save_retry');
    setRetrying(true);
    void flushNow().finally(() => setRetrying(false));
  };

  return (
    <div className="banner error save-error" role="alert" data-area="save_error">
      <Mascot pose="worried" size={56} />
      <p>{saveError}</p>
      <div className="save-error-actions">
        {loadFailed ? (
          <button type="button" className="btn btn-small" onClick={() => nav.go('settings', {}, 'link')}>
            Open Settings
          </button>
        ) : (
          <button type="button" className="btn btn-small" onClick={retry} disabled={retrying}>
            {retrying ? 'Trying again…' : 'Try again'}
          </button>
        )}
        <ReportProblem problem={{ title: loadFailed ? 'The planner data could not be opened' : 'A change could not be saved', error: lastError }} />
      </div>
    </div>
  );
}
