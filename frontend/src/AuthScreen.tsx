import { useId, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api, setSession, type Session } from "./lib";
import { ErrorMessage } from "./components";
import { Brand } from "./Brand";

export function AuthScreen({
  setup,
  sessionEnded = false,
}: {
  setup: boolean;
  /** The previous session ended (expired or signed out elsewhere). */
  sessionEnded?: boolean;
}) {
  const client = useQueryClient();
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState(""),
    [reveal, setReveal] = useState(false),
    [mismatch, setMismatch] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const confirmationInput = useRef<HTMLInputElement>(null);
  const errorId = useId();
  async function submit(e: FormEvent) {
    e.preventDefault();
    // A typo in the only administrator password can only be fixed on the
    // host, so setup asks for it twice.
    if (setup && password !== confirmation) {
      setMismatch(true);
      setError("The passwords do not match. Enter the same password twice.");
      confirmationInput.current?.focus();
      return;
    }
    setMismatch(false);
    setBusy(true);
    setError(undefined);
    try {
      const s = await api<Session>(
        "/auth/" + (setup ? "setup" : "login"),
        "POST",
        { username, password },
      );
      setSession(s);
      client.setQueryData(["session"], s);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const type = reveal ? "text" : "password";
  return (
    <div className="auth-page">
      <Brand />
      <main className="auth-content">
        <h1>{setup ? "A home for your homelab." : "Welcome home."}</h1>
        <p>
          {setup
            ? "Create the administrator account for this HomeGrid."
            : sessionEnded
              ? "Your session ended. Sign in again to continue."
              : "Sign in to open your dashboard."}
        </p>
        <form onSubmit={submit} className="form">
          <label>
            Username
            <input
              autoFocus
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              minLength={1}
              maxLength={64}
            />
          </label>
          <label>
            Password
            <input
              type={type}
              autoComplete={setup ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={setup ? 12 : 1}
            />
          </label>
          {setup && (
            <label>
              Confirm password
              <input
                ref={confirmationInput}
                type={type}
                autoComplete="new-password"
                value={confirmation}
                onChange={(e) => {
                  setConfirmation(e.target.value);
                  setMismatch(false);
                }}
                required
                minLength={12}
                aria-invalid={mismatch || undefined}
                aria-describedby={mismatch ? errorId : undefined}
              />
            </label>
          )}
          <label className="check-row">
            <input
              type="checkbox"
              checked={reveal}
              onChange={(e) => setReveal(e.target.checked)}
            />
            {setup ? "Show passwords" : "Show password"}
          </label>
          {setup && (
            <p className="field-hint">
              Use at least 12 characters. This account manages your HomeGrid.
            </p>
          )}
          <ErrorMessage error={error} id={errorId} />
          <button className="button primary" disabled={busy}>
            {busy ? "Please wait…" : setup ? "Create your HomeGrid" : "Sign in"}
            <ArrowRight size={17} aria-hidden="true" />
          </button>
        </form>
      </main>
    </div>
  );
}
