"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useRef, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;

export function DialogContent({ className, children, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  const opener=useRef<HTMLElement|null>(null);
  return <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="dialog-shade" />
    <DialogPrimitive.Content className={cn("castle-dialog", className)}
      onOpenAutoFocus={()=>{opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;}}
      onCloseAutoFocus={event=>{
        if (opener.current?.isConnected) {event.preventDefault();opener.current.focus();}
      }} {...props}>
      {children}
      <DialogPrimitive.Close className="dialog-close" aria-label="Close dialog"><X size={19} /></DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>;
}
