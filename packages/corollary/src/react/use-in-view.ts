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
    const observer = new IntersectionObserver(([entry]) => widget.showing(entry.isIntersecting));
    observer.observe(target);
    return () => {
      observer.disconnect();
      widget.showing(false);
    };
  }, [widget]);
  return element;
};
