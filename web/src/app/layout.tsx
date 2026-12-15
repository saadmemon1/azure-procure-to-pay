import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { Nav } from "@/components/nav";
import { getCurrentUser } from "@/lib/auth";
import { SCREENS } from "@/lib/screens";
import { words } from "@/lib/words";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "NB Procure-to-Pay",
  description: "Procure-to-pay demo on Azure",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const me = await getCurrentUser();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <header className="flex flex-wrap items-center gap-x-8 bg-bar px-4 max-md:pb-3 text-sm text-white sm:px-6 print:hidden">
          <Link href="/" className="py-4 text-base font-semibold tracking-tight">NB Procure-to-Pay</Link>
          {me && <Nav links={SCREENS[me.role]} />}
          <div className="ml-auto flex items-center gap-4">
            {me && <span>{me.displayName} <span className="text-white/75">({words(me.role)})</span></span>}
            <Link href="/switch-user" className="rounded-lg border border-white/35 px-3 py-1.5 font-medium transition-colors duration-150 hover:border-white">Switch user</Link>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
