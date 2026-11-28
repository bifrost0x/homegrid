import { useLayoutEffect, useState } from "react";

/**
 * Number of application columns that fit the category list, for the
 * automatic group layout. The minimum column width, the gap and the room a
 * category heading needs come from the stylesheet (--track-min, --track-gap,
 * --heading-min, all in px), so card style and screen
 * size stay a CSS concern. Counting from the width rather than reading the
 * resolved grid keeps implicit columns from a too-wide group out of the
 * count. `style` names the layout options that change those properties
 * without a resize.
 */
export function useGroupTracks(enabled: boolean, style: string) {
  const [node, setNode] = useState<HTMLElement | null>(null),
    [layout, setLayout] = useState({ tracks: 0, minSpan: 1 });
  useLayoutEffect(() => {
    if (!enabled || !node) return;
    const measure = () => {
      const computed = getComputedStyle(node);
      const min = parseFloat(computed.getPropertyValue("--track-min")) || 220;
      const gap = parseFloat(computed.getPropertyValue("--track-gap")) || 0;
      const heading =
        parseFloat(computed.getPropertyValue("--heading-min")) || 130;
      const width = node.clientWidth;
      const tracks = Math.max(1, Math.floor((width + gap) / (min + gap)));
      const track = (width - (tracks - 1) * gap) / tracks;
      // Narrow columns (tiles on a phone, or a heading with its organize
      // controls) would cut a category's name.
      const minSpan = Math.min(
        tracks,
        Math.max(1, Math.ceil((heading + gap) / (track + gap))),
      );
      setLayout((current) =>
        current.tracks === tracks && current.minSpan === minSpan
          ? current
          : { tracks, minSpan },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, node, style]);
  return {
    ref: setNode,
    tracks: enabled ? layout.tracks : 0,
    minSpan: enabled ? layout.minSpan : 1,
  };
}

/**
 * Columns a category spans: one per application, at most the columns that
 * fit and the requested applications per row, and at least the room its
 * heading needs. Collapsed and empty categories show only their heading.
 */
export function groupSpan(
  count: number,
  layout: { tracks: number; minSpan: number },
  requested: string,
  collapsed: boolean,
) {
  const shown = collapsed ? 1 : Math.max(1, count);
  const cap = Number(requested) || Infinity;
  const span = Math.min(shown, cap, layout.tracks || Infinity);
  return Math.max(1, span, Math.min(layout.minSpan, layout.tracks || 1));
}
