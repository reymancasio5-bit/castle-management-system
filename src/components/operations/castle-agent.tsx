import { useId } from "react";

/** The three battlements echo the crown above the C in the Castle wordmark. */
export function CastleAgent({ size, smiling = false }: { size: number; smiling?: boolean }) {
  const uid = useId();
  return <svg width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={uid + "shell"} x1=".15" y1=".05" x2=".85" y2="1">
        <stop stopColor="#9bf6da"/><stop offset=".32" stopColor="#18be99"/>
        <stop offset=".72" stopColor="#04836f"/><stop offset="1" stopColor="#093e56"/>
      </linearGradient>
      <radialGradient id={uid + "face"} cx=".5" cy=".46" r=".6">
        <stop stopColor="#071b31"/><stop offset=".43" stopColor="#093344"/>
        <stop offset=".72" stopColor="#046957"/><stop offset="1" stopColor="#47edc4" stopOpacity=".25"/>
      </radialGradient>
      <linearGradient id={uid + "gold"} x1=".22" y1="0" x2=".43" y2="1">
        <stop stopColor="#ffdf84"/><stop offset=".5" stopColor="#ffac28"/>
        <stop offset="1" stopColor="#ed7e09"/>
      </linearGradient>
    </defs>
    <path d="M8 57C8 29 18 19 50 19s42 10 42 38-10 39-42 39S8 85 8 57Z" fill={`url(#${uid}shell)`}/>
    <path d="M11 57c0-25 11-35 39-35s39 10 39 35-11 37-39 37-39-12-39-37Z" fill={`url(#${uid}face)`}/>
    <path d="M17 77q8 14 32 14t33-12" stroke="#90ffe6" opacity=".33" strokeWidth="2.5" strokeLinecap="round"/>
    <g transform="rotate(-8 50 22)">
      <path d="M24 11a3 3 0 0 1 3-3h8a2 2 0 0 1 2 2v7h6V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10h6v-7a2 2 0 0 1 2-2h8a3 3 0 0 1 3 3l-3 19q-.5 4-5 3-18-5-36 0-4.5 1-5-3Z"
        fill={`url(#${uid}gold)`} stroke="#ffcf6b" strokeWidth="1.4"/>
      <path d="M30 28q20-6 40 0" stroke="#ffdf98" strokeWidth="2.4" strokeLinecap="round"/>
    </g>
    {smiling ? <path d="M30 61q5-12 12 0m16 0q6-12 12 0" stroke="white" strokeLinecap="round" strokeWidth="5.6"/>
      : <g fill="white"><rect x="30" y="48" width="10" height="20" rx="5"/><rect x="60" y="48" width="10" height="20" rx="5"/></g>}
  </svg>;
}
