import { expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Active, Over } from "@dnd-kit/core";
import { useOrganizeDrag } from "./dashboard/useOrganizeDrag";
import type { Application } from "./lib";

const app = (id: number, name: string, category_id: number): Application => ({
  id,
  name,
  url: "https://" + name.toLowerCase() + ".lan",
  description: "",
  icon: "builtin:server",
  category_id,
  sort_order: id,
  open_in_new_tab: true,
  favorite: false,
  icon_color: "auto",
});

it("announces drags with names and positions instead of internal ids", () => {
  const { result } = renderHook(() =>
    useOrganizeDrag({
      apps: [app(1, "Jellyfin", 1), app(2, "Plex", 1), app(3, "Grafana", 2)],
      categories: [
        { id: 1, name: "Media", sort_order: 0, collapsed: false },
        { id: 2, name: "Monitoring", sort_order: 1, collapsed: false },
      ],
      enabled: true,
      onReorderCategories: () => {},
      onApplicationDrop: () => {},
    }),
  );
  const { announcements, screenReaderInstructions } =
    result.current.context.accessibility;
  const active = { id: "app-1" } as Active;
  const over = (id: string) => ({ id }) as Over;
  expect(announcements.onDragStart({ active })).toBe(
    "Picked up Jellyfin, position 1 of 2 in Media.",
  );
  expect(announcements.onDragOver({ active, over: over("app-2") })).toBe(
    "Jellyfin is over Plex, position 2 of 2 in Media.",
  );
  expect(
    announcements.onDragOver({ active, over: over("app-category-2") }),
  ).toBe("Jellyfin is over category Monitoring.");
  expect(
    announcements.onDragEnd({ active, over: over("app-category-2") }),
  ).toBe("Jellyfin was dropped on category Monitoring.");
  expect(
    announcements.onDragOver({
      active: { id: "category-2" } as Active,
      over: over("category-1"),
    }),
  ).toBe("Category Monitoring is over category Media, position 1 of 2.");
  expect(announcements.onDragCancel({ active, over: null })).toContain(
    "cancelled",
  );
  expect(screenReaderInstructions.draggable).toContain("Space or Enter");
  for (const text of [
    announcements.onDragStart({ active }),
    announcements.onDragOver({ active, over: over("app-2") }),
  ])
    expect(text).not.toMatch(/app-\d|category-\d/);
});
