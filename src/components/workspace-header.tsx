"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  BadgeCheck, BellRing, Building2, Cable, ChevronRight, Menu,
  Settings, UserPlus, UserRound, Users,
} from "lucide-react";
import { roles } from "@/lib/domain";
import { isActiveMember, teamLabel } from "@/lib/teams";
import { ThemePicker } from "./appearance";
import { hasPage } from "@/lib/page-access";
import { useCastle, type Screen } from "./castle-context";
import { NotificationBell } from "./notifications/notification-bell";
import { Assistant } from "./operations/assistant";
import { MessengerTrigger } from "./messenger/screen";
import { SignOutButton } from "./sign-out-button";
import { PersonPanel } from "./work/team-screen";
import "./workspace-header.css";

function ProfileMenu() {
  const { workspace, employee, role, demoRoleSwitch, setRole, localAuth, navigate } = useCastle();
  const [panel, setPanel] = useState<"menu" | "profile" | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const open = panel === "menu";

  useEffect(() => {
    if (!panel) return;
    const dismiss = () => setPanel(null);
    const outside = (event: Event) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) dismiss();
    };
    window.addEventListener("hashchange", dismiss);
    if (open) {
      firstAction.current?.focus({ preventScroll: true });
      document.addEventListener("pointerdown", outside);
      document.addEventListener("focusin", outside);
    }
    return () => {
      window.removeEventListener("hashchange", dismiss);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [panel, open]);

  function closeMenu() {
    setPanel(null);
    trigger.current?.focus({ preventScroll: true });
  }
  function go(screen: Screen) {
    closeMenu();
    navigate(screen);
  }
  function openSettings(section: "notifications" | "integrations") {
    closeMenu();
    window.location.hash = "castle/settings/" + section;
  }

  const avatar = <span className="profile-initials" aria-hidden style={{ backgroundColor: employee.color }}>
    {Array.from(employee.initials).slice(0, 2).join("")}
  </span>;
  return <div className="profile-anchor" ref={container} onKeyDown={event => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    }
  }}>
    <button type="button" ref={trigger} className="profile-trigger" title={employee.name}
      aria-label="Open profile menu" aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? menuId : undefined} onClick={() => setPanel(open ? null : "menu")}>
      {avatar}
    </button>
    {open && <div id={menuId} className="profile-menu" role="dialog" aria-label="Profile menu">
      <div className="profile-identity">
        {avatar}
        <div>
          <strong className="profile-heading">{employee.name}
            {!localAuth && <BadgeCheck size={17} color="white" fill="#1474ff" aria-label="Verified"/>}
          </strong>
          <p>{employee.title}{!demoRoleSwitch && employee.title !== role && " · " + role}</p>
        </div>
      </div>
      <div className="profile-links">
        <div role="group" aria-label="Account">
          <h2>Account</h2>
          <button ref={firstAction} onClick={() => {closeMenu(); setPanel("profile");}}><UserRound/>My Profile</button>
          <button onClick={() => go("settings")}><Settings/>Settings</button>
          <button onClick={() => openSettings("notifications")}><BellRing/>Notifications</button>
          <SignOutButton/>
        </div>
        <div role="group" aria-label="Workspace">
          <h2>Workspace</h2>
          {hasPage(employee, "team") && <button onClick={() => go("team")}><Users/>Team</button>}
          {role === "Administrator" && <button onClick={() => go("access")}><UserPlus/>User Access</button>}
          <button onClick={() => openSettings("integrations")}><Cable/>Integrations</button>
        </div>
      </div>
      <div className="profile-options">
        <div><span>Theme</span><ThemePicker/></div>
        {demoRoleSwitch && <label className="role-switch">Demo Role
          <select value={role} onChange={event => {closeMenu(); setRole(event.target.value as typeof role);}}>
            {roles.filter(item => workspace.employees.some(p => p.role === item && isActiveMember(p)))
              .map(item => <option key={item}>{item}</option>)}
          </select>
        </label>}
      </div>
    </div>}
    {panel === "profile" && <PersonPanel person={employee} onClose={closeMenu}/>}
  </div>;
}

export function WorkspaceHeader({navigationOpen, openNavigation}: {navigationOpen: boolean; openNavigation: () => void}) {
  const {workspace, employee, mode} = useCastle();
  return <header className="workspace-header">
    <button type="button" className="open-navigation" onClick={openNavigation}
      aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={navigationOpen}><Menu size={22}/></button>
    <div className="workspace-name">
      <Building2 size={17}/><strong>{workspace.settings.organization}</strong>
      <ChevronRight size={14}/><span>{teamLabel(employee.team)}</span>
    </div>
    {mode === "demo" && <small>Demo</small>}
    {hasPage(employee, "assistant") && <Assistant key={employee.id + ":" + employee.role + ":" + (employee.accessRevision ?? 0)}/>}
    <MessengerTrigger/>
    <NotificationBell key={employee.id}/>
    <ProfileMenu/>
  </header>;
}
