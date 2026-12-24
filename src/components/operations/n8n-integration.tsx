import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Download, GitFork, KeyRound, RefreshCw } from "lucide-react";
import { useCastle } from "@/components/castle-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CastleError } from "@/lib/domain";
import { n8nSettings, type N8nCommand, type N8nSettings } from "@/lib/n8n";
import s from "./n8n-integration.module.css";

function CopyField({ label, value }: { label: string; value: string }) {
  const { notify } = useCastle();
  const input = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      notify(label + " copied.");
    } catch {
      input.current?.select();
      notify("Copy the selected text manually.");
    }
  }
  return <div className={s.copy}>
    <input ref={input} aria-label={label} value={value} readOnly autoComplete="off" spellCheck={false}
      onFocus={event => event.currentTarget.select()}/>
    <button type="button" className="ops-btn" onClick={copy} aria-label={"Copy " + label.toLowerCase()}>
      <Copy size={15} aria-hidden/>Copy
    </button>
  </div>;
}

export function N8nIntegration() {
  const [settings, setSettings] = useState<N8nSettings>();
  const [specialist, setSpecialist] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"rotate" | "disconnect">();
  const pending = useRef<AbortController | null>(null);
  const { notify } = useCastle();

  // Keep the one-time credential out of the workspace and query cache.
  const request = useCallback((command?: N8nCommand) => {
    const controller = new AbortController();
    pending.current = controller;
    return n8nSettings(command, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const issued = command?.type === "connect" || command?.type === "rotate";
      setSettings({ ...result, key: issued ? result.key : undefined });
      setSpecialist(result.assigneeId);
      return true;
    }).catch(reason => {
      if (!controller.signal.aborted) {
        setError(reason instanceof CastleError ? reason.message : "Could not load the n8n settings. Please try again.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
  }, []);

  useEffect(() => {
    void request();
    return () => pending.current?.abort();
  }, [request]);

  function submit(command?: N8nCommand) {
    if (busy) return;
    setBusy(true);
    setError("");
    setConfirm(undefined);
    void request(command).then(saved => {
      if (saved && command?.type === "assign") notify("Onboarding specialist updated.");
      if (saved && command?.type === "disconnect") notify("n8n disconnected.");
    });
  }

  const valid = settings?.people.some(p => p.id === specialist);
  const stale = settings?.configured && !settings.people.some(p => p.id === settings.assigneeId);
  const changed = settings?.assigneeId !== specialist;
  const status = !settings ? busy ? "Loading…" : "Unavailable" : !settings.configured ? "Not Connected"
    : stale ? "Needs specialist" : settings.lastReceivedAt ? "Connected" : "Awaiting first listing";

  return <section className={s.integration} aria-label="n8n" aria-busy={busy}>
    <div className={s.header}>
      <span className="ops-icon-tile"><GitFork size={20} aria-hidden/></span>
      <div><h3>n8n</h3><small>New Airtable listings enter the Onboarding Team pipeline at Intake.</small></div>
      <span className={"ops-badge " + s.status} data-connected={status === "Connected"} role="status">{status}</span>
    </div>
    {settings && <div className={s.fields}>
      <label className={s.field}>Onboarding specialist
        <select required value={valid ? specialist : ""} disabled={busy || !!settings.key}
          onChange={event => setSpecialist(event.target.value)}>
          <option value="" disabled>Choose a specialist</option>
          {settings.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {!settings.people.length ? <small>Give a team member Onboarding Team access to continue.</small>
          : stale ? <small className="ops-error">Select a new specialist and save to resume imports.</small>
          : <small>Applies to new listings only.</small>}
      </label>
      <div className={s.field}>Castle webhook URL
        <CopyField label="Webhook URL" value={window.location.origin + "/api/webhooks/airtable"}/>
        <small>Use this URL in the n8n HTTP Request node.</small>
      </div>
    </div>}
    {settings?.key && <div className={s.key}>
      <strong role="status">Copy your webhook key now</strong>
      <p>In the n8n HTTP Request node, choose Header Auth. Set the header name to <code>X-Castle-Webhook-Key</code> and paste the key as its value. Castle shows the key only once.</p>
      <CopyField label="Webhook key" value={settings.key}/>
      <button className="ops-inline" type="button" onClick={() => setSettings({ ...settings, key: undefined })}>Dismiss key</button>
    </div>}
    {error && <p role="alert" className="ops-error">{error}</p>}
    <div className={s.actions}>
      {settings && <>
        {!settings.key && (!settings.configured || changed) &&
          <button type="button" className="ops-btn ops-primary" disabled={busy || !valid}
            onClick={() => submit({ type: settings.configured ? "assign" : "connect", assigneeId: specialist })}>
            {settings.configured ? "Save specialist" : <><KeyRound size={15} aria-hidden/>Create webhook key</>}
          </button>}
        <a className="ops-btn" href="/integrations/airtable-intake.n8n.json" download>
          <Download size={15} aria-hidden/>Download workflow
        </a>
        {settings.configured && !settings.key && <>
          <button type="button" className="ops-btn" disabled={busy || !valid || changed}
            onClick={() => setConfirm("rotate")}>Rotate key</button>
          <button type="button" className={s.danger} disabled={busy} onClick={() => setConfirm("disconnect")}>Disconnect</button>
        </>}
      </>}
      {!settings?.key && <button type="button" className="ops-inline" disabled={busy} onClick={() => submit()}>
        <RefreshCw size={14} aria-hidden/>{error ? "Retry" : "Refresh status"}
      </button>}
    </div>
    {settings?.lastReceivedAt && <small>Last listing received <time dateTime={settings.lastReceivedAt}>
      {new Date(settings.lastReceivedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
    </time></small>}
    {confirm && <Dialog open onOpenChange={open => { if (!open) setConfirm(undefined); }}>
      <DialogContent className={"ops-page " + s.confirm}>
        <DialogTitle>{confirm === "rotate" ? "Rotate webhook key?" : "Disconnect n8n?"}</DialogTitle>
        <DialogDescription>{confirm === "rotate"
          ? "The current key will stop working immediately. Update the credential in n8n to resume imports."
          : "Castle will revoke the key and stop accepting new listings from n8n. Existing listings will stay in Castle."}</DialogDescription>
        <div className={s.actions}>
          <button className="ops-btn" type="button" onClick={() => setConfirm(undefined)}>Cancel</button>
          <button className="ops-btn ops-primary" type="button" onClick={() => submit(confirm === "rotate"
            ? { type: "rotate", assigneeId: specialist } : { type: "disconnect" })}>
            {confirm === "rotate" ? "Rotate key" : "Disconnect"}
          </button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>;
}
