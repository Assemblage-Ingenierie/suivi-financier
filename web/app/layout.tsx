import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const openSans = localFont({
  src: "./fonts/OpenSans-VariableFont_wdth_wght.ttf",
  variable: "--font-open-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Suivi financier · Assemblage ingénierie",
  description: "Prévision du résultat, intéressement et indicateurs financiers, réservé aux associés.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className={`${openSans.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
