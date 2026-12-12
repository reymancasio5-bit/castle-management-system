"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";

export function LiquidSwitch({ className, ...props }: ComponentProps<"div">) {
  const group = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const motion = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const current = group.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    const from = previous.current;
    if (!current || current === from) return;
    previous.current = current;
    motion.current?.cancel();
    if (!from?.isConnected || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Move only the highlight, keeping labels and click targets stationary.
    const start = from.getBoundingClientRect();
    const end = current.getBoundingClientRect();
    if (!end.width) return;
    const x = start.left - end.left;
    const y = start.top - end.top;
    const stretch = Math.min(Math.abs(x) * .25, 36);
    const middleWidth = (start.width + end.width) / 2 + stretch;
    motion.current = current.animate([
      { transform: `translate(${x}px, ${y}px) scaleX(${start.width / end.width})` },
      { transform: `translate(${(x - stretch) / 2}px, ${y / 2}px) scale(${middleWidth / end.width}, .9)`, offset: .35 },
      { transform: "none" },
    ], { pseudoElement: "::before", duration: 380, easing: "cubic-bezier(.22,.68,.28,1)" });
  });

  return <div {...props} ref={group} role="group" className={`liquid-switch ${className}`} />;
}
