/**
 * The engine on the page (see createEngine): made of the app's config, it opens the app's
 * sheets by id (see SheetLoader), each checked as it opens (in development, also what their
 * formulas name besides their reads: see PageConfig.dev), and calculates them in its workers.
 */
import type {
  Engine,
  OpenOptions,
  PageConfig,
  SheetDef,
  SheetHandle,
  SheetSettings,
} from "../api.ts";
import { Pool } from "../compute/pool.ts";
import { sheetKey } from "../compute/protocol.ts";
import { Calculations } from "../compute/sheet.ts";
import { loadsOf } from "../data/loads.ts";
import { register } from "../config.ts";
import { createPageClient } from "../data/page-client.ts";
import { defaultsOf } from "../engine/settings.ts";
import { specOf } from "../engine/spec.ts";
import { warnUnread } from "../engine/unread.ts";

import { checkSheet, type EngineParts, SheetHandleImpl } from "./sheet.ts";

class EngineImpl implements Engine {
  private readonly parts: EngineParts;
  /** Whether it is closed (see Engine.close). */
  private closed = false;

  constructor(config: PageConfig) {
    const client = createPageClient();
    this.parts = { config, pool: new Pool(config), client, calculations: new Calculations(client) };
  }

  readonly open = async (
    id: string,
    params: unknown,
    options: OpenOptions,
  ): Promise<SheetHandle> => {
    this.refuseClosed();
    const { config, client } = this.parts;
    const request = { id, params };
    const sheet = await config.sheets(id, params);
    this.refuseClosed();
    const loads = loadsOf(client, sheetKey(request), specOf(sheet), config.rowsFreshMs);
    const handle = new SheetHandleImpl(this.parts, request, sheet, loads, options);
    // In development, what its formulas name besides their reads (see PageConfig.dev).
    if (config.dev)
      warnUnread(sheet).catch((error: unknown) =>
        console.error("The sheet's formulas couldn't be checked", error),
      );
    return handle;
  };

  readonly check = (sheet: SheetDef): void => checkSheet(sheet, this.parts.config.templates);

  readonly defaultsOf = (sheet: SheetDef): SheetSettings => defaultsOf(specOf(sheet));

  readonly close = (): void => {
    if (this.closed) return;
    this.closed = true;
    const { pool, calculations, client } = this.parts;
    for (const calculation of [...calculations.running.values()]) calculation.drop();
    pool.terminate();
    client.clear();
  };

  private refuseClosed() {
    if (this.closed) throw new Error("A sheet opened of an engine closed (see Engine.close)");
  }
}

/** An engine on the page, of the app's config (see PageConfig): its workers, query cache and
 * calculations its own, its kinds and language map registered for its realm (see
 * SharedConfig). */
export const createEngine = (config: PageConfig): Engine => {
  register(config);
  return new EngineImpl(config);
};
