import { useRef, useState } from "react";
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import type { Application, Category } from "../lib";
import {
  applicationDrop,
  applicationDropAfter,
  launcherCollisionDetection,
  launcherKeyboardCoordinates,
  type ApplicationOrder,
} from "../sorting";

interface Options {
  apps: Application[];
  categories: Category[];
  enabled: boolean;
  onReorderCategories: (ids: number[]) => void;
  onApplicationDrop: (order: ApplicationOrder | null) => void;
}

/** Drag-and-drop wiring for Organize mode: sensors, collisions and drop handling. */
export function useOrganizeDrag({
  apps,
  categories,
  enabled,
  onReorderCategories,
  onApplicationDrop,
}: Options) {
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const [draggedApp, setDraggedApp] = useState<Application | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: launcherKeyboardCoordinates,
    }),
  );
  const collisionDetection: CollisionDetection = (args) => {
    // Collision coordinates and droppable rects share the current viewport,
    // including while auto-scrolling. The source grab offset is irrelevant.
    pointer.current = args.pointerCoordinates;
    return launcherCollisionDetection(args);
  };
  // Screen readers hear names and positions instead of internal ids.
  function describe(id: string | number) {
    const [kind, ...rest] = String(id).split("-");
    if (kind === "app" && rest[0] === "category") {
      const category = categories.find((c) => c.id === Number(rest[1]));
      return category ? "category " + category.name : "a category";
    }
    if (kind === "category") {
      const category = categories.find((c) => c.id === Number(rest[0]));
      if (!category) return "a category";
      const position = categories.indexOf(category) + 1;
      return `category ${category.name}, position ${position} of ${categories.length}`;
    }
    const app = apps.find((a) => a.id === Number(rest[0]));
    if (!app) return "an application";
    const siblings = apps.filter((a) => a.category_id === app.category_id);
    const category = categories.find((c) => c.id === app.category_id);
    return `${app.name}, position ${siblings.indexOf(app) + 1} of ${siblings.length}${category ? " in " + category.name : ""}`;
  }
  const name = (id: string | number) => describe(id).split(", position")[0];
  const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${describe(active.id)}.`,
    onDragOver: ({ active, over }) =>
      sentence(
        over && over.id !== active.id
          ? `${name(active.id)} is over ${describe(over.id)}.`
          : `${name(active.id)} is not over another position.`,
      ),
    onDragEnd: ({ active, over }) =>
      sentence(
        over && over.id !== active.id
          ? `${name(active.id)} was dropped on ${name(over.id)}.`
          : `${name(active.id)} was dropped in its original position.`,
      ),
    onDragCancel: ({ active }) =>
      `Moving ${name(active.id)} was cancelled. It is back in its original position.`,
  };
  function reset() {
    pointer.current = null;
    setDraggedApp(null);
  }
  function onDragStart({ active }: DragStartEvent) {
    pointer.current = null;
    setDraggedApp(apps.find((app) => "app-" + app.id === active.id) ?? null);
  }
  function onDragEnd(event: DragEndEvent) {
    const lastPointer = pointer.current;
    reset();
    if (!enabled || !event.over || event.active.id === event.over.id) return;
    const [kind, id] = String(event.active.id).split("-");
    if (kind === "app") {
      const activeRect = event.active.rect.current.translated;
      const grid = document
        .getElementById(String(event.over.id))
        ?.closest(".app-grid");
      // Computed tracks reflect list mode and responsive single-column layouts.
      const tracks = grid
        ? getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/)
        : [];
      const after = applicationDropAfter(
        event.over.rect,
        activeRect,
        lastPointer,
        tracks.length === 1,
      );
      onApplicationDrop(
        applicationDrop(apps, Number(id), String(event.over.id), after),
      );
      return;
    }
    if (!String(event.over.id).startsWith(kind + "-")) return;
    const [, over] = String(event.over.id).split("-");
    const from = categories.findIndex((c) => c.id === Number(id)),
      to = categories.findIndex((c) => c.id === Number(over));
    if (from >= 0 && to >= 0)
      onReorderCategories(
        arrayMove(
          categories.map((c) => c.id),
          from,
          to,
        ),
      );
  }
  return {
    draggedApp,
    context: {
      accessibility: {
        announcements,
        screenReaderInstructions: {
          draggable:
            "To pick it up, press Space or Enter. Use the arrow keys to move it, Space or Enter to drop it, or Escape to cancel.",
        },
      },
      sensors,
      collisionDetection,
      onDragStart,
      onDragCancel: reset,
      onDragEnd,
    },
  };
}
