import { afterEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApplicationForm } from "./ApplicationForm";
import { CategoryForm, saveApp } from "./components";
import { normalizeUrl, type Application } from "./lib";

afterEach(() => vi.unstubAllGlobals());

const categories = [
  { id: 1, name: "General", sort_order: 0, collapsed: false },
];
const app: Application = {
  id: 7,
  name: "Atlas",
  url: "https://atlas.local",
  description: "Storage",
  icon: "builtin:server",
  category_id: 1,
  sort_order: 0,
  open_in_new_tab: true,
  favorite: true,
  icon_color: "auto",
};

function addForm() {
  const save = vi.fn(async () => {});
  render(
    <ApplicationForm
      categories={categories}
      onSave={save}
      onClose={() => {}}
    />,
  );
  return save;
}

it("adds a recognized service when Enter is pressed in the URL field", async () => {
  const save = addForm();
  await userEvent.type(
    screen.getByLabelText("Application URL"),
    "http://192.168.1.20:8096{Enter}",
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Jellyfin",
      url: "http://192.168.1.20:8096",
      icon: "service:jellyfin",
    }),
  );
});

it("saves an address typed without a scheme as http", async () => {
  const save = addForm();
  await userEvent.type(screen.getByLabelText("Application name"), "NAS");
  await userEvent.type(
    screen.getByLabelText("Application URL"),
    "nas.home.arpa:5000{Enter}",
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ url: "http://nas.home.arpa:5000" }),
  );
  expect(screen.getByLabelText("Application URL")).toHaveValue(
    "http://nas.home.arpa:5000",
  );
});

it("normalizes only plain addresses and leaves other schemes to validation", () => {
  expect(normalizeUrl("localhost:3000")).toBe("http://localhost:3000");
  expect(normalizeUrl(" pve.home.arpa:8006/ui ")).toBe(
    "http://pve.home.arpa:8006/ui",
  );
  expect(normalizeUrl("[::1]:8080")).toBe("http://[::1]:8080");
  expect(normalizeUrl("https://atlas.local")).toBe("https://atlas.local");
  expect(normalizeUrl("javascript:alert(1)")).toBe("javascript:alert(1)");
  expect(normalizeUrl("mailto:a@b")).toBe("mailto:a@b");
  expect(normalizeUrl("user:pw@host")).toBe("user:pw@host");
  expect(normalizeUrl("ftp://files.local")).toBe("ftp://files.local");
});

it("shows validation next to the footer and focuses the field it concerns", async () => {
  const save = addForm();
  await userEvent.type(screen.getByLabelText("Application name"), "Mail");
  await userEvent.type(
    screen.getByLabelText("Application URL"),
    "mailto:a@b{Enter}",
  );
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Use an HTTP or HTTPS URL.");
  // Outside the scrolling field list, directly above the buttons.
  expect(alert.closest(".application-form-fields")).toBeNull();
  const url = screen.getByLabelText("Application URL");
  expect(url).toHaveFocus();
  expect(url).toHaveAttribute("aria-invalid", "true");
  expect(url).toHaveAttribute("aria-describedby", alert.id);
  expect(save).not.toHaveBeenCalled();
});

it("rejects addresses with credentials before the server does", async () => {
  const save = addForm();
  await userEvent.type(screen.getByLabelText("Application name"), "Router");
  await userEvent.type(
    screen.getByLabelText("Application URL"),
    "https://admin:secret@router.lan{Enter}",
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Remove the user name and password",
  );
  expect(save).not.toHaveBeenCalled();
});

it("counts the description in bytes like the server", async () => {
  const save = addForm();
  await userEvent.type(screen.getByLabelText("Application name"), "Wiki");
  await userEvent.type(
    screen.getByLabelText("Application URL"),
    "https://wiki.local",
  );
  const description = screen.getByLabelText(/Description/);
  // 200 CJK characters are 600 UTF-8 bytes.
  await userEvent.click(description);
  await userEvent.paste("知".repeat(200));
  await userEvent.click(
    screen.getByRole("button", { name: "Add application" }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("at most 500 bytes");
  expect(description).toHaveFocus();
  expect(save).not.toHaveBeenCalled();
});

it("Enter in the icon search moves into the results instead of saving", async () => {
  const save = vi.fn(async () => {});
  render(
    <ApplicationForm
      app={app}
      categories={categories}
      onSave={save}
      onClose={() => {}}
    />,
  );
  await userEvent.type(screen.getByLabelText("Search icons"), "cloud{Enter}");
  expect(save).not.toHaveBeenCalled();
  expect(document.activeElement?.closest(".icon-picker")).not.toBeNull();
});

it("Enter in the template search picks the first match instead of saving", async () => {
  const save = addForm();
  await userEvent.click(
    screen.getByRole("button", { name: "Choose a service" }),
  );
  await userEvent.type(
    screen.getByLabelText("Search service templates"),
    "jellyfin{Enter}",
  );
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Application name")).toHaveValue("Jellyfin");
  expect(screen.getByLabelText("Application URL")).toHaveFocus();
});

it("sends only changed fields when editing", async () => {
  const fetch = vi.fn(async () => Response.json(app));
  vi.stubGlobal("fetch", fetch);
  await saveApp(
    {
      name: "Atlas",
      url: "https://atlas.local:8443",
      description: "Storage",
      icon: "builtin:server",
      category_id: 1,
      open_in_new_tab: true,
      favorite: true,
      icon_color: "auto",
    },
    app,
  );
  expect(fetch).toHaveBeenCalledWith(
    "/api/apps/7",
    expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ url: "https://atlas.local:8443" }),
    }),
  );
});

it("limits category names to the server's 80 bytes", async () => {
  const save = vi.fn(async () => {});
  render(<CategoryForm onSave={save} onClose={() => {}} />);
  const name = screen.getByLabelText("Category name");
  expect(name).toHaveAttribute("maxLength", "80");
  await userEvent.click(name);
  // 30 characters, 90 bytes.
  await userEvent.paste("媒".repeat(30));
  await userEvent.click(
    screen.getByRole("button", { name: "Create category" }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("at most 80 bytes");
  expect(save).not.toHaveBeenCalled();
});
