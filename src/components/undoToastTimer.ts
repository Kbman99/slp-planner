/**
 * Auto-dismiss timer that only runs while the toast is neither hovered nor
 * focused. Every resume restarts the full delay so users get the whole window back.
 */
export function createDismissTimer(
  onDismiss: () => void,
  delayMs: number,
  timers: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
  } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
) {
  let handle: unknown = null;
  let hovered = false;
  let focused = false;
  const stop = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
  };
  const sync = () => {
    stop();
    if (!hovered && !focused) {
      handle = timers.set(() => {
        handle = null;
        onDismiss();
      }, delayMs);
    }
  };
  return {
    setHovered(v: boolean) {
      hovered = v;
      sync();
    },
    setFocused(v: boolean) {
      focused = v;
      sync();
    },
    start: sync,
    cancel: stop,
  };
}
