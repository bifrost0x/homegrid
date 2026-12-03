/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { defaults, type Application, type Settings } from "./lib";
import { groupSpan } from "./dashboard/useGroupTracks";
import { applyCachedAppearance } from "./dashboard/useAppearance";

// Vitest stubs stylesheet imports, so the sources are read from disk.
const { readFileSync } = (
  globalThis as unknown as {
    process: {
      getBuiltinModule(id: "node:fs"): {
        readFileSync(path: URL, encoding: "utf8"): string;
      };
    };
  }
).process.getBuiltinModule("node:fs");
const here = import.meta.url;
const read = (name: string) => readFileSync(new URL(name, here), "utf8");
const stylesheetNames = [
  "styles.css",
  "themes.css",
  "layouts.css",
  "settings.css",
  "service-detection.css",
];

describe("type scale", () => {
  const css = stylesheetNames.map((name) => [name, read(name)] as const);

  it("reads every stylesheet the app loads", () => {
    const main = read("main.tsx");
    const imported = [...main.matchAll(/import "\.\/([a-z-]+\.css)"/g)].map(
      (match) => match[1],
    );
    expect(imported.sort()).toEqual([...stylesheetNames].sort());
    for (const [, source] of css) expect(source).toContain("{");
  });

  it("declares every font size through a scale token", () => {
    const literals = css.flatMap(([file, source]) =>
      [...source.matchAll(/font-size:\s*([^;]+);/g)]
        .map((match) => match[1].trim())
        .filter((value) => !/^var\(--text-[a-z0-9]+\)$/.test(value))
        .map((value) => file + ": " + value),
    );
    expect(literals).toEqual([]);
  });

  it("keeps the smallest token at 12px or more", () => {
    const tokens = css.flatMap(([, source]) => [
      ...source.matchAll(/--text-[a-z0-9]+:\s*([0-9.]+)px/g),
    ]);
    expect(tokens.length).toBeGreaterThan(5);
    for (const [, size] of tokens)
      expect(Number(size)).toBeGreaterThanOrEqual(12);
  });
});

describe("automatic group layout", () => {
  const wide = { tracks: 5, minSpan: 1 };
  it("spans one column per application up to the columns that fit", () => {
    expect(groupSpan(4, wide, "auto", false)).toBe(4);
    expect(groupSpan(1, wide, "auto", false)).toBe(1);
    expect(groupSpan(9, wide, "auto", false)).toBe(5);
  });
  it("treats the requested applications per row as a maximum", () => {
    expect(groupSpan(4, wide, "3", false)).toBe(3);
    expect(groupSpan(2, wide, "3", false)).toBe(2);
  });
  it("gives collapsed and empty categories the room of their heading", () => {
    expect(groupSpan(4, wide, "auto", true)).toBe(1);
    expect(groupSpan(0, wide, "auto", false)).toBe(1);
    expect(groupSpan(1, { tracks: 4, minSpan: 2 }, "auto", false)).toBe(2);
    expect(groupSpan(1, { tracks: 1, minSpan: 2 }, "auto", false)).toBe(1);
  });
  it("leaves the span to the application count before the first measure", () => {
    expect(groupSpan(3, { tracks: 0, minSpan: 1 }, "auto", false)).toBe(3);
  });
});

const app = (id: number, name: string): Application => ({
  id,
  name,
  url: `https://${name.toLowerCase().replace(/\s/g, "")}.home.arpa`,
  description: "Self-hosted",
  icon: "builtin:server",
  category_id: 1,
  sort_order: id,
  open_in_new_tab: true,
  favorite: false,
  icon_color: "auto",
});

function setup(
  settings: Partial<Settings> = {},
  delaySettings?: Promise<void>,
) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const patches: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = String(url).replace("/api", "");
    if (init?.method === "PATCH")
      patches.push({ path, body: JSON.parse(String(init.body)) });
    if (path === "/settings" && delaySettings) await delaySettings;
    const data =
      path === "/auth/session"
        ? { authenticated: true, username: "owner", csrf_token: "token" }
        : path === "/apps"
          ? [app(1, "Atlas"), app(2, "A very long service name for a card")]
          : path === "/categories"
            ? [{ id: 1, name: "General", sort_order: 0, collapsed: false }]
            : path === "/settings"
              ? { ...defaults, status_checks: true, ...settings }
              : path === "/status"
                ? { enabled: true, statuses: { "1": "up", "2": "down" } }
                : path.startsWith("/apps/")
                  ? app(1, "Atlas")
                  : [];
    return Response.json(data);
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <App />
    </QueryClientProvider>,
  );
  return { patches };
}

