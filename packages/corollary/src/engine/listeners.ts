/** Telling those who listen to something (a handle, a sheet's values, its settings). */

/** Calls each listener. One that throws keeps none after it from being told: its error is
 * reported as one nothing caught, as of the browser's own events' listeners. */
export const tellAll = (listeners: Iterable<() => void>) => {
  for (const listener of listeners)
    try {
      listener();
    } catch (error) {
      reportError(error);
    }
};
