"use client";

import { useRef, useState } from "react";
import { useCastle } from "@/components/castle-context";
import type { Command } from "@/lib/domain";

export function useWorkMutation() {
  const { mutate } = useCastle();
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(command: Command, message: string) {
    if (locked.current) return false;
    locked.current = true;
    setError("");
    setPending(true);
    try {
      await mutate(command, message);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
      return false;
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  return { run, pending, error };
}
