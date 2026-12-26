import type { ReactNode } from "react";
import "./dist/globals.css";

export function ElyxRoot({
  children,
  colorScheme,
}: {
  children: ReactNode;
  colorScheme: "light" | "dark";
}) {
  // Match the web layout's default system typography and class-based theme.
  // Leave the background transparent so components can sit on a design surface.
  return (
    <div
      className={colorScheme}
      style={{
        colorScheme,
        color: "var(--foreground)",
        fontFamily: "var(--app-font-family)",
        fontWeight: "var(--app-font-weight)",
      }}
    >
      {children}
    </div>
  );
}
