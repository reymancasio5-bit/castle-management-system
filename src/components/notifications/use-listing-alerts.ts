"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { requestJson } from "@/lib/api";
import { CastleError, type Notification, type Workspace } from "@/lib/domain";
import { alertResponse, applyAlertReads, type AlertAction } from "@/lib/listing-alert-reads";
import { canAccessOnboarding } from "@/lib/teams";
import { useCastle } from "../castle-context";

const demoKey = (id: string) => "castle.listing-alerts.v1." + id;
const fallback = new Map<string, string[]>();
const empty: Notification[] = [];

async function demoAlerts(workspace: Workspace, action?: AlertAction) {
  const [{ demoAlertListings }, { listingAlerts }, { teamMemberSchema }, { onboardingToday }] = await Promise.all([
    import("@/lib/onboarding-demo"), import("@/lib/onboarding-alerts"), import("@/lib/onboarding"), import("@/lib/onboarding-plan"),
  ]);
  const viewer = workspace.employees.find(p => p.id === workspace.viewerId);
  if (!viewer || !canAccessOnboarding(viewer)) return empty;
  const key = demoKey(viewer.id);
  const people = workspace.employees.filter(canAccessOnboarding).map(p => teamMemberSchema.parse(p));
  const items = listingAlerts(demoAlertListings(workspace), people, viewer.id, onboardingToday());
  const update = () => {
    let previous = fallback.get(key) ?? [];
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      if (Array.isArray(saved)) previous = saved;
    } catch { /* An embedded demo can have storage disabled. */ }
    const { alerts, reads } = applyAlertReads(items, viewer.id, previous, action);
    if (action) {
      try { localStorage.setItem(key, JSON.stringify(reads)); }
      catch { fallback.set(key, reads); }
    }
    return alerts;
  };
  return action && navigator.locks ? navigator.locks.request(key, update) : update();
}

export function useListingAlerts(open: boolean) {
  const { workspace, employee, mode, localAuth, notify } = useCastle();
  const cache = useQueryClient();
  const enabled = (mode === "demo" || localAuth) && canAccessOnboarding(employee);
  const queryKey = ["onboarding", mode, employee.id, "alerts", employee.accessRevision];

  async function load(action?: AlertAction): Promise<Notification[]> {
    if (!enabled) return empty;
    if (mode === "demo") return demoAlerts(workspace, action);
    try {
      const data = alertResponse.parse(await requestJson("/api/notifications/onboarding", action));
      if (data.viewerId === employee.id) return data.alerts.filter(item => item.recipientId === employee.id);
    } catch (error) {
      if (!(error instanceof CastleError) || ![401, 403].includes(error.status)) throw error;
    }
    // A sign-out or permission change must drop the old alerts immediately.
    void cache.invalidateQueries({ queryKey: ["workspace"] });
    return empty;
  }

  const { data, refetch, isError } = useQuery({
    queryKey, enabled, queryFn: () => load(), refetchInterval: 30_000, gcTime: 0, retry: false,
  });
  useEffect(() => {
    if (enabled && open) void refetch({ cancelRefetch: false });
  }, [enabled, open, refetch]);
  useEffect(() => {
    if (!enabled || mode !== "demo") return;
    function update(event: StorageEvent) {
      if (event.key === demoKey(employee.id) || event.key === "castle.demo-listings.v1") void refetch();
    }
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [enabled, mode, employee.id, refetch]);

  async function mark(item?: Notification) {
    try {
      const next = await load(item
        ? { type: "markAlert", viewerId: employee.id, id: item.id, read: !item.read }
        : { type: "markAllAlerts", viewerId: employee.id });
      await cache.cancelQueries({ queryKey, exact: true });
      if (cache.getQueryState(queryKey)) cache.setQueryData(queryKey, next);
    } catch { notify("Could not update onboarding reminders. Please try again."); }
  }
  return { alerts: enabled ? data ?? empty : empty, mark, isError: enabled && isError };
}
