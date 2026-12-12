"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useRef, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;

export function DialogContent({ className, overlayClassName, children, ...props }: ComponentProps<typeof DialogPrimitive.Content> & {overlayClassName?: string}) {
  const opener=useRef<HTMLElement|null>(null);
  return <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className={cn("dialog-shade", overlayClassName)} />
    <DialogPrimitive.Content className={cn("castle-dialog", className)}
      onEscapeKeyDown={event=>{
        const select=document.activeElement;
        if (select instanceof HTMLSelectElement && CSS.supports("selector(select:open)") && select.matches(":open")) {
          event.preventDefault();
          select.blur();
          select.focus();
        }
      }}
      onOpenAutoFocus={()=>{opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;}}
      onCloseAutoFocus={event=>{
        if (opener.current?.isConnected) {event.preventDefault();opener.current.focus();}
      }} {...props}>
      {children}
      <DialogPrimitive.Close className="dialog-close" aria-label="Close dialog"><X size={19} /></DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>;
}
