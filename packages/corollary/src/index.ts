/**
 * The engine's headless entry: the declarations, the formulas' library, their kinds, the
 * settings, the handles, and the page's setup. One of its three entry points, with worker.ts
 * (in the app's worker script) and react.ts (hooks and the arrows): the app imports the engine
 * through these only. The types are declared in api.ts; README.md shows a minimal app.
 */

// ─────────────────────────────────────────────────────────────── declaring sheets

export { defineTable, fixedRows } from "./engine/spec.ts";
export type {
  AnyRow,
  ColumnDef,
  ColumnGroupDef,
  EntryGroupDef,
  GroupMeta,
  Comment,
  EditorOf,
  Editors,
  EntryDef,
  ItemDef,
  ItemMeta,
  Loader,
  RendererOf,
  Renderers,
  RowsLoader,
  SheetData,
  SheetDef,
  SlotDef,
  SlotMeta,
  TableDef,
  WidgetDef,
} from "./api.ts";
export type { Observations, ObservationsSource, TimeLimitSource } from "./api.ts";
export type { DataSource } from "./api.ts";
export { codeOf, withCode } from "./engine/code.ts";
export type { Formula, FormulaCode, FormulaRef } from "./api.ts";
export {
  ancestors,
  children,
  col,
  data,
  descendants,
  formula,
  history,
  input,
  inputOf,
  maybe,
  observation,
  parent,
  rows,
  series,
  sheetData,
  widgetFamily,
  widget,
} from "./engine/reads.ts";
export type {
  EntryPicker,
  WidgetFamily,
  WidgetRef,
  FormulaFn,
  History,
  InputRange,
  Observed,
  WidgetPick,
  Inputs,
  Read,
  ReadOf,
  Reads,
  ReadValue,
  Relation,
} from "./api.ts";

// ─────────────────────────────────────────────────────────────── the formulas' library

export {
  addDays,
  CalculationError,
  daysBetween,
  fail,
  localDate,
  strict,
} from "./engine/library.ts";

// ─────────────────────────────────────────────────────────────── kinds and language

export type {
  Breakdown,
  NativeKinds,
  ValueAt,
  Detailed,
  FieldMeta,
  FunctionShown,
  Kinds,
  ListCell,
  Part,
  SeriesObservation,
  Series,
  Field,
  Kind,
} from "./api.ts";
export { AROUND, ELAPSED, EXTENT, FROM_ZERO, NUMBER } from "./engine/kinds.ts";
export type { AppKindFacts, AxisRange, ChartVariant, FilterVariant, KindFacts } from "./api.ts";
export type { DateRange, FieldFilter, FilterValue, NumberRange, SortKey } from "./api.ts";
export type { Declared, Language, LanguageMap } from "./api.ts";

// ─────────────────────────────────────────────────────────────── reading declarations

export { kindOf } from "./engine/kinds.ts";
export { viewerText } from "./engine/language.ts";
export { byPartOrder, comparable, fieldOf, partKindOf, TOTAL_FIELD } from "./engine/filters.ts";
export type { FieldColumn } from "./api.ts";
export { itemKeys } from "./handles/history.ts";
export { breakdownOf } from "./engine/cells.ts";
export { pathKeys, rowKeyOf } from "./engine/tree.ts";
export { slotsOf } from "./engine/spec.ts";

// ─────────────────────────────────────────────────────────────── settings

export type {
  ColumnSettings,
  ItemSettings,
  SettingPath,
  SettingsByPath,
  SettingsRequest,
  SettingsSource,
  SheetSettings,
  SlotSettings,
  AverageWindow,
  TableSettings,
  WidgetSettings,
  EntrySettings,
} from "./api.ts";
export { settingPaths, settingsByPath, withRequest } from "./engine/settings.ts";
export { HIDDEN, START } from "./engine/positions.ts";

// ─────────────────────────────────────────────────────────────── handles

export type { Handle } from "./api.ts";
export type { GroupRun, GroupState, ItemHandle } from "./api.ts";
export type { LoadState, OpenOptions, SheetEvent, SheetHandle, SheetState } from "./api.ts";
export type {
  ColumnInput,
  ColumnState,
  FilterState,
  RowState,
  TableHandle,
  ItemLoads,
  TableState,
  ValueWidth,
} from "./api.ts";
export type { FieldChoice, FilterOption } from "./api.ts";
export type { WidgetHandle, WidgetState, EntryState } from "./api.ts";
export type { EditorState } from "./api.ts";
export type { SlotState } from "./api.ts";
export type { CellHandle, CellState, ReadyCell, SettledCellState } from "./api.ts";
export type { ItemTemplates, KindTemplates, SlotTemplates, Template, Templates } from "./api.ts";
export type { HistoryHandle, HistorySeries, HistoryState, HistoryTarget } from "./api.ts";
export type { FailureReason } from "./api.ts";

// ─────────────────────────────────────────────────────────────── the page's setup

export { createEngine } from "./handles/engine.ts";
export type { Engine } from "./api.ts";
export { PAGE_DEFAULTS } from "./config.ts";
export type { PageConfig, SharedConfig, SheetLoader } from "./api.ts";
