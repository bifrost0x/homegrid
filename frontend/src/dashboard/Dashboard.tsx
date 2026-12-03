import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DndContext, DragOverlay } from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import {
  Check,
  FolderPlus,
  GripVertical,
  LoaderCircle,
  LogOut,
  Plus,
  Move,
  Search,
  Settings,
  Sparkles,
  ChevronDown,
  Paintbrush,
  LayoutGrid,
  Archive,
  UserRound,
  Info,
  Undo2,
} from "lucide-react";
import {
  api,
  isApplePlatform,
  moveApplication,
  webSearchName,
  webSearchUrl,
  type Session,
} from "../lib";
import { emit, on } from "../events";
import { CommandPalette, ErrorMessage } from "../components";
import { backgroundImage } from "../themes";
import { applicationDrop, type ApplicationOrder } from "../sorting";
import { FirstRun } from "../FirstRun";
import { Brand } from "../Brand";
import { AppDragPreview, moveCategoryHintId } from "./AppCard";
import { CardMenu } from "./CardMenu";
import { CategorySection } from "./CategorySection";
import { DashboardContext, type DashboardState } from "./context";
import { DashboardDialogs, type DialogState } from "./DashboardDialogs";
import { Favorites } from "./Favorites";
import { Credits } from "./Credits";
import { Feedback } from "./Feedback";
import { LogoSuggestionBanner, LogoSuggestionDialog } from "./LogoSuggestions";
import {
  readDismissed,
  suggestionKey,
  useLogoSuggestions,
  writeDismissed,
} from "./useLogoSuggestions";
import { useAppearance } from "./useAppearance";
import { useCommandShortcut } from "./useCommandShortcut";
import { useDashboardData } from "./useDashboardData";
import { useOrganizeDrag } from "./useOrganizeDrag";
import { groupSpan, useGroupTracks } from "./useGroupTracks";

const settingsSections = [
  { tab: "Appearance", label: "Appearance", Icon: Paintbrush },
  { tab: "Layout", label: "Layout", Icon: LayoutGrid },
  { tab: "Backup", label: "Backup and import", Icon: Archive },
  { tab: "Account", label: "Account", Icon: UserRound },
  { tab: "About", label: "About HomeGrid", Icon: Info },
] as const;

/** A confirmation, optionally offering to undo the change it confirms. */
interface Toast {
  id: number;
  message?: string;
  /** Undo token of a change made in this tab. */
  undo?: string;
  /** When the toast appeared, to tell a stale undo list from a fresh one. */
  since: number;
}
/** Focus to restore once an action's refreshed data has rendered. */
interface PendingFocus {
  element: HTMLElement | null;
  /** Element ids to try when the element itself was re-created. */
  ids: string[];
  dataVersion: string;
  until: number;
}

