"use client";

import { createContext, useContext } from "react";
import type { Command, Employee, Role, Workspace } from "@/lib/domain";
import { canAccessOnboarding } from "@/lib/teams";

export type Screen = "dashboard" | "projects" | "work" | "team" | "messages" | "discussions" | "assistant" | "reports" | "settings" | "access" | "onboarding";

export function canOpenScreen(screen: Screen, role: Role, team = "") {
  if (screen === "onboarding") return canAccessOnboarding({ role, team });
  if (screen === "access") return role === "Administrator";
  if (screen === "reports" || screen === "team") return role !== "Employee";
  return true;
}

export interface CastleContextValue {
  dark: boolean;
  setDark: (enabled:boolean) => void;
  workspace: Workspace;
  employee: Employee;
  role: Role;
  mode: "demo" | "api";
  localAuth: boolean;
  demoRoleSwitch: boolean;
  setRole: (role:Role) => void;
  mutate: (command:Command, successMessage?:string) => Promise<void>;
  openTask: (id:string) => void;
  openProject: (id:string) => void;
  navigate: (screen:Screen) => void;
  notify: (message:string) => void;
}

export const CastleContext = createContext<CastleContextValue | null>(null);

export function useCastle() {
  const context = useContext(CastleContext);
  if (!context) throw new Error("Castle workspace context is unavailable.");
  return context;
}
