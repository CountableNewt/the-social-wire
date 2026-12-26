"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { socialTerminology, socialTerms, type SocialTerminology } from "@/lib/socialTerminology";
import { useTerminologyCache } from "./useTerminologyCache";
import { useAuth } from "./useAuth";

type Preferences = ReturnType<typeof socialTerms> & {
  pending?: boolean;
  update: (change: Partial<SocialTerminology>) => void;
};

const Context = createContext<Preferences>({ ...socialTerms(socialTerminology()), update: () => {} });

export function SocialTerminologyProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const cache = useTerminologyCache(session?.did);
  const value = useMemo(() => ({ ...socialTerms(cache.choices), update: cache.update, pending: !!session && Object.keys(cache.pending).length > 0 }), [cache, session]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSocialTerminology() {
  return useContext(Context);
}
