import type { ReactNode } from 'react';
import { trackBlockedSave } from '../lib/telemetry';

/**
 * Wraps a save button that's disabled until required input is filled in. Clicking it while disabled
 * is counted as a blocked save naming the first missing field (a fixed name, never what was typed),
 * which shows which required fields trip people up.
 */
export function SaveGate({ form, missing, children }: { form: string; missing: string | null; children: ReactNode }) {
  return (
    <span className="save-gate" onPointerDown={() => missing && trackBlockedSave(form, missing)}>
      {children}
    </span>
  );
}
