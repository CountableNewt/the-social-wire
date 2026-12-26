import type { Metadata } from "next";
import type { Viewport } from "next";
import type { CSSProperties } from "react";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { GeistSerif } from "geist/font/serif/variable";
import "./globals.css";
import { Providers } from "./providers";
import { EnvironmentBanner } from "@/components/shared/EnvironmentBanner";
import { VercelAnalytics } from "@/components/shared/VercelAnalytics";
import { metadataSiteUrl } from "@/lib/metadataSiteUrl";
import {
  environmentBannerHeight,
  getAppEnv,
} from "@/lib/appEnv";

const siteUrl = metadataSiteUrl();

const lightInstallIcon = "/icons/social-wire-icon-light-512.png";
const darkInstallIcon = "/icons/social-wire-icon-dark-512.png";
const appleTouchIcon = "/icons/social-wire-apple-touch.png";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "The Social Wire",
  description: "A reader for the standard.site publishing ecosystem",
  applicationName: "The Social Wire",
  manifest: "/manifest-light.webmanifest",
  appleWebApp: {
    capable: true,
    title: "The Social Wire",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      {
        url: lightInstallIcon,
        sizes: "512x512",
        type: "image/png",
        media: "(prefers-color-scheme: light)",
      },
      {
        url: darkInstallIcon,
        sizes: "512x512",
        type: "image/png",
        media: "(prefers-color-scheme: dark)",
      },
    ],
    apple: {
      url: appleTouchIcon,
      sizes: "180x180",
      type: "image/png",
    },
  },
  openGraph: {
    type: "website",
    title: "The Social Wire",
    description: "A reader for the standard.site publishing ecosystem",
    url: "/",
    images: [
      {
        url: "/og/the-social-wire.png",
        width: 1535,
        height: 1024,
        alt: "The Social Wire",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "The Social Wire",
    description: "A reader for the standard.site publishing ecosystem",
    images: ["/og/the-social-wire.png"],
  },
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

const appEnv = getAppEnv();

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      data-theme="system"
      data-font="sans"
      data-font-family="system"
      data-bold-text="false"
      data-accent="indigo"
      lang="en"
      className={`${GeistSans.variable} ${GeistSerif.variable} ${GeistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script
          id="appearance"
          dangerouslySetInnerHTML={{
            __html: `(function(){
              var root=document.documentElement;
              var computed=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
              root.classList.add(computed);
              root.dataset.computedTheme=computed;
              root.style.colorScheme=computed;
            })();`,
          }}
        />
      </head>
      <body
        className="min-h-full flex flex-col"
        style={
          {
            "--environment-banner-height": environmentBannerHeight(appEnv),
          } as CSSProperties
        }
      >
        <EnvironmentBanner appEnv={appEnv} />
        <Providers>
          {children}
          {process.env.VERCEL === "1" && (
            <VercelAnalytics speedInsights={appEnv === "prod"} />
          )}
        </Providers>
      </body>
    </html>
  );
}
