// Resolves once the UI has had real frames to paint, so outbound network work
// can be scheduled *after* first paint instead of racing it.
//
// rAF never fires while the window is hidden or minimized, so a timer
// guarantees the deferred work still runs in that case (otherwise a minimized
// launcher would never fetch config, partners or news).
export function afterPaint(delayMs = 300): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const fallback = window.setTimeout(done, 2000);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        window.clearTimeout(fallback);
        window.setTimeout(done, delayMs);
      }),
    );
  });
}
