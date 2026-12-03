import {
  Component,
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./components/ui/dialog";
import { AlertCircle, Globe, Search, ArrowUpRight } from "lucide-react";
import {
  api,
  filterApps,
  launch,
  appHostname,
  categoryNameError,
  modifierLabel,
  type Application,
  type Category,
} from "./lib";
import { icons } from "./builtinIcons";
import { serviceIconUrl } from "./serviceIcons";
export function Icon({
  app,
}: {
  app: Pick<Application, "icon" | "url" | "name"> &
    Partial<Pick<Application, "icon_color">>;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [app.icon, app.url]);
  const Builtin = icons[app.icon.replace("builtin:", "")] ?? Globe;
  const serviceSrc = serviceIconUrl(app.icon);
  let src = serviceSrc || (app.icon.startsWith("/uploads/") ? app.icon : "");
  if (app.icon === "favicon") {
    try {
      src = new URL("/favicon.ico", app.url).href;
    } catch {
      src = "";
    }
  }
  return (
    <span
      className="app-icon"
      data-icon-color={app.icon_color ?? "auto"}
      data-service-icon={!!serviceSrc && !failed}
    >
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <Builtin size={23} strokeWidth={1.7} />
      )}
    </span>
  );
}
const CloseGuardContext = createContext<(dirty: boolean) => void>(() => {});

/**
 * Marks the surrounding Modal as holding unsaved input. Escape, the close
 * button and an outside click then ask before discarding it; explicit Cancel
 * and Discard buttons still close at once.
 */
export function useCloseGuard(dirty: boolean) {
  const setDirty = useContext(CloseGuardContext);
  useEffect(() => setDirty(dirty), [dirty, setDirty]);
  useEffect(() => () => setDirty(false), [setDirty]);
}

export function Modal({
  title,
  description,
  children,
  onClose,
  wide = false,
  className = "",
  restoreFocusTo,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
  /** Element id that receives focus on close when the opener is gone. */
  restoreFocusTo?: string;
}) {
  // The opener still has focus while the dialog renders for the first time.
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const [dirty, setDirty] = useState(false),
    [confirming, setConfirming] = useState(false);
  const escaped = useRef(false),
    keepEditing = useRef<HTMLButtonElement>(null),
    resumeFocus = useRef<HTMLElement | null>(null);
  const confirmId = useId();
  useEffect(() => {
    if (!dirty) setConfirming(false);
  }, [dirty]);
  useEffect(() => {
    if (confirming) keepEditing.current?.focus();
  }, [confirming]);
  function resume() {
    setConfirming(false);
    const element = resumeFocus.current;
    resumeFocus.current = null;
    if (element?.isConnected) element.focus();
  }
  function requestClose() {
    const fromEscape = escaped.current;
    escaped.current = false;
    if (!dirty) return onClose();
    if (confirming) {
      if (fromEscape) resume();
      return;
    }
    resumeFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setConfirming(true);
  }
  return (
    <CloseGuardContext.Provider value={setDirty}>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent
          className={[wide ? "wide" : "", className].join(" ").trim()}
          onEscapeKeyDown={(event) => {
            // Fields such as a search box use Escape themselves.
            const target = event.target;
            if (
              target instanceof Element &&
              target.closest("[data-local-escape]")
            ) {
              event.preventDefault();
              return;
            }
            escaped.current = true;
          }}
          onCloseAutoFocus={(event) => {
            // Radix only restores focus to a Dialog.Trigger, which HomeGrid
            // does not use; return focus to whatever opened the dialog.
            event.preventDefault();
            const target =
              opener?.isConnected && opener !== document.body
                ? opener
                : restoreFocusTo
                  ? document.getElementById(restoreFocusTo)
                  : null;
            target?.focus();
          }}
        >
          <div className="dialog-heading">
            <div>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>
                {description ?? "Manage your HomeGrid."}
              </DialogDescription>
            </div>
          </div>
          {confirming && (
            <div
              className="discard-confirm"
              role="group"
              aria-labelledby={confirmId}
            >
              <p id={confirmId}>Discard your unsaved changes?</p>
              <div>
                <button
                  type="button"
                  ref={keepEditing}
                  className="button secondary"
                  onClick={resume}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  className="button danger"
                  onClick={onClose}
                >
                  Discard changes
                </button>
              </div>
            </div>
          )}
          {children}
        </DialogContent>
      </Dialog>
    </CloseGuardContext.Provider>
  );
}
export function ErrorMessage({ error, id }: { error: unknown; id?: string }) {
  return error ? (
    <p className="error" role="alert" id={id}>
      <AlertCircle size={15} aria-hidden="true" />
      <span>{error instanceof Error ? error.message : String(error)}</span>
    </p>
  ) : null;
}

/** Whether an error means a code chunk of an older build is gone. */
export function isChunkLoadError(error: unknown) {
  return (
    error instanceof Error &&
    /dynamically imported module|importing a module script failed|unable to preload css/i.test(
      error.message,
    )
  );
}
export const updatedMessage =
  "HomeGrid was updated. Reload the page to continue.";

/**
 * Replaces a crashed subtree with a reload prompt. After an upgrade the
 * hashed chunks of the previous build no longer exist, and React keeps a
 * rejected lazy import, so only a reload recovers.
 */
export class UpdateBoundary extends Component<
  { children: ReactNode },
  { failed: boolean; chunk: boolean }
> {
  state = { failed: false, chunk: false };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, chunk: isChunkLoadError(error) };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="update-notice" role="alert">
        <p>
          {this.state.chunk
            ? updatedMessage
            : "Something went wrong. Reload the page to continue."}
        </p>
        <button
          type="button"
          className="button primary"
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      </div>
    );
  }
}

