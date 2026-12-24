"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { changeSession, forgotPassword } from "@/lib/api";
import { loginPasswordLimits, newPasswordHint, newPasswordLimits } from "@/lib/password-policy";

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
  forgotPassword: {
    heading: "Forgot Password?",
    detail: "Enter your workspace email to request a one-time password. It expires in 15 minutes.",
    action: "Email Temporary Password",
  },
  changePassword: {
    heading: "Change Your Password",
    detail: "Choose a new password within 15 minutes to finish signing in. This signs you out on other devices.",
    action: "Save Password And Continue",
  },
  join: {
    heading: "Join Castle",
    detail: "Enter the email address on your invitation and choose a password for your account.",
    action: "Accept Invitation",
  },
};

type AuthScreenProps = { type: "setup" | "login" | "changePassword" } | { type: "join"; token: string; currentUser?: string };

export function AuthScreen(props: AuthScreenProps) {
  const [requesting, setRequesting] = useState(false);
  const [requested, setRequested] = useState(false);
  const type = requesting ? "forgotPassword" : props.type;
  const form = forms[type];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [visible, setVisible] = useState(false);
  const [email, setEmail] = useState("");

  function showRecovery(open: boolean) {
    setRequesting(open);
    setRequested(false);
    setError("");
    setVisible(false);
  }

  async function signOut() {
    setBusy(true);
    try {
      await changeSession({ type: "logout" });
    } catch {
      setError("Castle could not sign you out. Check your connection and try again.");
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    const address = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    try {
      if (type === "forgotPassword") {
        await forgotPassword(address);
        setEmail(address);
        showRecovery(false);
        setRequested(true);
        setBusy(false);
      } else if (type === "changePassword") {
        if (password !== fields.get("confirm")) throw new Error("The passwords do not match.");
        await changeSession({ type, password });
      } else if (type === "setup") {
        await changeSession({ type, email: address, password, name: String(fields.get("name")).trim(), code: String(fields.get("code")).trim() });
      } else if (props.type === "join") {
        await changeSession({ type: "join", email: address, password, token: props.token });
      } else {
        await changeSession({ type: "login", email: address, password });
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
      {requested ? <p role="status">If this email has an active account, check your inbox and spam folder.
        Sign in with the latest temporary password within 15 minutes. If it doesn’t arrive, try again or contact your administrator.</p> : <p>{form.detail}</p>}
      {props.type === "join" && props.currentUser && <p>Accepting will switch this browser from {props.currentUser} to your new account.</p>}
      <form key={type} className="ops-settings-form" method="post" onSubmit={submit}>
        {type === "setup" && <label>Full Name<input name="name" required maxLength={180} autoComplete="name" /></label>}
        {type !== "changePassword" && <label>Email Address<input type="email" name="email" required maxLength={254}
          value={email} onChange={event => setEmail(event.target.value)} readOnly={busy} autoComplete="username" autoCapitalize="none" /></label>}
        {type !== "forgotPassword" && <div className="auth-password">
          <label htmlFor="password">{type === "changePassword" ? "New Password" : "Password"}</label>
          <div>
            <input id="password" name="password" type={visible ? "text" : "password"} required autoCapitalize="none" spellCheck={false}
              {...(type === "login" ? loginPasswordLimits : newPasswordLimits)}
              autoComplete={type === "login" ? "current-password" : "new-password"}
              aria-describedby={type === "login" ? undefined : "password-hint"} />
            <button type="button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18}/> : <Eye size={18}/>}
            </button>
          </div>
          {type !== "login" && <small id="password-hint">{newPasswordHint}</small>}
        </div>}
        {type === "changePassword" && <label>Confirm New Password
          <input name="confirm" type={visible ? "text" : "password"} required {...newPasswordLimits}
            autoCapitalize="none" spellCheck={false} autoComplete="new-password" />
        </label>}
        {type === "setup" && <div>
          <label>Setup Code<input name="code" type="password" required autoComplete="one-time-code" aria-describedby="code-hint" /></label>
          <small id="code-hint">Use the <code>CASTLE_SETUP_CODE</code> value from <code>.env.local</code>.</small>
        </div>}
        {error && <p role="alert" className="ops-error">{error}</p>}
        <button type="submit" disabled={busy} className="ops-btn ops-primary">
          {busy ? "Please wait…" : form.action}<ArrowRight size={17} aria-hidden />
        </button>
        {props.type === "login" && <button type="button" className="ops-inline" disabled={busy} onClick={() => showRecovery(!requesting)}>
          {requesting ? "Back To Sign In" : "Forgot Password?"}
        </button>}
        {type === "changePassword" && <button type="button" className="ops-inline" disabled={busy} onClick={signOut}>Sign Out</button>}
        {props.type === "join" && <a className="ops-inline" href="#castle/dashboard">{props.currentUser ? "Return To Workspace" : "Sign In Instead"}</a>}
      </form>
    </section>
  </main>;
}
