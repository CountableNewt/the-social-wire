import type { ReactNode } from "react";
import "./preview.css";

/** Keep seeded views non-interactive, including their outbound links. */
export function PreviewFrame({ children, width = 440 }: { children: ReactNode; width?: number }) {
  return <div inert className="elyx-fixture" style={{ width, maxWidth: "100%" }}>{children}</div>;
}
