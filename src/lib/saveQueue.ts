/** Start the first write immediately and hold later writes until it settles, including after errors. */
export function createSaveQueue() {
  let pending: Promise<unknown> | null = null;
  return <T>(write: () => Promise<T>): Promise<T> => {
    const next = pending ? pending.then(write, write) : write();
    pending = next;
    const clear = () => {
      if (pending === next) pending = null;
    };
    void next.then(clear, clear);
    return next;
  };
}
