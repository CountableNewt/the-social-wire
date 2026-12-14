import { Suspense } from "react";
import { BrandAccountsWorkspace } from "@/components/BrandAccounts/BrandAccountsWorkspace";

export default function BrandAccountsPage() {
  return <Suspense fallback={<p role="status">Loading Delegated Accounts…</p>}><BrandAccountsWorkspace /></Suspense>;
}
