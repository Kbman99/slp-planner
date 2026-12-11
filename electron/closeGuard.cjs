// Closing the window waits for the last edits to be saved, and asks before dropping any that can't be.

const ANSWER_MS = 10_000;
/** After a go-ahead the window may close without asking again; it lapses in case the close never happens. */
const ALLOWED_MS = 30_000;

/**
 * requestSave(win, signal) resolves true once nothing is waiting to be saved, false when a save failed.
 * ask(win, 'failed' | 'slow') resolves 'retry', 'stay' or 'discard'.
 */
function createCloseGuard({ requestSave, ask, answerMs = ANSWER_MS }) {
  const allowed = new WeakSet();
  const running = new WeakMap();

  async function settle(win) {
    for (;;) {
      const attempt = new AbortController();
      let timer;
      const slow = new Promise((resolve) => {
        timer = setTimeout(resolve, answerMs, 'slow');
      });
      const saved = Promise.resolve()
        .then(() => requestSave(win, attempt.signal))
        .then((ok) => (ok ? 'saved' : 'failed'), () => 'failed');
      const result = await Promise.race([saved, slow]);
      clearTimeout(timer);
      attempt.abort();
      if (win.isDestroyed() || result === 'saved') return true;
      const choice = await ask(win, result);
      if (choice !== 'retry') return choice === 'discard';
    }
  }

  /** True when the window may close now. */
  function prepare(win) {
    if (allowed.has(win)) return Promise.resolve(true);
    let run = running.get(win);
    if (!run) {
      run = settle(win)
        .then((ok) => {
          if (ok) {
            allowed.add(win);
            setTimeout(() => allowed.delete(win), ALLOWED_MS).unref();
          }
          return ok;
        })
        .finally(() => running.delete(win));
      running.set(win, run);
    }
    return run;
  }

  /** resume() carries on closing (or quitting); cancelled() runs when the user chose to stay. */
  function watch(win, { resume, cancelled }) {
    win.on('close', (event) => {
      if (allowed.has(win)) return;
      event.preventDefault();
      if (running.has(win)) return;
      void prepare(win).then((ok) => {
        if (!ok) cancelled();
        else if (!win.isDestroyed()) resume();
      });
    });
  }

  return { prepare, watch };
}

module.exports = { createCloseGuard };
