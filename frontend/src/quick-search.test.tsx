import { afterEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandPalette } from "./components";
import { filterApps, type Application } from "./lib";

afterEach(() => vi.restoreAllMocks());

const category = {
  id: 1,
  name: "Infrastructure",
  sort_order: 0,
  collapsed: false,
};
const app = (patch: Partial<Application>): Application => ({
  id: 1,
  name: "Proxmox",
  url: "https://pve.home.arpa:8006",
  description: "Hypervisor",
  icon: "builtin:server",
  category_id: 1,
  sort_order: 0,
  open_in_new_tab: false,
  favorite: false,
  icon_color: "auto",
  ...patch,
});

it("finds applications by hostname and port, below name matches", () => {
  const apps = [
    app({ id: 1 }),
    app({ id: 2, name: "pve notes", url: "https://wiki.local" }),
    app({ id: 3, name: "Jellyfin", url: "http://media.lan:8096" }),
  ];
  expect(filterApps(apps, [category], "pve").map((a) => a.id)).toEqual([2, 1]);
  expect(filterApps(apps, [category], ":8096").map((a) => a.id)).toEqual([3]);
  expect(filterApps(apps, [category], "8006").map((a) => a.id)).toEqual([1]);
  // The scheme is not part of what people search for.
  expect(filterApps(apps, [category], "https")).toEqual([]);
});

it("opens the selected application in a new tab with Ctrl+Enter", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const close = vi.fn();
  render(
    <CommandPalette apps={[app({})]} categories={[category]} onClose={close} />,
  );
  await userEvent.type(screen.getByRole("combobox"), "pve");
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  expect(open).toHaveBeenCalledWith(
    "https://pve.home.arpa:8006",
    "_blank",
    "noopener,noreferrer",
  );
  expect(close).toHaveBeenCalled();
});

it("starts with the text that opened it", () => {
  render(
    <CommandPalette
      apps={[app({})]}
      categories={[category]}
      onClose={() => {}}
      initialQuery="p"
    />,
  );
  expect(screen.getByRole("combobox")).toHaveValue("p");
});

it("keeps valid combobox state and announces results", async () => {
  render(
    <CommandPalette
      apps={[app({}), app({ id: 2, name: "Plex", url: "http://plex.lan" })]}
      categories={[category]}
      onClose={() => {}}
    />,
  );
  const input = screen.getByRole("combobox");
  const status = screen.getByRole("status");
  // Options are reached with the arrow keys, not with Tab.
  for (const option of screen.getAllByRole("option"))
    expect(option).toHaveAttribute("tabindex", "-1");
  await userEvent.type(input, "p");
  expect(status).toHaveTextContent("2 applications found.");
  await userEvent.type(input, "zzz");
  expect(input).not.toHaveAttribute("aria-activedescendant");
  expect(input).toHaveAttribute("aria-expanded", "false");
  // The same live region now holds the empty state, outside the listbox.
  expect(status).toHaveTextContent("No applications found");
  expect(screen.getByRole("listbox")).toBeEmptyDOMElement();
});

it("loads service logos lazily", () => {
  render(
    <CommandPalette
      apps={[app({ icon: "service:proxmox" })]}
      categories={[category]}
      onClose={() => {}}
    />,
  );
  const logo = screen.getByRole("option").querySelector("img");
  expect(logo).toHaveAttribute("loading", "lazy");
  expect(logo).toHaveAttribute("decoding", "async");
});
