"use client";

import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faCheck, faMoon, faSun, faTextHeight } from "@fortawesome/free-solid-svg-icons";
import { Palette } from "lucide-react";
import { useCastle } from "./castle-context";
import { LiquidSwitch } from "./ui/liquid-switch";
import { SectionTitle } from "./operations/presentation";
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

function BoardPreview({ dark }: { dark: boolean }) {
  return <span aria-hidden="true" className={"theme-preview " + (dark ? "preview-dark" : "preview-light")}>
    <span className="preview-nav"><i/><i/><i/><i/><i/></span>
    <span className="preview-main">
      <span className="preview-title"><i/><i/></span>
      <span className="preview-tools"><i/><i/><i/></span>
      <span className="preview-grid">
        {["#9065db","#4798f6","#17bd8c"].map(color =>
          <span key={color}><i/><i/><i style={{background: color}}/><i/></span>
        )}
      </span>
    </span>
  </span>;
}

export function TextSize() {
  const { largeText, setLargeText } = useCastle();
  return <div className="setting-row text-size-setting">
    <span><Icon icon={faTextHeight}/>Larger text</span>
    <button type="button" className="size-toggle" role="switch" aria-label="Larger text"
      aria-checked={largeText} onClick={() => setLargeText(!largeText)}><span/></button>
  </div>;
}

export function Appearance() {
  const { dark, setDark } = useCastle();
  return <section className="ops-card appearance-settings">
    <SectionTitle icon={Palette} title="Workspace theme" detail="Choose a theme for every page and board. Your choice is saved in this browser."/>
    <div role="radiogroup" aria-label="Workspace theme" className="theme-options">
      {themes.map(theme => <label key={theme.name} className="theme-option">
        <input type="radio" name="workspace-theme" value={theme.name} checked={dark === theme.dark}
          onChange={() => setDark(theme.dark)}/>
        <BoardPreview dark={theme.dark}/>
        <span className="theme-caption"><Icon icon={theme.icon}/>{theme.name}
          <span className="theme-check">{dark === theme.dark && <Icon icon={faCheck}/>}</span>
        </span>
      </label>)}
    </div>
    <TextSize/>
  </section>;
}
