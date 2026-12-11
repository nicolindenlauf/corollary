/** Ends a switch over every member of a union (e.g. every Kind): one added to the union
 * then fails to compile until each such switch handles it. */
export const unreachable = (value: never): never => {
  throw new Error(`Unhandled ${JSON.stringify(value)}`);
};
