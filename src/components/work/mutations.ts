"use client";

import { useRef, useState } from "react";
import { useCastle } from "@/components/castle-context";
import type { Command } from "@/lib/domain";

export function useWorkMutation(queue = false) {
  const { mutate } = useCastle();
  const pendingCount = useRef(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(command: Command, message?: string) {
    if (!queue && pendingCount.current) return false;
    pendingCount.current++;
    setError("");
    setPending(true);
    try {
      await mutate(command, message);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
      return false;
    } finally {
      pendingCount.current--;
      setPending(pendingCount.current > 0);
    }
  }
  return { run, pending, error };
}
