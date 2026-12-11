/** Calendar dates as ISO strings ("2026-11-21"), as the date kinds hold them, counted in whole
 * days whatever the time zone: a date is its midnight in UTC. How they are shown is the app's.
 * The formulas' library (engine/library.ts) holds those a formula needs. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A date's midnight in UTC (its moment in ms): where it starts on a time axis. */
const midnight = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/** The days from one date to another (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string) =>
  Math.round((midnight(to) - midnight(from)) / DAY_MS);

/** The date `days` days after `iso`. */
export const addDays = (iso: string, days: number) =>
  new Date(midnight(iso) + days * DAY_MS).toISOString().slice(0, 10);

/** A moment's date where the viewer is. */
export const localDate = (moment: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`;
};
