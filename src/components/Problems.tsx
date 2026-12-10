import { Component, useEffect, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useNav } from '../lib/nav';
import { describeError, logProblem, worthReporting, type Problem } from '../lib/problems';
import { trackError } from '../lib/telemetry';
import { useReports } from './Feedback';
import { EmptyState } from './Mascot';

/** "Report this" beside an error message: opens a short bug report with the error already in it. */
export function ReportProblem({ problem, small = true, beforeOpen }: { problem: Problem; small?: boolean; beforeOpen?: () => void }) {
  const reports = useReports();
  if (!window.desktop) return null;
  return (
    <button
      type="button"
      className={`btn${small ? ' btn-small' : ''}`}
      onClick={() => {
        beforeOpen?.();
        reports.open('bug', problem);
      }}
    >
      Report this
    </button>
  );
}

interface BoundaryProps {
  children: ReactNode;
  fallback: (error: unknown, retry: () => void) => ReactNode;
}

/** Catches an error while drawing, so one broken page doesn't blank the whole window. */
export class ErrorBoundary extends Component<BoundaryProps, { error: unknown; failed: boolean }> {
  state = { error: null as unknown, failed: false };
  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }
  componentDidCatch() {
    // React has already written the error itself to the console, where the problem log picks it up.
    trackError('render');
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback(this.state.error, () => this.setState({ error: null, failed: false }));
  }
}

/** Shown in place of a page that couldn't be drawn. */
export function PageProblem({ error, retry }: { error: unknown; retry: () => void }) {
  const nav = useNav();
  return (
    <div className="page" role="alert">
      <div className="page-body">
        <EmptyState title="This page ran into a problem" pose="worried" size={112}>
          <p>Your saved planner data wasn&apos;t touched. Try the page again, or go somewhere else and come back.</p>
          <div className="problem-actions">
            <button type="button" className="btn btn-primary" onClick={retry}>
              Try again
            </button>
            {nav.page !== 'dashboard' && (
              <button type="button" className="btn" onClick={() => nav.go('dashboard')}>
                Go to Dashboard
              </button>
            )}
            <ReportProblem small={false} problem={{ title: 'A page could not be shown', error }} />
          </div>
        </EmptyState>
      </div>
    </div>
  );
}

/** Last resort when the app around the pages fails: a reload is all that can be offered. */
export function AppProblem() {
  return (
    <div className="app-problem" role="alert">
      <h1>SLP Planner ran into a problem</h1>
      <p>Your saved planner data wasn&apos;t touched. Reloading usually fixes this.</p>
      <button type="button" onClick={() => window.location.reload()}>
        Reload the app
      </button>
    </div>
  );
}

/** A quiet notice for errors nothing else on screen explains, shown once per distinct error. */
export function ProblemToast() {
  const reports = useReports();
  const [problem, setProblem] = useState<Problem | null>(null);

  useEffect(() => {
    const seen = new Set<string>();
    const show = (error: unknown) => {
      const key = describeError(error).split('\n')[0];
      if (!key || !worthReporting(error) || seen.has(key)) return;
      seen.add(key);
      // The console only records the message; this keeps where it happened.
      logProblem('Unhandled', error);
      setProblem({ title: 'Something in the app didn’t work', error });
    };
    const onError = (e: ErrorEvent) => show(e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => show(e.reason);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    // The window crashed and was reopened: say so, and offer to send what was kept about it.
    void window.desktop?.report.lastCrash?.().then((reason) => {
      if (reason) setProblem({ title: 'The app stopped and had to reopen', error: `Window crashed (${reason})` });
    });
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  if (!problem) return null;
  return (
    <div className="undo-toast problem-toast" role="alert" data-area="problem">
      <span className="undo-msg">{problem.title}</span>
      {window.desktop && (
        <button
          type="button"
          className="undo-btn"
          onClick={() => {
            reports.open('bug', problem);
            setProblem(null);
          }}
        >
          Report this
        </button>
      )}
      <button type="button" className="undo-x" aria-label="Dismiss" title="Dismiss" onClick={() => setProblem(null)}>
        <X size={16} strokeWidth={2.2} aria-hidden />
      </button>
    </div>
  );
}
