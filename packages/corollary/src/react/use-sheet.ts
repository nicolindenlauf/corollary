/** The engine's React entry: a sheet opened while it is drawn (see Engine.open). */
import type { Engine, OpenOptions, SheetHandle } from "../api.ts";
import { useEffect, useMemo, useState } from "react";

/** A sheet, opened and held while drawn (see SheetHandle.retain); null while its definition
 * loads. Opened anew as what it is opened with changes (its params by their JSON); one that
 * fails to open throws, for the app's error boundary. */
export const useSheet = (
  engine: Engine,
  id: string,
  params: unknown,
  options: OpenOptions,
): SheetHandle | null => {
  const { settings, observations, onRequest, width } = options;
  const paramsKey = JSON.stringify(params);
  // What it is opened with: the same object while it stays the same.
  const opening = useMemo(
    () => ({
      engine,
      id,
      params: JSON.parse(paramsKey) as unknown,
      options: { settings, observations, onRequest, width },
    }),
    [engine, id, paramsKey, settings, observations, onRequest, width],
  );
  const [opened, setOpened] = useState<
    { of: typeof opening; sheet: SheetHandle } | { of: typeof opening; error: unknown } | null
  >(null);
  useEffect(() => {
    let live = true;
    let held: SheetHandle | null = null;
    opening.engine.open(opening.id, opening.params, opening.options).then(
      (sheet) => {
        if (!live) return;
        held = sheet;
        sheet.retain();
        setOpened({ of: opening, sheet });
      },
      (error: unknown) => {
        if (live) setOpened({ of: opening, error });
      },
    );
    return () => {
      live = false;
      held?.release();
    };
  }, [opening]);
  if (opened === null || opened.of !== opening) return null;
  if ("error" in opened) throw opened.error;
  return opened.sheet;
};
