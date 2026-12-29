"use client";

import { useEffect, useState } from "react";
import { Link2, X } from "lucide-react";
import s from "./attachment-field.module.css";

export type AttachmentLink = { name: string; url: string };

function defaultName(url: URL) {
  if (url.hostname === "docs.google.com") {
    if (url.pathname.startsWith("/spreadsheets/")) return "Google Sheets";
    if (url.pathname.startsWith("/document/")) return "Google Docs";
    if (url.pathname.startsWith("/presentation/")) return "Google Slides";
  }
  return url.hostname.slice(0, 255);
}

export function AttachmentLinkInput({ onAdd, disabled, onEditingChange, compact }: {
  onAdd: (link: AttachmentLink) => void;
  disabled?: boolean;
  onEditingChange?: (editing: boolean) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => onEditingChange?.(false), [onEditingChange]);

  function close() {
    setAddress("");
    setName("");
    setError("");
    setOpen(false);
    onEditingChange?.(false);
  }
  function add() {
    const value = address.trim();
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) {
      return setError("Enter a full link starting with https:// or http://.");
    }
    const url = new URL(value);
    if (url.username || url.password) return setError("Use a sharing link without sign-in details.");
    if (url.href.length > 8000) return setError("Use a shorter sharing link.");
    onAdd({ url: url.href, name: name.trim() || defaultName(url) });
    close();
  }
  if (!open) return <button type="button" className={compact ? s.compact : s.action}
    disabled={disabled} title="Attach a Google Doc, Sheet or other shared link" aria-label="Attach link" onClick={() => setOpen(true)}>
    <Link2 size={16} aria-hidden/>{!compact && "Attach link"}
  </button>;
  return <div className={s.linkInput} onKeyDown={event => {
    if (event.nativeEvent.isComposing || disabled) return;
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      add();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <input autoFocus type="text" inputMode="url" aria-label="Document link" placeholder="Paste a Google Docs, Sheets or other link"
      value={address} maxLength={8000} disabled={disabled} onChange={event => {
        setAddress(event.target.value);
        setError("");
        onEditingChange?.(!!(event.target.value.trim() || name.trim()));
      }}/>
    <input type="text" aria-label="Link name" placeholder="Name (optional)" value={name} maxLength={255} disabled={disabled}
      onChange={event => {
        setName(event.target.value);
        onEditingChange?.(!!(address.trim() || event.target.value.trim()));
      }}/>
    <button type="button" className={s.action} onClick={add} disabled={disabled}>Add link</button>
    <button type="button" className={s.remove} aria-label="Cancel link" onClick={close} disabled={disabled}><X size={16}/></button>
    {error && <span className={s.error} role="alert">{error}</span>}
  </div>;
}