export function Dashboard({ session }: { session: Session }) {
  const client = useQueryClient();
  const data = useDashboardData();
  const { apps, categories, settings, loading, refresh } = data;
  const [dialog, setDialog] = useState<DialogState>(null),
    [organizing, setOrganizing] = useState(false),
    [toast, setToast] = useState<Toast | null>(null),
    // null while closed, otherwise the text that opened it.
    [palette, setPalette] = useState<string | null>(null),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [reviewLogos, setReviewLogos] = useState(false),
    [dismissedLogos, setDismissedLogos] = useState(readDismissed);
  const toastCount = useRef(0),
    lastUndo = useRef<string | undefined>(undefined),
    pendingFocus = useRef<PendingFocus | null>(null);
  const showToast = useCallback(
    (next: Omit<Toast, "id" | "since">) =>
      setToast({ ...next, id: ++toastCount.current, since: Date.now() }),
    [],
  );
  useAppearance(settings, data.settingsLoaded);
  useCommandShortcut({
    open: palette !== null,
    blocked: dialog !== null || reviewLogos,
    onToggle: () => setPalette((open) => (open === null ? "" : null)),
    onType: (text) => setPalette(text),
  });
  useEffect(() => {
    const unsubscribe = [
      // Only changes made in this tab offer an undo in the toast. Older
      // records, also from other devices, stay in the account menu.
      on("homegrid:undo-available", (token) => {
        lastUndo.current = token;
        showToast({ undo: token });
        void client.invalidateQueries({ queryKey: ["undo"] });
      }),
      on("homegrid:configure-example", (app) =>
        setDialog({ kind: "app", app }),
      ),
    ];
    return () => unsubscribe.forEach((off) => off());
  }, [client, showToast]);
  // Reordering moves the focused card or group in the DOM, which drops
  // focus. Put it back once the refreshed order has rendered.
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || busy || !pending.until) return;
    const expired = Date.now() > pending.until;
    if (!expired && pending.dataVersion === data.dataVersion) return;
    pendingFocus.current = null;
    const active = document.activeElement;
    if (expired || (active && active !== document.body)) return;
    const target = pending.element?.isConnected
      ? pending.element
      : pending.ids
          .map((id) => document.getElementById(id))
          .find((element) => element);
    target?.focus();
  });

  const logoSuggestions = useLogoSuggestions(apps);
  const logoKey = suggestionKey(logoSuggestions);
  const showLogoBanner =
    !organizing &&
    logoSuggestions.some((s) => s.recommended) &&
    logoKey !== dismissedLogos;
  const latestUndo =
    data.latestUndo && Date.parse(data.latestUndo.expires_at) > Date.now()
      ? data.latestUndo
      : undefined;
  const toastUndo = toast?.undo
    ? data.undoRecords.find((record) => record.token === toast.undo)
    : undefined;
  // An undo-only toast waits for its label from the refreshed undo list.
  const toastMessage =
    toast?.message ??
    toastUndo?.label ??
    (toast?.undo && data.undoSettledAt > toast.since ? "Change saved." : "");

  async function action(
    fn: () => Promise<unknown>,
    message?: string,
    focusIds: string[] = [],
  ) {
    const active = document.activeElement;
    const focus: PendingFocus = {
      element:
        active instanceof HTMLElement && active !== document.body
          ? active
          : null,
      ids: focusIds,
      dataVersion: data.dataVersion,
      until: 0,
    };
    pendingFocus.current = focus;
    const undoBefore = lastUndo.current;
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await refresh();
      if (message)
        showToast({
          message,
          undo: lastUndo.current !== undoBefore ? lastUndo.current : undefined,
        });
    } catch (e) {
      setError(e);
      void data.refreshUndo();
    } finally {
      focus.until = Date.now() + 2000;
      setBusy(false);
    }
  }
  function undo(token: string) {
    setToast(null);
    void action(() => api("/undo", "POST", { token }), "Change undone.");
  }
  const reorder = (kind: "apps" | "categories", ids: number[]) =>
    action(() => api("/" + kind + "/reorder", "PUT", { ids }));
  function applyApplicationDrop(
    order: ApplicationOrder | null,
    restoreFocus = false,
  ) {
    if (!order || busy || !organizing) return;
    const target = order.move
      ? categories.find((category) => category.id === order.move?.category_id)
      : undefined;
    if (order.move && !target) return;
    void action(
      () => api("/apps/reorder", "PUT", order),
      target ? "Application moved to " + target.name + "." : undefined,
      // The card is re-created in its new group; a collapsed group shows
      // only its heading.
      restoreFocus && order.move
        ? [
            "move-category-" + order.move.id,
            "category-toggle-" + order.move.category_id,
          ]
        : [],
    );
  }
  const drag = useOrganizeDrag({
    apps,
    categories,
    enabled: organizing && !busy,
    onReorderCategories: (ids) => void reorder("categories", ids),
    onApplicationDrop: applyApplicationDrop,
  });

  const state: DashboardState = {
    busy,
    organizing,
    descriptions: settings.show_descriptions,
    statuses: data.statuses,
    categories,
    applications: {
      edit: (app) => setDialog({ kind: "app", app }),
      duplicate: (app) => setDialog({ kind: "app", duplicate: app }),
      remove: (app) => setDialog({ kind: "delete-app", app }),
      // One-field changes send only that field, so an edit made elsewhere
      // since this tab loaded the application is kept.
      toggleFavorite: (app) =>
        void action(
          () => api("/apps/" + app.id, "PATCH", { favorite: !app.favorite }),
          app.favorite ? "Removed from favorites." : "Added to favorites.",
        ),
      move: (app, offset) =>
        void reorder("apps", moveApplication(apps, app.id, offset)),
      moveToCategory: (app, categoryId) =>
        applyApplicationDrop(
          applicationDrop(apps, app.id, "app-category-" + categoryId),
          true,
        ),
    },
    categoryActions: {
      toggle: (category) =>
        void action(() =>
          api("/categories/" + category.id, "PATCH", {
            collapsed: !category.collapsed,
          }),
        ),
      edit: (category) => setDialog({ kind: "category", category }),
      remove: (category) => setDialog({ kind: "delete-category", category }),
      move: (category, offset) => {
        const from = categories.findIndex((c) => c.id === category.id);
        const to = from + offset;
        if (to >= 0 && to < categories.length)
          void reorder(
            "categories",
            arrayMove(
              categories.map((c) => c.id),
              from,
              to,
            ),
          );
      },
      addApplication: (category) =>
        setDialog({ kind: "app", categoryId: category.id }),
    },
  };

  const groupTracks = useGroupTracks(
    settings.group_columns === "auto" && !loading && apps.length > 0,
    [
      settings.card_style,
      settings.density,
      settings.content_width,
      organizing,
    ].join(" "),
  );
  const queryError = data.error;
  const empty = !loading && !apps.length;
  const visibleCategories = categories.filter(
    (category) =>
      organizing || apps.some((app) => app.category_id === category.id),
  );
  const wallpaper = backgroundImage(settings);
  const searchEngine = webSearchName(settings);
  const autoGroups = settings.group_columns === "auto";
  const shortcut = isApplePlatform() ? "⌘ K" : "Ctrl K";
  return (
    <div
      className={
        "dashboard " +
        settings.density +
        " " +
        settings.radius +
        (settings.blur ? " blurred" : "")
      }
      aria-busy={busy}
      data-width={settings.content_width}
      data-columns={settings.columns}
      data-groups={settings.group_columns}
      data-style={settings.card_style}
      data-strength={settings.background_strength}
    >
      {wallpaper && (
        <div
          className="custom-background"
          style={{ backgroundImage: wallpaper }}
        />
      )}
      <header className="topbar">
        <div className="topbar-title">
          <Brand markOnly={!empty} />
          {/* The welcome screen brings its own heading. */}
          {!empty &&
            (data.settingsLoaded ? (
              <h1>{settings.title}</h1>
            ) : (
              // Built-in defaults are no stand-in for a title still loading.
              <h1 className="title-pending">
                <span className="visually-hidden">HomeGrid</span>
              </h1>
            ))}
        </div>
        <nav aria-label="Main navigation">
          <button
            className="icon-button"
            aria-label="Open settings"
            title="Settings"
            onClick={() => setDialog({ kind: "settings" })}
          >
            <Settings size={19} />
          </button>
          <CardMenu
            label="Account"
            triggerLabel={null}
            triggerClassName="account-trigger"
            trigger={
              <>
                <span className="account-avatar" aria-hidden="true">
                  {session.username.slice(0, 1).toUpperCase()}
                </span>
                <span className="visually-hidden">
                  {"Account menu for " + session.username}
                </span>
                <span className="account-name" aria-hidden="true">
                  {session.username}
                </span>
                <ChevronDown size={15} aria-hidden="true" />
              </>
            }
            heading={
              <>
                <small>Signed in as</small>
                <strong>{session.username}</strong>
              </>
            }
            items={[
              ...settingsSections.map(({ tab, label, Icon }) => ({
                label,
                icon: <Icon size={15} />,
                onSelect: () => setDialog({ kind: "settings" as const, tab }),
              })),
              ...(logoSuggestions.length
                ? [
                    {
                      label: "Find logos",
                      icon: <Sparkles size={15} />,
                      separated: true,
                      onSelect: () => setReviewLogos(true),
                    },
                  ]
                : []),
              // The latest change on any device stays undoable here after
              // its toast is gone, named so nobody undoes the wrong thing.
              ...(latestUndo
                ? [
                    {
                      label: "Undo: " + latestUndo.label,
                      icon: <Undo2 size={15} />,
                      separated: true,
                      onSelect: () => {
                        if (!busy) undo(latestUndo.token);
                      },
                    },
                  ]
                : []),
              {
                label: "Sign out",
                icon: <LogOut size={15} />,
                separated: true,
                onSelect: () =>
                  void action(async () => {
                    emit("homegrid:signing-out");
                    await api("/auth/logout", "POST");
                    await client.invalidateQueries({ queryKey: ["session"] });
                  }),
              },
            ]}
          />
        </nav>
      </header>
      <main className="main-content">
        <div
          className={"toolbar" + (organizing ? " organizing" : "")}
          hidden={empty}
        >
          <button className="dashboard-search" onClick={() => setPalette("")}>
            <Search size={18} />
            <span>
              {searchEngine
                ? `Find an application or browse the web via ${searchEngine}…`
                : "Find an application…"}
            </span>
            <kbd>{shortcut}</kbd>
          </button>
          <div className="toolbar-actions">
            <button
              className={
                "button secondary organize-toggle " +
                (organizing ? "selected" : "")
              }
              aria-pressed={organizing}
              onClick={() => setOrganizing((v) => !v)}
            >
              {organizing ? <Check size={17} /> : <Move size={17} />}{" "}
              <span className="button-label">
                {organizing ? "Done organizing" : "Organize"}
              </span>
            </button>
            {organizing && logoSuggestions.length > 0 && (
              <button
                className="button secondary"
                onClick={() => setReviewLogos(true)}
              >
                <Sparkles size={17} />
                Find logos
              </button>
            )}
            {organizing && (
              <button
                className="button secondary category-create"
                onClick={() => setDialog({ kind: "category" })}
              >
                <FolderPlus size={17} />
                New category
              </button>
            )}
            <button
              className="button primary add-application"
              onClick={() => setDialog({ kind: "app" })}
            >
              <Plus size={18} />
              <span className="button-label">Add application</span>
            </button>
          </div>
        </div>
        <ErrorMessage error={error ?? queryError} />
        <Feedback
          id={toast?.id ?? 0}
          message={toastMessage}
          canUndo={!!toast?.undo}
          busy={busy}
          paused={dialog !== null || palette !== null || reviewLogos}
          onUndo={() => toast?.undo && undo(toast.undo)}
          onDismiss={() => setToast(null)}
        />
        {showLogoBanner && (
          <LogoSuggestionBanner
            count={logoSuggestions.filter((s) => s.recommended).length}
            onReview={() => setReviewLogos(true)}
            onDismiss={() => {
              writeDismissed(logoKey);
              setDismissedLogos(logoKey);
            }}
          />
        )}
        {queryError && (
          <button className="button secondary" onClick={() => void refresh()}>
            Retry loading
          </button>
        )}
        {!loading && (
          <Favorites
            apps={apps}
            onConfigure={(app) => setDialog({ kind: "app", app })}
          />
        )}
        {organizing && (
          <div className="organize-guidance" id={moveCategoryHintId}>
            <GripVertical size={16} />
            <span>
              Drag to arrange. Use the arrows to reorder, or choose a category
              to move an application.
              <span className="visually-hidden">
                {" "}
                With the keyboard, press Enter to move it to the chosen
                category.
              </span>
            </span>
          </div>
        )}
        {loading ? (
          <div className="dashboard-loading">
            <LoaderCircle className="spin" />
            Loading your services…
          </div>
        ) : apps.length ? (
          <DashboardContext.Provider value={state}>
            <DndContext {...drag.context}>
              <SortableContext
                items={categories.map((c) => "category-" + c.id)}
                strategy={rectSortingStrategy}
              >
                <div
                  className="category-list"
                  ref={groupTracks.ref}
                  style={
                    groupTracks.tracks
                      ? ({
                          "--tracks": groupTracks.tracks,
                        } as CSSProperties)
                      : undefined
                  }
                >
                  {visibleCategories.map((category, index) => {
                    const members = apps.filter(
                      (a) => a.category_id === category.id,
                    );
                    return (
                      <CategorySection
                        key={category.id}
                        category={category}
                        apps={members}
                        first={index === 0}
                        last={index === visibleCategories.length - 1}
                        showEmptyAction={apps.length > 0}
                        span={
                          autoGroups
                            ? groupSpan(
                                // A list stacks its applications in one column.
                                settings.card_style === "list"
                                  ? Math.min(members.length, 1)
                                  : members.length,
                                groupTracks,
                                settings.columns,
                                category.collapsed,
                              )
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
              </SortableContext>
              <DragOverlay dropAnimation={null}>
                {drag.draggedApp && <AppDragPreview app={drag.draggedApp} />}
              </DragOverlay>
            </DndContext>
          </DashboardContext.Provider>
        ) : null}
        {!loading && !queryError && !apps.length && (
          <FirstRun
            onAdd={() => setDialog({ kind: "app" })}
            onImport={() => setDialog({ kind: "settings", tab: "Backup" })}
            busy={busy}
            onExamples={() =>
              void action(
                () => api("/examples", "POST"),
                "Examples added. Choose one to add your URL.",
              )
            }
          />
        )}
        {!loading && (
          <Credits
            onSupport={() => setDialog({ kind: "settings", tab: "About" })}
          />
        )}
      </main>
      {palette !== null && (
        <CommandPalette
          apps={apps}
          categories={categories}
          initialQuery={palette}
          onClose={() => setPalette(null)}
          webSearch={(query) => webSearchUrl(settings, query)}
          webSearchName={searchEngine}
        />
      )}
      {reviewLogos && logoSuggestions.length > 0 && (
        <LogoSuggestionDialog
          suggestions={logoSuggestions}
          onClose={() => setReviewLogos(false)}
          onApplied={async (count) => {
            await refresh();
            if (count)
              showToast({
                message:
                  count === 1
                    ? "Logo updated for 1 application."
                    : `Logos updated for ${count} applications.`,
              });
          }}
        />
      )}
      <DashboardDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        apps={apps}
        categories={categories}
        settings={settings}
        settingsLoaded={data.settingsLoaded}
        settingsError={data.settingsError}
        onRetrySettings={data.retrySettings}
        busy={busy}
        setBusy={setBusy}
        refresh={refresh}
      />
    </div>
  );
}
