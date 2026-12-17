import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { FileProvider } from "@/context/FileContext";
import { AuthProvider } from "@/context/AuthContext";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: "DocNaija — PDF editor",
  description: "Edit text and tables in a PDF, review every change, and download your finished document. No account or payment required for this preview.",
  applicationName: "DocNaija",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#2f6f5e",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} bg-background`}>
      <body className="font-sans antialiased">
        <AuthProvider>
          <FileProvider>{children}</FileProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
