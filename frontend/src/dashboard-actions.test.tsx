import { afterEach, expect, it, vi } from "vitest";
import {
  render,
  screen,
  waitFor,
  within,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { defaults, type Application, type Settings } from "./lib";

afterEach(() => vi.unstubAllGlobals());

const base: Application = {
  id: 1,
  name: "Atlas",
  url: "https://atlas.local",
  description: "Storage",
  icon: "builtin:server",
  category_id: 1,
  sort_order: 0,
  open_in_new_tab: true,
  favorite: false,
  icon_color: "auto",
};
const future = new Date(Date.now() + 600_000).toISOString();

interface Request {
  method: string;
  path: string;
  body?: unknown;
}

function setup({
  apps = [{ ...base }],
  undo = [] as { token: string; label: string; expires_at: string }[],
  settings = defaults as Settings,
  status,
}: {
  apps?: Application[];
  undo?: { token: string; label: string; expires_at: string }[];
  settings?: Settings;
  status?: () => Promise<Response>;
} = {}) {
  let stored = apps.map((app) => ({ ...app }));
  let categories = [
    { id: 1, name: "General", sort_order: 0, collapsed: false },
    { id: 2, name: "Media", sort_order: 1, collapsed: false },
  ];
  let undoRecords = [...undo];
  let authenticated = true;
  const requests: Request[] = [];
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = String(url).replace("/api", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, path, body });
    if (path === "/auth/session")
      return Response.json({
        authenticated,
        setup_required: false,
        username: authenticated ? "owner" : "",
        csrf_token: "token",
      });
    if (!authenticated)
      return Response.json(
        { error: { code: "unauthorized", message: "Sign in to continue" } },
        { status: 401 },
      );
    if (path === "/auth/logout") {
      authenticated = false;
      return new Response(null, { status: 204 });
    }
    if (method === "PATCH" && path.startsWith("/apps/")) {
      const id = Number(path.split("/")[2]);
      stored = stored.map((app) => (app.id === id ? { ...app, ...body } : app));
      return Response.json(stored.find((app) => app.id === id));
    }
    if (method === "PATCH" && path.startsWith("/categories/")) {
      const id = Number(path.split("/")[2]);
      categories = categories.map((c) => (c.id === id ? { ...c, ...body } : c));
      return Response.json(categories.find((c) => c.id === id));
    }
    if (method === "PUT" && path === "/apps/reorder") {
      stored = body.ids.map((id: number, index: number) => ({
        ...stored.find((app) => app.id === id)!,
        sort_order: index,
      }));
      undoRecords = [
        {
          token: "own-token",
          label: "Applications reordered",
          expires_at: future,
        },
        ...undoRecords,
      ];
      return Response.json(
        { ok: true },
        { headers: { "X-HomeGrid-Undo": "own-token" } },
      );
    }
    if (method === "POST" && path === "/undo") {
      undoRecords = undoRecords.filter((record) => record.token !== body.token);
      return new Response(null, { status: 204 });
    }
    if (path === "/status" && status) return status();
    const data =
      path === "/apps"
        ? stored
        : path === "/categories"
          ? categories
          : path === "/settings"
            ? settings
            : path === "/undo"
              ? undoRecords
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
  return {
    requests,
    writes: () => requests.filter((r) => r.method !== "GET"),
    endSession: () => {
      authenticated = false;
    },
  };
}

it("sends only the changed field for favorites and collapsing", async () => {
  const { writes } = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: "Add Atlas to favorites" }),
  );
  await screen.findByRole("button", { name: "Remove Atlas from favorites" });
  await userEvent.click(screen.getByRole("button", { name: /^General/ }));
  await waitFor(() => expect(writes()).toHaveLength(2));
  expect(writes()).toEqual([
    { method: "PATCH", path: "/apps/1", body: { favorite: true } },
    { method: "PATCH", path: "/categories/1", body: { collapsed: true } },
  ]);
});

it("sends only edited fields when saving the application form", async () => {
  const { writes } = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: "More actions for Atlas" }),
  );
  await userEvent.click(screen.getByRole("menuitem", { name: "Edit Atlas" }));
  const dialog = await screen.findByRole("dialog");
  const description = await within(dialog).findByLabelText(/Description/);
  await userEvent.clear(description);
  await userEvent.type(description, "Backups");
  await userEvent.click(
    within(dialog).getByRole("button", { name: "Save changes" }),
  );
  await waitFor(() =>
    expect(writes()).toEqual([
      { method: "PATCH", path: "/apps/1", body: { description: "Backups" } },
    ]),
  );
});

it("renames a category with its name only", async () => {
  const { writes } = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: "Organize" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Edit category General" }),
  );
  const name = screen.getByLabelText("Category name");
  await userEvent.clear(name);
  await userEvent.type(name, "Home");
  await userEvent.click(screen.getByRole("button", { name: "Save category" }));
  await waitFor(() =>
    expect(writes()).toEqual([
      { method: "PATCH", path: "/categories/1", body: { name: "Home" } },
    ]),
  );
});

