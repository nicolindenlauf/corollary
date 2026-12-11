/** Drawing a template with its input (see Template), for the engine's React entry. */
import type { Template } from "../api.ts";
import { type ComponentType, createElement, type ReactNode } from "react";

/** Draws a template with its input (see Template), as TanStack's flexRender: as a component
 * (its hooks its own), the template staying the same while its sheet is open. */
export const flexRender = <I extends object>(template: Template<I>, input: I): ReactNode =>
  createElement(template as ComponentType<I>, input);
