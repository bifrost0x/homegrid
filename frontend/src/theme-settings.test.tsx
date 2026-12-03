import { it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsPanel } from "./Settings";
import { defaults } from "./lib";

it("previews a complete design without saving and preserves the title", async () => {
  const save = vi.fn(async () => {});
  render(
    <SettingsPanel
      settings={{ ...defaults, title: "My home" }}
      onSave={save}
      onClose={() => {}}
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Apply Aurora preset" }),
  );
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Dashboard title")).toHaveValue("My home");
  expect(
    screen.getByRole("region", { name: "Appearance preview" }),
  ).toHaveAttribute("data-design", "aurora");
  await userEvent.click(
    screen.getByRole("button", { name: "Save appearance" }),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      design: "aurora",
      wallpaper: "aurora",
      background: "",
      custom_accent: "",
    }),
  );
});

it("saves layout choices while retaining unsaved appearance edits", async () => {
  const save = vi.fn(async () => {});
  render(
    <SettingsPanel settings={defaults} onSave={save} onClose={() => {}} />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Apply Dune preset" }),
  );
  await userEvent.click(screen.getByRole("tab", { name: "Layout" }));
  await userEvent.selectOptions(
    screen.getByLabelText("Dashboard width"),
    "full",
  );
  const groups = screen.getByRole("radiogroup", { name: "Groups per row" });
  expect(
    within(groups)
      .getAllByRole("radio")
      .map((radio) => (radio as HTMLInputElement).value),
  ).toEqual(["auto", "1", "2", "3"]);
  expect(within(groups).getAllByRole("radio")[0]).toHaveAccessibleName(
    "Automatic",
  );
  await userEvent.click(within(groups).getByRole("radio", { name: "Three" }));
  await userEvent.selectOptions(
    screen.getByLabelText("Applications per row"),
    "6",
  );
  await userEvent.click(
    within(
      screen.getByRole("radiogroup", { name: "Application style" }),
    ).getByRole("radio", { name: "Tiles" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Save layout" }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      design: "dune",
      content_width: "full",
      group_columns: "3",
      columns: "6",
      card_style: "tiles",
    }),
  );
});

it("can remove a background independently and restore the preset", async () => {
  const save = vi.fn(async () => {});
  render(
    <SettingsPanel settings={defaults} onSave={save} onClose={() => {}} />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Apply Forest preset" }),
  );
  await userEvent.click(screen.getByRole("radio", { name: "None" }));
  expect(
    within(
      screen.getByRole("region", { name: "Appearance preview" }),
    ).queryByTestId("preview-wallpaper"),
  ).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "Apply Forest preset" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save appearance" }),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ wallpaper: "forest" }),
  );
});
