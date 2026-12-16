"use client";

import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faMoon, faSun } from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "./castle-context";
import { LiquidSwitch } from "./ui/liquid-switch";
import "./appearance.css";

const themes = [
  { name: "Light", icon: faSun, dark: false },
  { name: "Dark", icon: faMoon, dark: true },
];

export function ThemePicker() {
  const { dark, setDark } = useCastle();
  return <LiquidSwitch className="theme-picker" aria-label="Quick theme selection">
    {themes.map(theme => <button type="button" key={theme.name} aria-pressed={dark === theme.dark}
      onClick={() => setDark(theme.dark)}><Icon icon={theme.icon}/>{theme.name}</button>)}
  </LiquidSwitch>;
}
