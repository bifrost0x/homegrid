import { afterEach, expect, it, vi } from "vitest";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Modal, UpdateBoundary } from "./components";
import { SettingsPanel } from "./Settings";
import { ApplicationForm } from "./ApplicationForm";
import { Feedback, noticeDuration, undoDuration } from "./dashboard/Feedback";
import { defaults } from "./lib";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Opener({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && children(() => setOpen(false))}
    </>
  );
}

it("returns focus to the control that opened a dialog", async () => {
  render(
    <Opener>
      {(close) => (
        <Modal title="Example" onClose={close}>
          <input aria-label="Inside" autoFocus />
        </Modal>
      )}
    </Opener>,
  );
  const opener = screen.getByRole("button", { name: "Open" });
  await userEvent.click(opener);
  expect(screen.getByLabelText("Inside")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(opener).toHaveFocus());
});

it("asks before Escape or the close button discard a filled application form", async () => {
  const close = vi.fn();
  render(
    <Modal title="Add application" onClose={close}>
      <ApplicationForm
        categories={[
          { id: 1, name: "General", sort_order: 0, collapsed: false },
        ]}
        onSave={async () => {}}
        onClose={close}
      />
    </Modal>,
  );
  await userEvent.type(screen.getByLabelText("Application name"), "Atlas");
  await userEvent.keyboard("{Escape}");
  expect(close).not.toHaveBeenCalled();
  const keep = screen.getByRole("button", { name: "Keep editing" });
  expect(keep).toHaveFocus();
  await userEvent.click(keep);
  expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
  expect(screen.getByLabelText("Application name")).toHaveValue("Atlas");
  await userEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  await userEvent.click(
    screen.getByRole("button", { name: "Discard changes" }),
  );
  expect(close).toHaveBeenCalledOnce();
});

it("closes an untouched form at once and keeps explicit Cancel one click", async () => {
  const close = vi.fn();
  render(
    <Modal title="Add application" onClose={close}>
      <ApplicationForm
        categories={[]}
        onSave={async () => {}}
        onClose={close}
      />
    </Modal>,
  );
  await userEvent.keyboard("{Escape}");
  expect(close).toHaveBeenCalledTimes(1);
  await userEvent.type(screen.getByLabelText("Application name"), "Atlas");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledTimes(2);
});

it("Escape in the template search clears it, then closes the list, never the dialog", async () => {
  const close = vi.fn();
  render(
    <Modal title="Add application" onClose={close}>
      <ApplicationForm
        categories={[]}
        onSave={async () => {}}
        onClose={close}
      />
    </Modal>,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Choose a service" }),
  );
  const search = screen.getByLabelText("Search service templates");
  await userEvent.type(search, "jelly");
  await userEvent.keyboard("{Escape}");
  expect(search).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByLabelText("Search service templates")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Choose a service" }),
  ).toHaveFocus();
  expect(close).not.toHaveBeenCalled();
});

it("asks before discarding unsaved settings, but Discard and close stays direct", async () => {
  const close = vi.fn();
  render(
    <Modal title="Settings" onClose={close}>
      <SettingsPanel
        settings={defaults}
        onSave={async () => {}}
        onClose={close}
      />
    </Modal>,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Apply Dune preset" }),
  );
  await userEvent.keyboard("{Escape}");
  expect(close).not.toHaveBeenCalled();
  expect(
    screen.getByRole("group", { name: "Discard your unsaved changes?" }),
  ).toBeInTheDocument();
  // A second Escape backs out of the question.
  await userEvent.keyboard("{Escape}");
  expect(
    screen.queryByRole("group", { name: "Discard your unsaved changes?" }),
  ).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "Discard and close" }),
  );
  expect(close).toHaveBeenCalledOnce();
});

