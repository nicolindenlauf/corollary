/** The engine's React entry: tells a widget whether its element is in view (see
 * WidgetHandle.showing), and out of view once it is gone (e.g. its section folded away). */
import type { WidgetHandle } from "../api.ts";
import { type RefObject, useEffect, useRef } from "react";

/** A ref for a widget's element: tells the widget whether it is in view (see
 * WidgetHandle.showing). */
export const useInView = <E extends Element>(widget: WidgetHandle): RefObject<E | null> => {
  const element = useRef<E>(null);
  useEffect(() => {
    const target = element.current;
    if (target === null) return;
    // Several at once where the page was busy: the last is how it is now.
    const observer = new IntersectionObserver((entries) =>
      widget.showing(entries.at(-1)!.isIntersecting),
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
      widget.showing(false);
    };
  }, [widget]);
  return element;
};
