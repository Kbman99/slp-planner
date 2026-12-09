import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { track, type Task } from '../lib/telemetry';

const EVENT = 'slp-ease';
const LABELS: Partial<Record<Task, string>> = { log_session: 'logging that session' };

/** Show the one-question "How easy was that?" prompt (call after shouldAskEase() says yes). */
export function askEase(task: Task) {
  window.dispatchEvent(new CustomEvent<Task>(EVENT, { detail: task }));
}

/** Small corner prompt with a 1–7 ease scale; the answer is counted like any other usage event. */
export function EaseToast() {
  const [task, setTask] = useState<Task | null>(null);
  useEffect(() => {
    const on = (e: Event) => setTask((e as CustomEvent<Task>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    if (!task) return;
    const timer = window.setTimeout(() => setTask(null), 30_000);
    return () => window.clearTimeout(timer);
  }, [task]);
  if (!task) return null;

  const answer = (n: number | 'skipped') => {
    track('ease', task, n);
    setTask(null);
  };
  return (
    <div className="ease-toast" role="dialog" aria-label="Quick question" data-area="ease">
      <div className="ease-head">
        <b>How easy was {LABELS[task] ?? 'that'}?</b>
        <button type="button" className="undo-x" aria-label="No thanks" title="No thanks" onClick={() => answer('skipped')}>
          <X size={16} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
      <div className="ease-scale">
        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
          <button key={n} type="button" onClick={() => answer(n)}>
            {n}
          </button>
        ))}
      </div>
      <div className="ease-ends">
        <span>Very hard</span>
        <span>Very easy</span>
      </div>
    </div>
  );
}
