import type { Metadata } from "next";
import type { ReactNode } from "react";
import Script from "next/script";
import "@fontsource-variable/geist";
import "@fortawesome/fontawesome-svg-core/styles.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Castle | Management workspace",
  description: "Manage team workloads, project progress and workspace access.",
};
export default function RootLayout({children}:{children:ReactNode}) {
  return <html lang="en" suppressHydrationWarning><body>
    <Script id="castle-appearance" strategy="beforeInteractive">{`
      try {
        document.documentElement.dataset.theme = localStorage.getItem("castle-dark") === "true" ? "dark" : "light";
        document.documentElement.classList.toggle("large-text", localStorage.getItem("castle-large-text") === "true");
      } catch {}
    `}</Script>
    {children}
  </body></html>;
}