it("keeps appearance and layout closed until the saved settings load", async () => {
  const save = vi.fn(async () => {});
  const retry = vi.fn();
  const { rerender } = render(
    <SettingsPanel
      settings={defaults}
      settingsLoaded={false}
      settingsError={new Error("offline")}
      onRetrySettings={retry}
      onSave={save}
      onClose={() => {}}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
  expect(
    screen.queryByRole("button", { name: "Save appearance" }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
  const saved = { ...defaults, title: "My homelab", design: "dune" };
  rerender(
    <SettingsPanel
      settings={saved}
      onRetrySettings={retry}
      onSave={save}
      onClose={() => {}}
    />,
  );
  expect(screen.getByLabelText("Dashboard title")).toHaveValue("My homelab");
  await userEvent.click(
    screen.getByRole("button", { name: "Use blue accent" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save appearance" }),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ title: "My homelab", accent: "blue" }),
  );
});

it("shows a reload prompt when a dialog's code chunk is gone after an update", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Missing = lazy(() =>
    Promise.reject(
      new TypeError(
        "Failed to fetch dynamically imported module: /assets/Form-OLD.js",
      ),
    ),
  );
  render(
    <UpdateBoundary>
      <Suspense fallback="Loading">
        <Missing />
      </Suspense>
    </UpdateBoundary>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "HomeGrid was updated. Reload the page to continue.",
  );
  expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
});

it("keeps one status region mounted and dismisses confirmations on a timer", async () => {
  vi.useFakeTimers();
  const dismiss = vi.fn();
  const props = {
    canUndo: false,
    busy: false,
    paused: false,
    onUndo: () => {},
    onDismiss: dismiss,
  };
  const { rerender } = render(<Feedback id={0} message="" {...props} />);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  rerender(<Feedback id={1} message="Added to favorites." {...props} />);
  expect(screen.getByRole("status")).toHaveTextContent("Added to favorites.");
  act(() => vi.advanceTimersByTime(noticeDuration - 100));
  expect(dismiss).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(200));
  expect(dismiss).toHaveBeenCalledOnce();
  // Undo offers stay longer and wait while a dialog covers them.
  rerender(
    <Feedback id={2} message="Application moved" {...props} canUndo paused />,
  );
  act(() => vi.advanceTimersByTime(undoDuration * 2));
  expect(dismiss).toHaveBeenCalledOnce();
  rerender(<Feedback id={2} message="Application moved" {...props} canUndo />);
  act(() => vi.advanceTimersByTime(undoDuration - 100));
  expect(dismiss).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(200));
  expect(dismiss).toHaveBeenCalledTimes(2);
});

it("pauses the dismissal while the pointer or focus is on the toast", async () => {
  vi.useFakeTimers();
  const dismiss = vi.fn();
  render(
    <Feedback
      id={1}
      message="Application moved"
      canUndo
      busy={false}
      paused={false}
      onUndo={() => {}}
      onDismiss={dismiss}
    />,
  );
  act(() => screen.getByRole("button", { name: "Undo" }).focus());
  act(() => vi.advanceTimersByTime(undoDuration * 2));
  expect(dismiss).not.toHaveBeenCalled();
});

it("moves focus to a fallback when the opener was deleted", async () => {
  function Deleting() {
    const [gone, setGone] = useState(false);
    const [open, setOpen] = useState(false);
    return (
      <>
        <button id="category-toggle-1">General</button>
        {!gone && <button onClick={() => setOpen(true)}>Delete Atlas</button>}
        {open && (
          <Modal
            title="Delete application?"
            restoreFocusTo="category-toggle-1"
            onClose={() => {
              setGone(true);
              setOpen(false);
            }}
          >
            <button>Confirm</button>
          </Modal>
        )}
      </>
    );
  }
  render(<Deleting />);
  await userEvent.click(screen.getByRole("button", { name: "Delete Atlas" }));
  await userEvent.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "General" })).toHaveFocus(),
  );
});

it("announces settings notices from a live region that exists beforehand", async () => {
  render(
    <SettingsPanel
      settings={defaults}
      onSave={async () => {}}
      onClose={() => {}}
    />,
  );
  const region = document.querySelector(".settings-status");
  expect(region).toHaveAttribute("aria-live", "polite");
  expect(region).toBeEmptyDOMElement();
  await userEvent.click(
    screen.getByRole("button", { name: "Apply Dune preset" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Cancel changes" }));
  expect(region).toHaveTextContent("Unsaved changes discarded.");
});

it("resets to the automatic group layout and previews it", async () => {
  const save = vi.fn(async () => {});
  render(
    <SettingsPanel
      settings={{ ...defaults, group_columns: "3" }}
      onSave={save}
      onClose={() => {}}
      initialTab="Layout"
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Use default layout" }),
  );
  expect(
    within(
      screen.getByRole("radiogroup", { name: "Groups per row" }),
    ).getByRole("radio", { name: "Automatic" }),
  ).toBeChecked();
  expect(
    screen.getByRole("img", { name: /Groups arranged automatically/ }),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Save layout" }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ group_columns: "auto" }),
  );
});
