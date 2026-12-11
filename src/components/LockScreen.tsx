import { useEffect, useId, useRef, useState } from 'react';
import { Mascot } from './Mascot';

/** Password screen shown at start (and after auto-lock) when the app lock is on. */
export function LockScreen({ onUnlocked, note }: { onUnlocked: () => void; note?: string }) {
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  // Data (and the theme setting) are still encrypted here, so follow the computer's theme.
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  useEffect(() => input.current?.focus(), []);

  const submit = async () => {
    if (!pw || busy) return;
    setBusy(true);
    setError('');
    const ok = await window.desktop!.lock.unlock(pw);
    setBusy(false);
    if (ok) onUnlocked();
    else {
      setError('That password is not right.');
      setPw('');
      input.current?.focus();
    }
  };

  return (
    <div className="app lock-wrap" data-theme={dark ? 'dark' : 'light'}>
      <form
        className="lock-card"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {/* Asleep until someone starts typing, grumpy at a wrong password until they try again. */}
        <Mascot pose={pw ? 'calm' : error ? 'grumpy' : 'sleep'} size={128} className="lock-pip" />
        <h1>SLP Planner</h1>
        <p className="muted">Locked to protect student information</p>
        {note && <p role="status">{note}</p>}
        <input
          ref={input}
          type="password"
          className="dlg-input"
          placeholder="Password"
          aria-label="Password"
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          autoComplete="current-password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        {error && (
          <p id={errorId} role="alert" className="lock-error">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={!pw || busy}>
          {busy ? 'Unlocking…' : 'Unlock'}
        </button>
      </form>
    </div>
  );
}
