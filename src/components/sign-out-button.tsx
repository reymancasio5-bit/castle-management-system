"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { changeSession } from "@/lib/api";
import { useCastle } from "./castle-context";

export function SignOutButton({ className }: { className?: string }) {
  const { localAuth, notify } = useCastle();
  const [signingOut, setSigningOut] = useState(false);
  if (!localAuth) return null;

  async function signOut() {
    setSigningOut(true);
    try {
      await changeSession({ type: "logout" });
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not sign out. Please try again.");
      setSigningOut(false);
    }
  }
  return <button type="button" className={className} disabled={signingOut} onClick={signOut}>
    <LogOut size={16} aria-hidden/>{signingOut ? "Signing out…" : "Sign Out"}
  </button>;
}
