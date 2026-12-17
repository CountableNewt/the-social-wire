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
import {
  ACCENT_COLOR_PREFERENCES,
  ACCENT_COLOR_STORAGE_KEY,
  GLOW_STORAGE_KEY,
  BOLD_TEXT_STORAGE_KEY,
  LOWERCASE_UI_STORAGE_KEY,
  DEFAULT_ACCENT_COLOR,
  FONT_FAMILY_STORAGE_KEY,
  FONT_STORAGE_KEY,
  THEME_STORAGE_KEY,
  SEPIA_STORAGE_KEY,
  CHARCOAL_STORAGE_KEY,
} from "@/lib/appearance";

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
      lang="en"
      className={`${GeistSans.variable} ${GeistSerif.variable} ${GeistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script
          id="appearance"
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var p=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var theme=p==="light"||p==="dark"?p:"system";var f=localStorage.getItem(${JSON.stringify(FONT_STORAGE_KEY)});var font=f==="serif"||f==="mono"?f:"sans";var family=localStorage.getItem(${JSON.stringify(FONT_FAMILY_STORAGE_KEY)})==="geist"?"geist":"system";var bold=localStorage.getItem(${JSON.stringify(BOLD_TEXT_STORAGE_KEY)})==="1";var systemDark=window.matchMedia("(prefers-color-scheme: dark)").matches;var computed=theme==="dark"||theme==="system"&&systemDark?"dark":"light";var root=document.documentElement;root.classList.toggle("dark",computed==="dark");root.classList.toggle("light",computed==="light");root.dataset.theme=computed==="dark"?(localStorage.getItem(${JSON.stringify(CHARCOAL_STORAGE_KEY)})==="1"?"charcoal":theme):(localStorage.getItem(${JSON.stringify(SEPIA_STORAGE_KEY)})==="1"?"sepia":theme);root.dataset.computedTheme=computed;root.dataset.font=font;root.dataset.fontFamily=family;root.dataset.lowercaseUi=localStorage.getItem(${JSON.stringify(LOWERCASE_UI_STORAGE_KEY)})==="1"?"true":"false";root.dataset.boldText=bold?"true":"false";var a=localStorage.getItem(${JSON.stringify(ACCENT_COLOR_STORAGE_KEY)});root.dataset.accent=${JSON.stringify(ACCENT_COLOR_PREFERENCES)}.indexOf(a)>=0?a:${JSON.stringify(DEFAULT_ACCENT_COLOR)};var g=localStorage.getItem(${JSON.stringify(GLOW_STORAGE_KEY)});if(g&&Number.isInteger(+g)&&+g>=0&&+g<=100)root.style.setProperty("--glow-level",g);root.style.colorScheme=computed;}catch(e){}})();`,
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
