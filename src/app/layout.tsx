import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

const heading = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-heading", display: "swap" });
const body = Figtree({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const code = Geist_Mono({ subsets: ["latin"], variable: "--font-code", display: "swap" });

export const metadata: Metadata = {
  title: "Nudg — Your AI-Powered Schedule Assistant",
  description:
    "Never miss a thing. Nudg is your personal AI assistant that manages your schedule, sends reminders via WhatsApp, Telegram, Discord, and Email, and keeps you on track.",
  keywords: ["schedule", "reminders", "AI assistant", "calendar", "productivity"],
  openGraph: {
    title: "Nudg — Your AI-Powered Schedule Assistant",
    description: "Never miss a thing. AI-powered scheduling with smart reminders.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${heading.variable} ${body.variable} ${code.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-full flex flex-col font-sans">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