beforeEach(() => {
  localStorage.clear();
  const root = document.documentElement;
  for (const key of ["theme", "accent", "design"]) delete root.dataset[key];
});
afterEach(() => vi.unstubAllGlobals());

describe("dashboard chrome", () => {
  it("shows the dashboard title as the page heading in the top bar", async () => {
    setup({ title: "The test homelab" });
    const banner = await screen.findByRole("banner");
    expect(
      await within(banner).findByRole("heading", {
        level: 1,
        name: "The test homelab",
      }),
    ).toBeInTheDocument();
    expect(
      within(banner).getByRole("link", { name: "HomeGrid home" }),
    ).toHaveTextContent("");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("shows no built-in title while the saved one is loading", async () => {
    let release = () => {};
    const pending = new Promise<void>((resolve) => (release = resolve));
    setup({ title: "The test homelab" }, pending);
    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading).toHaveClass("title-pending");
    expect(heading).not.toHaveTextContent(defaults.title);
    release();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "The test homelab",
      }),
    ).toBeInTheDocument();
  });

  it("keeps the status dot out of the truncated name and labels offline cards", async () => {
    setup();
    const offline = await screen.findByRole("link", {
      name: /A very long service name for a card, Offline/,
    });
    const dot = offline.querySelector(".status-dot.down");
    expect(dot).not.toBeNull();
    expect(dot?.closest("strong")).toBeNull();
    expect(dot?.parentElement).toHaveClass("app-title");
    expect(offline.closest("article")).toHaveClass("is-down");
    expect(within(offline).getByText("Offline")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    const online = screen.getByRole("link", { name: /Atlas, Online/ });
    expect(within(online).getByText("Self-hosted")).toBeInTheDocument();
  });

  it("offers the favorite toggle in the card menu as well", async () => {
    const { patches } = setup();
    await userEvent.click(
      await screen.findByRole("button", { name: "More actions for Atlas" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Add Atlas to favorites" }),
    );
    await waitFor(() =>
      expect(patches).toContainEqual({
        path: "/apps/1",
        body: { favorite: true },
      }),
    );
  });

  it("spans categories by application count in the automatic layout", async () => {
    setup({ group_columns: "auto" });
    await screen.findByRole("link", { name: /Atlas/ });
    const section = screen.getByRole("region", { name: "General" });
    expect(section.style.gridColumn).toMatch(/^span \d+$/);
  });
});

describe("appearance before sign-in", () => {
  it("remembers colors but neither the title nor the background", async () => {
    setup({
      title: "Private lab name",
      design: "aurora",
      theme: "dark",
      accent: "violet",
      background: "/uploads/secret.webp",
    });
    await screen.findByRole("heading", { level: 1, name: "Private lab name" });
    await waitFor(() =>
      expect(localStorage.getItem("homegrid:appearance")).not.toBeNull(),
    );
    const cached = localStorage.getItem("homegrid:appearance") ?? "";
    expect(cached).not.toContain("Private lab name");
    expect(cached).not.toContain("secret");
    expect(JSON.parse(cached)).toMatchObject({
      theme: "dark",
      design: "aurora",
      accent: "violet",
    });
  });

  it("applies the remembered colors to the page", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    localStorage.setItem(
      "homegrid:appearance",
      JSON.stringify({
        theme: "system",
        accent: "blue",
        design: "nord",
        properties: {},
      }),
    );
    applyCachedAppearance();
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.design).toBe("nord");
    expect(root.dataset.accent).toBe("blue");
  });

  it("ignores a damaged cache", () => {
    localStorage.setItem("homegrid:appearance", "{not json");
    applyCachedAppearance();
    localStorage.setItem("homegrid:appearance", JSON.stringify({ theme: 1 }));
    applyCachedAppearance();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
