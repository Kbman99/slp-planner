import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FileDown, Printer, X } from 'lucide-react';
import { logProblem, type Problem } from '../lib/problems';
import { track } from '../lib/telemetry';
import { ReportProblem } from './Problems';

/**
 * Printing with the app's own preview: the same pages on Windows and Mac, whose print windows show little or nothing
 * of an Electron app's page. Returns `print` to start it and `preview` to place anywhere on the page. Ctrl/Cmd+P works too.
 * `fileName` (no extension) is offered when saving; `what` names the printout in usage counts.
 */
export function usePrintPreview(fileName: string, what: string, enabled = true): { print: () => void; preparing: boolean; preview: ReactNode } {
  const [url, setUrl] = useState('');
  const [preparing, setPreparing] = useState(false);
  const busy = useRef(false);

  const print = () => {
    if (!enabled || busy.current || url) return;
    const make = window.desktop?.previewPdf;
    if (!make) return openPrintWindow(fileName, what);
    busy.current = true;
    setPreparing(true);
    make()
      .then((bytes) => {
        track('feature', 'print_preview', what);
        setUrl(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' })));
      })
      .catch((e) => {
        // Printing still works without the preview.
        logProblem('Print preview failed', e);
        openPrintWindow(fileName, what);
      })
      .finally(() => {
        busy.current = false;
        setPreparing(false);
      });
  };
  // The pages hold student details: let go of them as soon as the preview closes.
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const latest = useRef(print);
  latest.current = print;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'p') return;
      e.preventDefault();
      if (!document.querySelector('dialog[open]')) latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return { print, preparing, preview: url ? <PreviewDialog url={url} fileName={fileName} what={what} onClose={() => setUrl('')} /> : null };
}

/** The computer's own print window, where the printer and copies are picked. */
function openPrintWindow(fileName: string, what: string) {
  const title = document.title;
  // It suggests the document title as the file name.
  document.title = fileName;
  window.addEventListener('afterprint', () => (document.title = title), { once: true });
  track('feature', 'print', what);
  window.print();
}

/**
 * The PDF viewer flashes white, then grey, then resizes the page as it starts. It doesn't say when it is finished,
 * so the cover stays on this long after it loads.
 */
const VIEWER_SETTLE_MS = 450;

function PreviewDialog({ url, fileName, what, onClose }: { url: string; fileName: string; what: string; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.btn-primary')?.focus();
    return () => dialog.close();
  }, []);

  const save = async () => {
    setStatus('');
    setProblem(null);
    try {
      if (await window.desktop!.savePdf(`${fileName}.pdf`)) {
        setStatus('PDF saved.');
        track('feature', 'print_pdf', what);
      }
    } catch (e) {
      logProblem('PDF not saved from preview', e);
      setStatus('That file couldn’t be saved. If it is open in another program, close it and try again.');
      setProblem({ title: 'A PDF could not be saved', error: e });
    }
  };

  return (
    <dialog
      ref={box}
      className="dlg-overlay print-preview"
      aria-labelledby={titleId}
      data-area="print_preview"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="pv-box">
        <header className="pv-head">
          <h2 id={titleId}>Print preview</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" title="Close (Esc)" onClick={onClose}>
            <X size={18} strokeWidth={2.2} aria-hidden />
          </button>
        </header>
        <div className="pv-stage">
          <iframe
            className="pv-pages"
            title="Pages to print"
            src={`${url}#toolbar=0&navpanes=0&view=FitH`}
            onLoad={() => setTimeout(() => setReady(true), VIEWER_SETTLE_MS)}
          />
          <div className={`pv-cover${ready ? ' is-done' : ''}`} aria-hidden={ready}>
            Getting the pages ready…
          </div>
        </div>
        <footer className="pv-foot">
          <span className="pv-status" role="status">
            {status}
          </span>
          {problem && <ReportProblem problem={problem} />}
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => void save()}>
            <FileDown size={16} strokeWidth={2.2} aria-hidden /> Save PDF
          </button>
          <button type="button" className="btn btn-primary" onClick={() => openPrintWindow(fileName, what)}>
            <Printer size={16} strokeWidth={2.2} aria-hidden /> Print…
          </button>
        </footer>
      </div>
    </dialog>
  );
}
