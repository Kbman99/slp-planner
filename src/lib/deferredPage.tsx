import { useEffect, useState, type ComponentType } from 'react';

/** A page whose code isn't part of the startup file. It is fetched in the background, or when first opened. */
export interface DeferredPage {
  Page: ComponentType;
  /** Fetches the page's code ahead of time. A failed fetch is forgotten, so calling again tries again. */
  load: () => Promise<unknown>;
  isReady: () => boolean;
}

/**
 * A prefetched page renders immediately. A rejected load is cleared so the error boundary can retry it.
 */
export function deferredPage(fetchPage: () => Promise<{ default: ComponentType }>): DeferredPage {
  let ready: ComponentType | null = null;
  let pending: Promise<ComponentType> | null = null;

  const load = () =>
    (pending ??= fetchPage().then(
      (module) => (ready = module.default),
      (error: unknown) => {
        pending = null;
        throw error;
      },
    ));

  function Page() {
    const [Loaded, setLoaded] = useState<ComponentType | null>(() => ready);
    const [failure, setFailure] = useState<{ error: unknown } | null>(null);
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      load().then(
        (component) => live && setLoaded(() => component),
        (error: unknown) => live && setFailure({ error }),
      );
      return () => {
        live = false;
      };
    }, [Loaded]);
    // Thrown while drawing so the page's error boundary shows its usual "Try again".
    if (failure) throw failure.error;
    if (Loaded) return <Loaded />;
    return (
      // Held back for a moment (with the loading screen's own fade, from index.html) so a quick fetch shows no flicker.
      <p className="loading muted" role="status" style={{ animation: 'splash-in 0.26s ease-out 0.2s both' }}>
        Opening this page…
      </p>
    );
  }

  return { Page, load, isReady: () => ready !== null };
}

/** Fetches pages one at a time while the app is idle, so opening one later is instant. Returns a way to stop. */
export function loadWhenIdle(pages: DeferredPage[]): () => void {
  let stopped = false;
  // Safari has no requestIdleCallback; that only matters when running in a browser.
  const idle = (run: () => void) => {
    if (window.requestIdleCallback) window.requestIdleCallback(run);
    else window.setTimeout(run, 200);
  };
  const next = (index: number) => {
    if (stopped || index >= pages.length) return;
    idle(() => {
      if (stopped) return;
      const after = () => next(index + 1);
      // A failure is left for when the page is opened, where it can be shown and retried.
      pages[index].load().then(after, after);
    });
  };
  next(0);
  return () => {
    stopped = true;
  };
}
