import { createSaveQueue } from './saveQueue';

/** Why a whole-planner replacement was refused before anything was written; see replaceFailureMessage(). */
export const UNSAVED_EDITS = 'UNSAVED_EDITS';

interface SaverOptions<T> {
  /** Write the difference between what is saved and what is on screen. */
  write: (saved: T, next: T) => Promise<void>;
  /** The result of each write attempt; null when it worked. */
  onResult: (error: unknown) => void;
}

/**
 * Keeps track of what is on disk and what isn't yet. An edit only counts as saved once its write has succeeded, so
 * anything that would drop the data in memory (locking, closing, replacing the planner) can check first.
 */
export function createSaver<T>({ write, onResult }: SaverOptions<T>) {
  const enqueue = createSaveQueue();
  let latest: T | null = null;
  let saved: T | null = null;
  /** What was shown when the saved data couldn't be opened: edits to it have nowhere to go. */
  let placeholder: T | null = null;

  /** True from the moment replace() is called until it settles: edits in that window would be overwritten or lost. */
  let replacing = false;

  const pending = () => latest !== (saved ?? placeholder);

  const writeAll = async (): Promise<boolean> => {
    // Edits made during a write go out in the next one.
    while (pending()) {
      if (saved === null || latest === null) return false;
      const next = latest;
      try {
        await write(saved, next);
      } catch (e) {
        // Keep the last confirmed state so the next attempt includes every pending edit.
        onResult(e);
        return false;
      }
      saved = next;
      onResult(null);
    }
    return true;
  };

  return {
    latest: () => latest,
    pending,
    opened(data: T) {
      latest = saved = data;
    },
    openFailed(shown: T) {
      latest = placeholder = shown;
    },
    /** False when the edit was refused because a replacement is in progress; it was not kept. */
    edited(next: T): boolean {
      if (replacing) return false;
      latest = next;
      return true;
    },
    replacing: () => replacing,
    /** Write everything that is waiting. False when some of it still isn't on disk. */
    flush: () => enqueue(writeAll),
    /**
     * Swap in a whole new dataset. Waiting edits are saved first, so the copy taken before replacing includes them.
     * Edits are refused while it runs. On any error nothing is replaced and the edits are kept.
     */
    replace: <R>(all: T, replaceAll: () => Promise<R>): Promise<R> => {
      // Refuse edits from now on, so none can land between the final write and the swap and be overwritten.
      replacing = true;
      return enqueue(async () => {
        if (saved !== null && !(await writeAll())) throw new Error(UNSAVED_EDITS);
        const result = await replaceAll();
        latest = saved = all;
        placeholder = null;
        onResult(null);
        return result;
      }).finally(() => {
        replacing = false;
      });
    },
  };
}
