import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { FileDown, Printer, X } from 'lucide-react';
import { logProblem, type Problem } from '../lib/problems';
import { track } from '../lib/telemetry';
import { useDialogs } from './Dialog';
import { confirmExport, REPORT_NOTICE } from './ExportNotice';
import { Modal } from './Page';
import { ReportProblem } from './Problems';

/**
 * Printing with the app's own preview: the same pages on Windows and Mac, whose print windows show little or nothing
 * of an Electron app's page. Returns `print` to start it and `preview` to place anywhere on the page. Ctrl/Cmd+P works too.
 * `fileName` (no extension) is offered when saving; `what` names the printout in usage counts.
 */
export function usePrintPreview(fileName: string, what: string, enabled = true): { print: () => void; preparing: boolean; preview: ReactNode } {
  const [url, setUrl] = useState('');
  const [preparing, setPreparing] = useState(false);
  /** The request being prepared; results of any other are dropped. */
  const job = useRef<symbol | null>(null);
  /** The preview's object URL for as long as it is valid. */
  const held = useRef('');
  /** What to focus again afterwards: the Print button is disabled, and so loses focus, while the pages are made. */
  const opener = useRef<Element | null>(null);

  // The pages hold student details: let go of them as soon as the preview closes.
  const close = () => {
    URL.revokeObjectURL(held.current);
    held.current = '';
    setUrl('');
  };

  const { confirm } = useDialogs();
  const printWithoutPreview = async (mine: symbol) => {
    if (await confirmExport(confirm, 'print') && job.current === mine) openPrintWindow(fileName, what);
  };

  const print = () => {
    if (!enabled || job.current || held.current) return;
    const make = window.desktop?.previewPdf;
    const mine = Symbol();
    job.current = mine;
    if (!make) {
      void printWithoutPreview(mine).finally(() => {
        if (job.current === mine) job.current = null;
      });
      return;
    }
    opener.current = document.activeElement;
    setPreparing(true);
    make()
      .then((bytes) => {
        if (job.current !== mine) return;
        track('feature', 'print_preview', what);
        held.current = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
        setUrl(held.current);
      })
      .catch((e) => {
        if (job.current !== mine) return;
        // Printing still works without the preview.
        logProblem('Print preview failed', e);
        return printWithoutPreview(mine);
      })
      .finally(() => {
        if (job.current !== mine) return;
        job.current = null;
        setPreparing(false);
      });
  };
  // Leaving the page, or switching it to another printout, drops a preview on its way as well as one already made.
  useEffect(
    () => () => {
      job.current = null;
      setPreparing(false);
      close();
    },
    [fileName, what],
  );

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

  return {
    print,
    preparing,
    preview: url ? <PreviewDialog url={url} fileName={fileName} what={what} returnFocus={opener} onClose={close} /> : null,
  };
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

function PreviewDialog({
  url,
  fileName,
  what,
  returnFocus,
  onClose,
}: {
  url: string;
  fileName: string;
  what: string;
  returnFocus: RefObject<Element | null>;
  onClose: () => void;
}) {
  const titleId = useId();
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ready, setReady] = useState(false);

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
    <Modal className="print-preview" area="print_preview" labelledBy={titleId} returnFocus={returnFocus} onDismiss={onClose}>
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
            {status || REPORT_NOTICE}
          </span>
          {problem && <ReportProblem problem={problem} />}
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => void save()}>
            <FileDown size={16} strokeWidth={2.2} aria-hidden /> Save PDF
          </button>
          <button data-initial-focus type="button" className="btn btn-primary" onClick={() => openPrintWindow(fileName, what)}>
            <Printer size={16} strokeWidth={2.2} aria-hidden /> Print…
          </button>
        </footer>
      </div>
    </Modal>
  );
}
