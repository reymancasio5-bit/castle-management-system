"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faAngleDown, faPlus, faXmark, type IconDefinition } from "@fortawesome/free-solid-svg-icons";

type MenuProps={
  label:string;icon:IconDefinition;compact?:boolean;active?:boolean;className?:string;disabled?:boolean;
  children:(close:()=>void)=>ReactNode;
};

export function Menu({label,icon,compact,active,className,disabled,children}:MenuProps) {
  const [open,setOpen]=useState(false);
  const button=useRef<HTMLButtonElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const id=useId();
  function close(){setOpen(false);}
  useLayoutEffect(()=>{
    if(!open || !button.current || !panel.current)return;
    const anchor=button.current, menu=panel.current;
    function position(){
      const r=anchor.getBoundingClientRect();
      if(r.bottom<0 || r.top>innerHeight || r.right<0 || r.left>innerWidth){close();return;}
      const left=Math.min(Math.max(r.left,8),innerWidth-menu.offsetWidth-8);
      const top=r.bottom+menu.offsetHeight+10<innerHeight?r.bottom+5:Math.max(8,r.top-menu.offsetHeight-5);
      Object.assign(menu.style,{left:left+"px",top:top+"px"});
    }
    function outside(event:Event){
      if(event.target instanceof Node && !menu.contains(event.target) && !anchor.contains(event.target))close();
    }
    function escape(event:KeyboardEvent){if(event.key==="Escape"){close();anchor.focus();}}
    position();
    const observer=new ResizeObserver(position);
    observer.observe(menu);
    document.addEventListener("keydown",escape);
    document.addEventListener("pointerdown",outside);
    document.addEventListener("focusin",outside);
    window.addEventListener("scroll",position,true);
    window.addEventListener("resize",position);
    menu.querySelector<HTMLElement>("button:not(:disabled),input,select")?.focus({preventScroll:true});
    return ()=>{
      observer.disconnect();
      document.removeEventListener("keydown",escape);
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("focusin",outside);
      window.removeEventListener("scroll",position,true);
      window.removeEventListener("resize",position);
    };
  },[open]);
  return <>
    <button type="button" className={"bd-tool "+(active||open?"is-on ":"")+(className??"")} ref={button}
      title={label} aria-label={label} disabled={disabled} aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>setOpen(!open)}>
      <Icon icon={icon}/>{!compact && label}
    </button>
    {open && createPortal(<div className="bd-menu bd-theme" id={id} ref={panel} role="region" aria-label={label+" options"}>{children(close)}</div>,document.body)}
  </>;
}

export function GroupActions({groupCount, onGroup, item, onItem}: {
  groupCount: number; onGroup: () => void; item: "Task" | "Project" | "Item"; onItem?: () => void;
}) {
  return <div className="bd-new">
    <button type="button" className="bd-primary" aria-haspopup="dialog" onClick={onGroup}>
      <Icon icon={faPlus}/>{groupCount ? "Add New Group" : "Create Group"}
    </button>
    {onItem && <Menu compact icon={faAngleDown} label="New Options">{dismiss =>
      <button type="button" aria-haspopup="dialog" onClick={()=>{dismiss();onItem();}}>New {item}</button>
    }</Menu>}
  </div>;
}

export function Modal({title,children,onClose,className="",busy,descriptionId}:{
  title:ReactNode;children:ReactNode;onClose:()=>void;className?:string;busy?:boolean;descriptionId?:string;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  const id=useId();
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog className={"bd-modal bd-theme "+className} ref={ref} aria-labelledby={id} aria-describedby={descriptionId} aria-busy={busy}
    onCancel={event=>{event.preventDefault();if(!busy)onClose();}} onClick={event=>{
      if(busy || event.target!==event.currentTarget)return;
      const r=event.currentTarget.getBoundingClientRect();
      if(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom)onClose();
    }}>
    <header><h2 id={id}>{title}</h2><button type="button" className="bd-tool" aria-label="Close" disabled={busy} onClick={onClose}><Icon icon={faXmark}/></button></header>
    {children}
  </dialog>;
}

export function NamePrompt({title,initial="",label="Name",submit="Save",onSave,onClose}:{
  title:string;initial?:string;label?:string;submit?:string;onSave:(name:string)=>void;onClose:()=>void;
}) {
  const [name,set]=useState(initial);
  return <Modal title={title} onClose={onClose}><form className="bd-form" onSubmit={event=>{event.preventDefault(); if(name.trim())onSave(name.trim());}}>
    <label>{label}<input autoFocus required maxLength={180} value={name} onFocus={e=>e.target.select()} onChange={e=>set(e.target.value)}/></label>
    <footer><button type="button" onClick={onClose}>Cancel</button><button className="bd-primary" disabled={!name.trim()}>{submit}</button></footer>
  </form></Modal>;
}
