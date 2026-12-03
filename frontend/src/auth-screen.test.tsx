import { afterEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthScreen } from "./AuthScreen";

afterEach(() => vi.unstubAllGlobals());

function mount(setup: boolean) {
  const fetch = vi.fn(async () =>
    Response.json({
      authenticated: true,
      setup_required: false,
      username: "owner",
      csrf_token: "token",
    }),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthScreen setup={setup} />
    </QueryClientProvider>,
  );
  return fetch;
}

it("asks for the setup password twice and stops on a mismatch", async () => {
  const fetch = mount(true);
  await userEvent.type(screen.getByLabelText("Username"), "owner");
  await userEvent.type(
    screen.getByLabelText("Password", { exact: true }),
    "correct-horse-battery",
  );
  const confirmation = screen.getByLabelText("Confirm password");
  await userEvent.type(confirmation, "correct-horse-batterz");
  await userEvent.click(
    screen.getByRole("button", { name: "Create your HomeGrid" }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("do not match");
  expect(confirmation).toHaveFocus();
  expect(confirmation).toHaveAttribute("aria-invalid", "true");
  expect(fetch).not.toHaveBeenCalled();
  await userEvent.clear(confirmation);
  await userEvent.type(confirmation, "correct-horse-battery");
  await userEvent.click(
    screen.getByRole("button", { name: "Create your HomeGrid" }),
  );
  expect(fetch).toHaveBeenCalledWith(
    "/api/auth/setup",
    expect.objectContaining({
      body: JSON.stringify({
        username: "owner",
        password: "correct-horse-battery",
      }),
    }),
  );
});

it("can reveal the passwords while typing them", async () => {
  mount(true);
  const password = screen.getByLabelText("Password", { exact: true });
  expect(password).toHaveAttribute("type", "password");
  await userEvent.click(screen.getByLabelText("Show passwords"));
  expect(password).toHaveAttribute("type", "text");
  expect(screen.getByLabelText("Confirm password")).toHaveAttribute(
    "type",
    "text",
  );
});

it("signs in with a single password field", () => {
  mount(false);
  expect(screen.queryByLabelText("Confirm password")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Show password")).not.toBeChecked();
});