function resultCount(apps: number, web: boolean) {
  const found =
    apps === 0
      ? "No applications found"
      : apps === 1
        ? "1 application found"
        : apps + " applications found";
  return found + (web ? ", or search the web." : ".");
}

export function CommandPalette({
  apps,
  categories,
  onClose,
  webSearch,
  webSearchName,
  initialQuery = "",
}: {
  apps: Application[];
  categories: Category[];
  onClose: () => void;
  /** Returns the web search address for a query while web search is on. */
  webSearch?: (query: string) => string | undefined;
  /** Name of the selected web search, shown in the description. */
  webSearchName?: string;
  /** Text typed on the dashboard that opened the search. */
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery),
    [selected, setSelected] = useState(0);
  const results = filterApps(apps, categories, query);
  const searchUrl = webSearch?.(query);
  // The web search is the last option after every matching application.
  const optionCount = results.length + (searchUrl ? 1 : 0);
  const selectedIndex = Math.max(0, Math.min(selected, optionCount - 1));
  const activeId =
    optionCount === 0
      ? undefined
      : selectedIndex < results.length
        ? "result-" + results[selectedIndex].id
        : "result-web";
  const searchWeb = () => {
    if (!searchUrl) return;
    window.open(searchUrl, "_blank", "noopener,noreferrer");
    onClose();
  };
  // Ctrl or Cmd with Enter or a click opens the application in a new tab.
  const open = (app: Application, newTab: boolean) => {
    launch(app, newTab);
    onClose();
  };
  useEffect(() => {
    if (activeId)
      document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId, query, apps]);
  return (
    <Modal
      title="Find an application"
      className="command-palette"
      description={
        webSearchName
          ? `Search your services by name, address, description, or category, or browse the web via ${webSearchName}.`
          : "Search your services by name, address, description, or category."
      }
      onClose={onClose}
    >
      <div className="palette-search">
        <Search size={20} />
        <input
          autoFocus
          aria-label="Search applications"
          role="combobox"
          aria-expanded={optionCount > 0}
          aria-controls="search-results"
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          placeholder="Where would you like to go?"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelected((i) => Math.max(0, Math.min(i + 1, optionCount - 1)));
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelected((i) => Math.max(i - 1, 0));
            }
            if (e.key === "Enter" && results[selectedIndex]) {
              e.preventDefault();
              open(results[selectedIndex], e.ctrlKey || e.metaKey);
            } else if (e.key === "Enter" && activeId === "result-web") {
              e.preventDefault();
              searchWeb();
            }
          }}
        />
      </div>
      <div className="search-results" role="listbox" id="search-results">
        {results.map((app, i) => (
          <button
            role="option"
            tabIndex={-1}
            aria-selected={selectedIndex === i}
            id={"result-" + app.id}
            className={"search-result " + (selectedIndex === i ? "active" : "")}
            key={app.id}
            onMouseMove={() => setSelected(i)}
            onClick={(event) => open(app, event.ctrlKey || event.metaKey)}
          >
            <Icon app={app} />
            <span>
              <strong>{app.name}</strong>
              <small>
                {app.description || appHostname(app.url)} ·{" "}
                {categories.find((c) => c.id === app.category_id)?.name}
              </small>
            </span>
            <ArrowUpRight size={17} />
          </button>
        ))}
        {searchUrl && (
          <button
            role="option"
            tabIndex={-1}
            aria-selected={activeId === "result-web"}
            id="result-web"
            className={
              "search-result web-search " +
              (activeId === "result-web" ? "active" : "")
            }
            onMouseMove={() => setSelected(results.length)}
            onClick={searchWeb}
          >
            <span className="web-search-icon" aria-hidden="true">
              <Globe size={20} />
            </span>
            <span>
              <strong>Search the web for “{query.trim()}”</strong>
              <small>{new URL(searchUrl).hostname}</small>
            </span>
            <ArrowUpRight size={17} />
          </button>
        )}
      </div>
      {/* Mounted from the start so screen readers announce every change. */}
      <div className="search-status" role="status">
        {optionCount === 0 ? (
          <div className="search-empty">
            <Search size={24} />
            <h3>No applications found</h3>
            <p>Try a different name, address or category.</p>
          </div>
        ) : (
          query.trim() && (
            <span className="visually-hidden">
              {resultCount(results.length, !!searchUrl)}
            </span>
          )
        )}
      </div>
      <div className="palette-hint">
        <span>↑ ↓ to navigate</span>
        <span>↵ to open · {modifierLabel()}↵ new tab · esc to close</span>
      </div>
    </Modal>
  );
}
export function CategoryForm({
  category,
  onSave,
  onClose,
}: {
  category?: Category;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name ?? ""),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) {
          setError("Enter a category name.");
          return;
        }
        const tooLong = categoryNameError(name.trim());
        if (tooLong) {
          setError(tooLong);
          return;
        }
        setBusy(true);
        try {
          await onSave(name.trim());
          onClose();
        } catch (e) {
          setError(e);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Category name
        <input
          autoFocus
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Media & entertainment"
        />
      </label>
      <ErrorMessage error={error} />
      <div className="dialog-footer">
        <button type="button" className="button secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="button primary" disabled={busy}>
          {busy ? "Saving…" : category ? "Save category" : "Create category"}
        </button>
      </div>
    </form>
  );
}
export async function saveApp(
  data: Omit<Application, "id" | "sort_order">,
  app?: Application,
) {
  if (!app) {
    await api("/apps", "POST", data);
    return;
  }
  // Send only what the form changed, so a field edited elsewhere since the
  // dialog opened (a favorite, a category move) keeps its newer value.
  const changes = Object.fromEntries(
    Object.entries(data).filter(
      ([key, value]) => app[key as keyof typeof data] !== value,
    ),
  );
  await api("/apps/" + app.id, "PATCH", changes);
}
