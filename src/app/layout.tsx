import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/geist";
import "./globals.css";
import "./gallery.css";

export const metadata: Metadata = {
  title: "Projects | Castle",
  description: "Explore the project portfolio and the Castle team workspace.",
};
export default function RootLayout({children}:{children:ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
