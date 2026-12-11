import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/geist";
import "./globals.css";
import "./gallery.css";

export const metadata: Metadata = {
  title: "Castle | Management workspace",
  description: "Manage team workloads, project progress and workspace access.",
};
export default function RootLayout({children}:{children:ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
