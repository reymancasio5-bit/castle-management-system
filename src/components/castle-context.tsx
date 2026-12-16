"use client";

import { createContext, useContext } from "react";
import type { Command, Employee, Role, Workspace } from "@/lib/domain";

export type Screen = "dashboard" | "projects" | "work" | "team" | "inbox" | "discussions" | "assistant" | "reports" | "settings" | "access";

export function canOpenScreen(screen: Screen, role: Role) {
  if (screen === "access") return role === "Administrator";
  if (screen === "reports" || screen === "team") return role !== "Employee";
  return true;
}

export interface CastleContextValue {
  dark: boolean;
  setDark: (enabled:boolean) => void;
  largeText: boolean;
  setLargeText: (enabled:boolean) => void;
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
