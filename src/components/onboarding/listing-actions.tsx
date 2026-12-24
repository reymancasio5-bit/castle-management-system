import { useState } from "react";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Listing, ListingBatch } from "@/lib/onboarding";
import s from "./listing-panel.module.css";

export type ListingTarget = { action: ListingBatch["action"]; listings: Listing[] };
export type ApplyListingAction = (target: ListingTarget) => Promise<void>;

const labels = { archive: "Archive", restore: "Restore", delete: "Delete" };

export function ListingActions({ archived, panel, onChoose }: {
  archived: boolean; panel?: boolean; onChoose: (action: ListingTarget["action"]) => void;
}) {
  const action = archived ? "restore" : "archive";
  const Icon = archived ? ArchiveRestore : Archive;
  return <>
    <button type="button" aria-haspopup="dialog" className={panel ? s.button : undefined} onClick={() => onChoose(action)}>
      <Icon size={16}/>{labels[action]}{panel && " Listing"}
    </button>
    <button type="button" aria-haspopup="dialog" className={panel ? s.button + " " + s.deleteListing : "bd-delete"}
      onClick={() => onChoose("delete")}>
      <Trash2 size={16}/>Delete{panel && " Listing"}
    </button>
  </>;
}

export function ListingConfirmation({ target, current, unsavedNote, onCancel, onConfirm }: {
  target: ListingTarget; current: Listing[]; unsavedNote?: boolean;
  onCancel: () => void; onConfirm: ApplyListingAction;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { action, listings } = target;
  const label = labels[action];
  const single = listings.length === 1;
  // Keep the exact records shown when the dialog opened, even during a background refresh.
  const stale = !busy && listings.some(item => !current.some(row =>
    row.id === item.id && row.version === item.version && row.updatedAt === item.updatedAt));

  async function submit() {
    if (busy || stale) return;
    setBusy(true);
    setError("");
    try { await onConfirm(target); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : "Please try again.");
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <DialogContent className={s.confirm} aria-busy={busy}>
      <DialogTitle>{label} {single ? "listing" : listings.length + " listings"}?</DialogTitle>
      <DialogDescription>
        {action === "delete"
          ? <>This permanently deletes {single ? "this listing" : "these listings"} and all associated files and activity history. <strong>This cannot be undone.</strong></>
          : action === "restore"
            ? (single ? "This listing will return to its previous stage." : "These listings will return to their previous stages.")
            : "You can restore " + (single ? "this listing" : "these listings") + " from Archived. Files and activity history will be preserved."}
        {unsavedNote && " Your unsaved note will be discarded."}
      </DialogDescription>
      <ul className={s.targets} aria-label="Selected listings">
        {listings.map(item => <li key={item.id}><strong>{item.name}</strong><span>{item.address}</span></li>)}
      </ul>
      {(stale || error) && <div role="alert" className={s.alert}>
        {stale ? "A listing changed. Cancel and review the latest details." : error}
      </div>}
      <div className={s.actions}>
        <button type="button" disabled={busy} className={s.button} onClick={onCancel}>Cancel</button>
        <button type="button" disabled={busy || stale} className={action === "delete" ? s.removeFile : s.primary}
          onClick={submit}>{busy ? "Saving…" : "Confirm " + label}</button>
      </div>
    </DialogContent>
  </Dialog>;
}
