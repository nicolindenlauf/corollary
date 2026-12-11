/**
 * What the page and its calculation workers are both given (see SharedConfig): the playground's
 * kinds, its language map, and its sheets by id, each made once of what it is opened with.
 */
import type { SharedConfig, SheetDef } from "@nico.lindenlauf/corollary";
import { diceSheet } from "./dice.ts";
import { KINDS, LANGUAGE } from "./kinds.ts";
import { shopSheet, type ShopParams } from "./shop.ts";

export type SheetId = "shop" | "dice";

const made = new Map<string, SheetDef>();

/** A sheet as declared: the same object each time it is asked for with the same params. */
export const sheetOf = (id: string, params: unknown): SheetDef => {
  const key = `${id} ${JSON.stringify(params)}`;
  let sheet = made.get(key);
  if (sheet === undefined) {
    if (id === "shop") sheet = shopSheet(params as ShopParams);
    else if (id === "dice") sheet = diceSheet;
    else throw new Error(`No sheet ${id}`);
    made.set(key, sheet);
  }
  return sheet;
};

export const SHARED: SharedConfig = {
  kinds: KINDS,
  language: LANGUAGE,
  sheets: async (id, params) => sheetOf(id, params),
};
