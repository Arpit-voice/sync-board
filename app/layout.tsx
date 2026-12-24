import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sync-Board | Collaborative Whiteboard",
  description: "A fast, local-first collaborative canvas."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
