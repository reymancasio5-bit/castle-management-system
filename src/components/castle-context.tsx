"use client";

import { createContext, useContext } from "react";
import type { Command, Employee, Role, Workspace } from "@/lib/domain";
import { hasPage, type PageId } from "@/lib/page-access";

export type Screen = PageId | "settings" | "access";

export function canOpenScreen(screen: Screen, employee: Employee, localAuth: boolean, mode: "demo" | "api") {
  if (screen === "settings") return true;
  if (screen === "access") return employee.role === "Administrator";
  if (screen === "messages" && !localAuth) return false;
  if ((screen === "onboarding" || screen === "sop") && !localAuth && mode !== "demo") return false;
  return hasPage(employee, screen);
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
