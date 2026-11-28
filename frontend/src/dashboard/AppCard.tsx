import { useRef, useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Pencil,
  Star,
  Trash2,
} from "lucide-react";
import {
  appHostname,
  isExampleApp,
  type Application,
  type ServiceState,
} from "../lib";
import { Icon } from "../components";
import { CardMenu } from "./CardMenu";
import { useDashboard } from "./context";

export function AppCard({
  app,
  first,
  last,
}: {
  app: Application;
  first: boolean;
  last: boolean;
}) {
  const { busy, organizing, descriptions, statuses, categories, applications } =
    useDashboard();
  const sortable = useSortable({
    id: "app-" + app.id,
    disabled: busy || !organizing,
  });
  const example = isExampleApp(app);
  const LaunchElement = example ? "button" : "a";
  const state: ServiceState | undefined =
    statuses && !example ? (statuses[String(app.id)] ?? "unknown") : undefined;
  return (
    <article
      id={"app-" + app.id}
      data-testid="application-card"
      className={
        "app-card" +
        (organizing ? " organizing" : "") +
        (app.favorite ? " is-favorite" : "") +
        (state === "down" ? " is-down" : "") +
        (sortable.isDragging ? " dragging" : "")
      }
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      <LaunchElement
        className="app-link"
        href={example ? undefined : app.url}
        type={example ? "button" : undefined}
        onAuxClick={(event) => {
          if (organizing) event.preventDefault();
        }}
        onClick={(event) => {
          if (organizing) {
            event.preventDefault();
            return;
          }
          if (example) {
            event.preventDefault();
            applications.edit(app);
          }
        }}
        target={app.open_in_new_tab ? "_blank" : undefined}
        rel={app.open_in_new_tab ? "noopener noreferrer" : undefined}
      >
        <Icon app={app} />
        <span className="app-copy">
          {/* The dot sits outside the name, so a long name cannot clip it. */}
          <span className="app-title">
            <strong>{app.name}</strong>
            {state && <StatusDot state={state} />}
          </span>
          {example ? (
            <small className="example-label">Example · Add your URL</small>
          ) : state === "down" ? (
            <small className="offline-label" aria-hidden="true">
              Offline
            </small>
          ) : (
            descriptions && (
              <small>{app.description || appHostname(app.url)}</small>
            )
          )}
        </span>
      </LaunchElement>
      <div className="card-actions">
        {organizing && (
          <>
            <button
              className="drag-handle"
              aria-label={"Drag " + app.name}
              {...sortable.attributes}
              {...sortable.listeners}
            >
              <GripVertical size={14} />
            </button>
            {/* aria-disabled keeps focus on the button while a move is saved. */}
            <button
              className="icon-button"
              aria-label={"Move " + app.name + " up"}
              aria-disabled={first || busy || undefined}
              onClick={() => {
                if (!first && !busy) applications.move(app, -1);
              }}
            >
              <ArrowUp size={14} />
            </button>
            <button
              className="icon-button"
              aria-label={"Move " + app.name + " down"}
              aria-disabled={last || busy || undefined}
              onClick={() => {
                if (!last && !busy) applications.move(app, 1);
              }}
            >
              <ArrowDown size={14} />
            </button>
          </>
        )}
        <button
          className="icon-button favorite-toggle"
          aria-label={
            (app.favorite ? "Remove " : "Add ") +
            app.name +
            (app.favorite ? " from favorites" : " to favorites")
          }
          aria-pressed={app.favorite}
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) applications.toggleFavorite(app);
          }}
          title={app.favorite ? "Remove from favorites" : "Add to favorites"}
        >
          <Star size={15} fill={app.favorite ? "currentColor" : "none"} />
        </button>
        <CardMenu
          label={app.name}
          items={[
            {
              label: "Edit",
              name: "Edit " + app.name,
              icon: <Pencil size={15} />,
              onSelect: () => applications.edit(app),
            },
            {
              label: "Duplicate",
              name: "Duplicate " + app.name,
              icon: <Copy size={15} />,
              onSelect: () => applications.duplicate(app),
            },
            // Phone tiles have no room for a star, so it is also here.
            {
              label: app.favorite
                ? "Remove from favorites"
                : "Add to favorites",
              name:
                (app.favorite ? "Remove " : "Add ") +
                app.name +
                (app.favorite ? " from favorites" : " to favorites"),
              icon: (
                <Star size={15} fill={app.favorite ? "currentColor" : "none"} />
              ),
              onSelect: () => {
                if (!busy) applications.toggleFavorite(app);
              },
            },
            {
              label: "Delete",
              name: "Delete " + app.name,
              icon: <Trash2 size={15} />,
              danger: true,
              onSelect: () => applications.remove(app),
            },
          ]}
        />
        {organizing && <CategorySelect app={app} />}
      </div>
    </article>
  );
}

/** Id of the organize guidance that explains the keyboard behavior. */
export const moveCategoryHintId = "move-category-hint";

/**
 * Moves an application to another category. A pointer or touch choice moves
 * it at once. Arrow keys and type-ahead change a closed select's value on
 * every key press, so those choices wait for Enter (or leaving the field)
 * instead of moving the application through every category on the way.
 */
function CategorySelect({ app }: { app: Application }) {
  const { busy, categories, applications } = useDashboard();
  const [pending, setPending] = useState<number>();
  const keyboard = useRef(false);
  function commit(categoryId: number) {
    setPending(undefined);
    if (categoryId !== app.category_id && !busy)
      applications.moveToCategory(app, categoryId);
  }
  return (
    <select
      id={"move-category-" + app.id}
      className="move-category-select"
      aria-label={"Move " + app.name + " to category"}
      aria-describedby={moveCategoryHintId}
      value={pending ?? app.category_id}
      disabled={busy}
      onPointerDown={() => {
        keyboard.current = false;
      }}
      onKeyDown={(event) => {
        if (pending !== undefined && event.key === "Enter") {
          event.preventDefault();
          commit(pending);
          return;
        }
        if (pending !== undefined && event.key === "Escape") {
          event.preventDefault();
          setPending(undefined);
          return;
        }
        // Keys that open the option list leave the choice to that list.
        keyboard.current = !(
          event.altKey ||
          event.key === " " ||
          event.key === "F4" ||
          event.key === "Enter"
        );
      }}
      onChange={(event) => {
        const next = Number(event.target.value);
        if (keyboard.current) setPending(next);
        else commit(next);
      }}
      onBlur={() => {
        keyboard.current = false;
        if (pending !== undefined) commit(pending);
      }}
    >
      {categories.map((category) => (
        <option key={category.id} value={category.id}>
          {category.name}
        </option>
      ))}
    </select>
  );
}

const stateLabels: Record<ServiceState, string> = {
  up: "Online",
  down: "Offline",
  unknown: "Status unknown",
};

function StatusDot({ state }: { state: ServiceState }) {
  return (
    <>
      <span
        className={"status-dot " + state}
        title={stateLabels[state]}
        aria-hidden="true"
      />
      <span className="visually-hidden">, {stateLabels[state]}</span>
    </>
  );
}

/** Lightweight copy of a card shown under the pointer while dragging. */
export function AppDragPreview({ app }: { app: Application }) {
  return (
    <div className="app-card app-drag-preview" aria-hidden="true">
      <div className="app-link">
        <Icon app={app} />
        <span className="app-copy">
          <strong>{app.name}</strong>
        </span>
      </div>
    </div>
  );
}
