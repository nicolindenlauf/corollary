/** The engine's React entry: a sheet opened while it is drawn (see Engine.open). */
import type { Engine, OpenOptions, SheetHandle } from "../api.ts";
import { useEffect, useMemo, useRef, useState } from "react";

/** A sheet, opened and held while drawn (see SheetHandle.retain); null until it has opened.
 * Opened anew as what it is opened with changes (its params by their JSON); the one before stays
 * drawn, and held, until the new one has opened in its place, which goes on from it (see
 * OpenOptions.replaces), so the page doesn't blank (nor lose its scroll or what is open) each
 * time: its `params` say which it is. One not wanted any more before it has opened is given up,
 * and what it was loading with it (see OpenOptions.signal). Only one of the same id (and engine)
 * stays drawn: another sheet has other tables and widgets than the page now draws, so it is null
 * until it has opened. One that fails to open throws, for the app's error boundary. */
export const useSheet = (
  engine: Engine,
  id: string,
  params: unknown,
  options: Omit<OpenOptions, "replaces" | "signal">,
): SheetHandle | null => {
  const { settings, observations, onRequest, width } = options;
  const paramsKey = JSON.stringify(params ?? null);
  // Which sheet it is: the one before stays drawn while this is the same.
  const which = useMemo(() => ({ engine, id }), [engine, id]);
  // What it is opened with: the same object while it stays the same.
  const opening = useMemo(
    () => ({
      which,
      params: JSON.parse(paramsKey) as unknown,
      options: { settings, observations, onRequest, width },
    }),
    [which, paramsKey, settings, observations, onRequest, width],
  );
  const [opened, setOpened] = useState<
    ({ of: typeof which } & ({ sheet: SheetHandle } | { error: unknown })) | null
  >(null);
  // Every sheet held: the one drawn, and any newer one opened but not drawn yet.
  const held = useRef(new Set<SheetHandle>());
  useEffect(() => {
    const wanted = new AbortController();
    const { signal } = wanted;
    const { which: of, params, options } = opening;
    // The newest: the one drawn, or drawn next. (Of another id or engine, all are let go of.)
    const replaces = [...held.current].at(-1) ?? null;
    of.engine.open(of.id, params, { ...options, replaces, signal }).then(
      (sheet) => {
        if (signal.aborted) return;
        sheet.retain();
        held.current.add(sheet);
        setOpened({ of, sheet });
      },
      (error: unknown) => {
        if (!signal.aborted) setOpened({ of, error });
      },
    );
    return () => wanted.abort();
  }, [opening]);
  // Once a sheet is drawn, the ones before it are let go.
  useEffect(() => {
    if (opened === null || !("sheet" in opened)) return;
    for (const sheet of held.current)
      if (sheet !== opened.sheet) {
        sheet.release();
        held.current.delete(sheet);
      }
  }, [opened]);
  // And all of them as another is, or none any more.
  useEffect(() => {
    const all = held.current;
    return () => {
      for (const sheet of all) sheet.release();
      all.clear();
    };
  }, [which]);
  if (opened === null || opened.of !== which) return null;
  if ("error" in opened) throw opened.error;
  return opened.sheet;
};
