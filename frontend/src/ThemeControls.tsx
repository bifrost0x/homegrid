import { useId } from "react";
import { defaults, searchEngines, type Settings } from "./lib";
import { Segmented } from "./AppearanceEditor";

const groupOptions = [
  { value: "auto", label: "Automatic" },
  { value: "1", label: "One" },
  { value: "2", label: "Two" },
  { value: "3", label: "Three" },
] as const;
const styleOptions = [
  { value: "cards", label: "Cards" },
  { value: "tiles", label: "Tiles" },
  { value: "list", label: "List" },
] as const;
const styleHints: Record<string, string> = {
  cards: "Icon, name and details side by side.",
  tiles: "Centered icons. On a phone, a home-screen icon grid.",
  list: "One application per row.",
};

export function LayoutControls({
  settings,
  onChange,
}: {
  settings: Settings;
  onChange: (settings: Settings) => void;
}) {
  const searchHintId = useId();
  const update = (key: keyof Settings, value: string) =>
    onChange({ ...settings, [key]: value });
  return (
    <>
      <div className="settings-section-heading">
        <h3>A layout that fits your setup</h3>
        <p>
          Give a large screen room to breathe, or keep everything within reach.
        </p>
      </div>
      {/* The choices that change the dashboard most are visible at once. */}
      <Segmented
        label="Application style"
        value={settings.card_style}
        options={styleOptions}
        onChange={(value) => update("card_style", value)}
        hint={styleHints[settings.card_style]}
      />
      <Segmented
        label="Groups per row"
        value={settings.group_columns}
        options={groupOptions}
        onChange={(value) => update("group_columns", value)}
        hint="Automatic lets small categories sit side by side."
      />
      <div className="form-grid">
        <label>
          Dashboard width
          <select
            value={settings.content_width}
            onChange={(e) => update("content_width", e.target.value)}
          >
            <option value="focused">Focused · 1100 px</option>
            <option value="standard">Standard · 1408 px</option>
            <option value="wide">Wide · 1760 px</option>
            <option value="full">Full screen</option>
          </select>
        </label>
        <label>
          Applications per row
          <select
            value={settings.columns}
            onChange={(e) => update("columns", e.target.value)}
          >
            <option value="auto">Automatic</option>
            {[2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={String(n)}>
                {n} applications
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="settings-section-heading settings-subsection">
        <h3>Search and status</h3>
        <p>What the dashboard does besides showing your applications.</p>
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={settings.status_checks}
          onChange={(e) =>
            onChange({ ...settings, status_checks: e.target.checked })
          }
        />
        Show whether services are online
      </label>
      <p className="field-hint">
        HomeGrid's server then sends a request to each application's address
        about once a minute while the dashboard is open, and reports only online
        or offline. Addresses on the HomeGrid host itself, such as localhost,
        are not checked.
      </p>
      <label>
        Web search in quick search
        <select
          value={settings.web_search}
          onChange={(e) => update("web_search", e.target.value)}
        >
          <option value="">Off</option>
          {Object.entries(searchEngines).map(([id, engine]) => (
            <option key={id} value={id}>
              {engine.name}
            </option>
          ))}
          <option value="custom">Custom address</option>
        </select>
      </label>
      {settings.web_search === "custom" && (
        <label>
          Search address
          <input
            type="url"
            value={settings.web_search_url}
            maxLength={2048}
            placeholder="https://searx.home.arpa/search?q=%s"
            aria-describedby={searchHintId}
            onChange={(e) => update("web_search_url", e.target.value)}
          />
        </label>
      )}
      <p className="field-hint" id={searchHintId}>
        {settings.web_search === "custom"
          ? "Use %s where the search terms go, for example with a self-hosted SearXNG."
          : "Ctrl+K or Cmd+K then also offers to search the web in a new tab."}
      </p>
      <button
        type="button"
        className="text-button layout-reset"
        onClick={() =>
          onChange({
            ...settings,
            content_width: defaults.content_width,
            columns: defaults.columns,
            group_columns: defaults.group_columns,
            card_style: defaults.card_style,
          })
        }
      >
        Use default layout
      </button>
    </>
  );
}
