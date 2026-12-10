/** Start the first write immediately and hold later writes until it settles, including after errors. */
export function createSaveQueue() {
  let pending: Promise<void> | null = null;
  return (write: () => Promise<void>): Promise<void> => {
    const next = pending ? pending.then(write, write) : write();
    pending = next;
    const clear = () => {
      if (pending === next) pending = null;
    };
    void next.then(clear, clear);
    return next;
  };
}
