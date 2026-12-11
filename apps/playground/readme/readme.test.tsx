/**
 * The README's minimal app: these files are its code blocks, as they are there, and it does
 * what its "What happens" says, drawn in Chromium.
 */
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import readme from "../../../README.md?raw";
import { App } from "./App.tsx";
import app from "./App.tsx?raw";
import { settingsSource } from "./engine.tsx";
import engine from "./engine.tsx?raw";
import sheet from "./sheet.ts?raw";
import worker from "./worker.ts?raw";

it("is the README's code, block by block", () => {
  const blocks = Object.fromEntries(
    [...readme.matchAll(/^### `([^`]+)`[^\n]*\n[\s\S]*?```tsx?\n([\s\S]*?)```/gm)].map(
      ([, file, code]) => [file, code],
    ),
  );
  expect(blocks).toEqual({
    "sheet.ts": sheet,
    "worker.ts": worker,
    "engine.tsx": engine,
    "App.tsx": app,
  });
});

/** The fruits' names, as the table lists them. */
const listed = () =>
  [...document.querySelectorAll("tbody tr")].map((row) => row.querySelector("td")?.textContent);

it("calculates, shows its formulas and sorts as the README says", async () => {
  const screen = await render(<App />);
  await expect.element(screen.getByText("Fruits")).toBeVisible();

  // The total of every fruit's price with tax: (0.5 + 0.8 + 1.9) × 1.19.
  await expect.element(screen.getByText("Total with tax: 3.81")).toBeVisible();
  // Prices with two decimals, by their template; the function as its code.
  await expect.element(screen.getByRole("cell", { name: "0.50" })).toBeVisible();
  await expect.element(screen.getByText("With tax: (price) => price * 1.19")).toBeVisible();

  // Sorted by its labelling column, then by price, the sort written to the app's settings.
  expect(listed()).toEqual(["Apple", "Mango", "Pear"]);
  // Its title: its formula, shown on hover.
  const price = screen.getByTitle("({ price }) => price");
  await price.click();
  await expect.element(price).toHaveTextContent("Price ↑");
  expect(listed()).toEqual(["Apple", "Pear", "Mango"]);
  expect(settingsSource.get().tables.fruits.sort).toEqual([{ id: "price", desc: false }]);
  await expect.element(screen.getByText("Total with tax: 3.81")).toBeVisible();
});
