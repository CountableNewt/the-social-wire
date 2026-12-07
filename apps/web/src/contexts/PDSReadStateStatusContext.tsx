"use client";

import { createContext, useContext, type ReactNode } from "react";
import { usePDSReadStateStatus } from "@/hooks/usePDSReadStateStatus";

const PDSReadStateStatusContext = createContext<ReturnType<typeof usePDSReadStateStatus> | null>(null);

export function PDSReadStateStatusProvider({ children }: { children: ReactNode }) {
  const status = usePDSReadStateStatus();
  return <PDSReadStateStatusContext.Provider value={status}>{children}</PDSReadStateStatusContext.Provider>;
}

export function useWorkspaceReadStateStatus() {
  const status = useContext(PDSReadStateStatusContext);
  if (!status) throw new Error("Read history status requires PDSReadStateStatusProvider.");
  return status;
}
