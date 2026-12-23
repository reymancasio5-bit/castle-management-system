"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { changeSession } from "@/lib/api";

const forms = {
  setup: {
    heading: "Set Up Castle",
    detail: "Create the first administrator account to manage your workspace and invite teammates.",
    action: "Create Administrator",
  },
  login: {
    heading: "Sign In To Castle",
    detail: "Enter your workspace email and password.",
    action: "Sign In",
  },
  join: {
    heading: "Join Castle",
    detail: "Enter the email address on your invitation and choose a password for your account.",
    action: "Accept Invitation",
  },
};

type AuthScreenProps = { type: "setup" | "login" } | { type: "join"; token: string; currentUser?: string };

export function AuthScreen(props: AuthScreenProps) {
  const { type } = props;
  const form = forms[type];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email")).trim();
    const password = String(fields.get("password"));
    try {
      if (type === "setup") {
        await changeSession({ type, email, password, name: String(fields.get("name")).trim(), code: String(fields.get("code")).trim() });
      } else if (type === "join") {
        await changeSession({ type, email, password, token: props.token });
      } else {
        await changeSession({ type, email, password });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Castle could not complete your request.");
      setBusy(false);
    }
  }

  return <main className="ops-page auth-page">
    <section className="ops-card" aria-labelledby="auth-title">
      <Image className="castle-logo" src="/images/castle-logo.webp" alt="Castle 城堡短租" width={768} height={394} priority />
      <h1 id="auth-title">{form.heading}</h1>
      <p>{form.detail}</p>
      {type === "join" && props.currentUser && <p>Accepting will switch this browser from {props.currentUser} to your new account.</p>}
      <form className="ops-settings-form" method="post" onSubmit={submit}>
        {type === "setup" && <label>Full Name<input name="name" required maxLength={180} autoComplete="name" /></label>}
        <label>Email Address<input type="email" name="email" required autoComplete="username" autoCapitalize="none" /></label>
        <div className="auth-password">
          <label htmlFor="password">Password</label>
          <div>
            <input id="password" name="password" type={visible ? "text" : "password"} required
              minLength={type === "login" ? undefined : 12} maxLength={128} autoComplete={type === "login" ? "current-password" : "new-password"}
              aria-describedby={type === "login" ? undefined : "password-hint"} />
            <button type="button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18}/> : <Eye size={18}/>}
            </button>
          </div>
          {type !== "login" && <small id="password-hint">Use 12–128 characters.</small>}
        </div>
        {type === "setup" && <div>
          <label>Setup Code<input name="code" type="password" required autoComplete="one-time-code" aria-describedby="code-hint" /></label>
          <small id="code-hint">Use the <code>CASTLE_SETUP_CODE</code> value from <code>.env.local</code>.</small>
        </div>}
        {error && <p role="alert" className="ops-error">{error}</p>}
        <button type="submit" disabled={busy} className="ops-btn ops-primary">
          {busy ? "Please wait…" : form.action}<ArrowRight size={17} aria-hidden />
        </button>
        {type === "join" && <a className="ops-inline" href="#castle/dashboard">{props.currentUser ? "Return To Workspace" : "Sign In Instead"}</a>}
      </form>
    </section>
  </main>;
}