it("never offers another session's undo in the toast, only in the account menu", async () => {
  setup({
    undo: [
      {
        token: "other",
        label: "Appearance and layout saved",
        expires_at: future,
      },
    ],
  });
  await screen.findByRole("button", { name: "Add Atlas to favorites" });
  expect(
    screen.queryByRole("button", { name: "Undo" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Add Atlas to favorites" }),
  );
  // The newest confirmation wins over an older undo record.
  expect(await screen.findByText("Added to favorites.")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Undo" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: /^Account menu for / }),
  );
  expect(
    screen.getByRole("menuitem", {
      name: "Undo: Appearance and layout saved",
    }),
  ).toBeInTheDocument();
});

it("pairs the toast's undo with the change this tab just made", async () => {
  const { writes } = setup({
    apps: [{ ...base }, { ...base, id: 2, name: "Beacon", sort_order: 1 }],
    undo: [{ token: "other", label: "Groups reordered", expires_at: future }],
  });
  await userEvent.click(
    await screen.findByRole("button", { name: "Organize" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Move Atlas down" }),
  );
  expect(await screen.findByText("Applications reordered")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByText("Change undone.");
  expect(writes().at(-1)).toEqual({
    method: "POST",
    path: "/undo",
    body: { token: "own-token" },
  });
});

it("keeps focus on a move button while the move is saved and after it", async () => {
  setup({
    apps: [{ ...base }, { ...base, id: 2, name: "Beacon", sort_order: 1 }],
  });
  await userEvent.click(
    await screen.findByRole("button", { name: "Organize" }),
  );
  const down = screen.getByRole("button", { name: "Move Atlas down" });
  down.focus();
  await userEvent.keyboard("{Enter}");
  await screen.findByText("Applications reordered");
  const moved = screen.getByRole("button", { name: "Move Atlas down" });
  // Atlas is now last: the button stays focusable and reports it is unavailable.
  expect(moved).toHaveAttribute("aria-disabled", "true");
  await waitFor(() => expect(moved).toHaveFocus());
});

it("does not wait for a slow status sweep before confirming an action", async () => {
  setup({
    settings: { ...defaults, status_checks: true },
    status: () => new Promise<Response>(() => {}),
  });
  await userEvent.click(
    await screen.findByRole("button", { name: "Add Atlas to favorites" }),
  );
  expect(await screen.findByText("Added to favorites.")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Remove Atlas from favorites" }),
  ).not.toHaveAttribute("aria-disabled");
});

it("moves to a category chosen with arrow keys only after Enter", async () => {
  const { writes } = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: "Organize" }),
  );
  const select = screen.getByRole("combobox", {
    name: "Move Atlas to category",
  });
  select.focus();
  fireEvent.keyDown(select, { key: "ArrowDown" });
  fireEvent.change(select, { target: { value: "2" } });
  expect(writes()).toEqual([]);
  expect(select).toHaveValue("2");
  fireEvent.keyDown(select, { key: "Escape" });
  expect(select).toHaveValue("1");
  fireEvent.keyDown(select, { key: "ArrowDown" });
  fireEvent.change(select, { target: { value: "2" } });
  fireEvent.keyDown(select, { key: "Enter" });
  await waitFor(() =>
    expect(writes()).toEqual([
      {
        method: "PUT",
        path: "/apps/reorder",
        body: { ids: [1], move: { id: 1, category_id: 2 } },
      },
    ]),
  );
});

it("opens quick search with / and by typing, but never over another dialog", async () => {
  setup();
  await screen.findByRole("button", { name: "Add Atlas to favorites" });
  await userEvent.keyboard("/");
  expect(
    screen.getByRole("combobox", { name: "Search applications" }),
  ).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await userEvent.keyboard("a");
  expect(
    screen.getByRole("combobox", { name: "Search applications" }),
  ).toHaveValue("a");
  await userEvent.keyboard("tl");
  expect(
    screen.getByRole("combobox", { name: "Search applications" }),
  ).toHaveValue("atl");
  await userEvent.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Add application" }),
  );
  const form = await screen.findByRole("dialog", { name: "Add application" });
  await within(form).findByLabelText("Application name");
  await userEvent.keyboard("{Control>}k{/Control}");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(
    screen.queryByRole("combobox", { name: "Search applications" }),
  ).not.toBeInTheDocument();
});

it("names the platform's shortcut on the search button", async () => {
  vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel" });
  setup();
  expect(await screen.findByText("⌘ K")).toBeInTheDocument();
});

it("offers importing a configuration on the welcome screen", async () => {
  setup({ apps: [] });
  const welcome = await screen.findByRole("region", {
    name: "Welcome to HomeGrid",
  });
  await userEvent.click(
    within(welcome).getByRole("button", { name: "Import a configuration" }),
  );
  expect(
    await screen.findByRole("tab", { name: "Backup", selected: true }),
  ).toBeInTheDocument();
});

it("explains an ended session but not a deliberate sign-out", async () => {
  const first = setup();
  await screen.findByRole("button", { name: "Add Atlas to favorites" });
  first.endSession();
  await userEvent.click(
    screen.getByRole("button", { name: "Add Atlas to favorites" }),
  );
  expect(
    await screen.findByText("Your session ended. Sign in again to continue."),
  ).toBeInTheDocument();
});

it("shows the generic sign-in text after signing out", async () => {
  setup();
  await screen.findByRole("button", { name: "Add Atlas to favorites" });
  await userEvent.click(
    screen.getByRole("button", { name: /^Account menu for / }),
  );
  await userEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect(
    await screen.findByText("Sign in to open your dashboard."),
  ).toBeInTheDocument();
});
