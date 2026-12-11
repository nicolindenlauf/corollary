import { tare } from "@nico.lindenlauf/tare";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./index.css";

// What the browser keeps of the playground (see settings.ts), declared as its modules load.
tare.start({ namespace: "corollary-playground" });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
