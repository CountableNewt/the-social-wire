"use client";

import { BadgeCheck, CircleCheck } from "lucide-react";
import { useId, useState } from "react";
import { useSocialVerification } from "@/contexts/SocialVerificationContext";
import { verificationIssuers, verificationLabel, type VerificationSubject } from "@/lib/socialVerification";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SocialVerifierIdentity } from "./SocialVerifierIdentity";

const JERRY_CHEN_DID = "did:plc:vc7f4oafdgxsihk4cry2xpze";

export function SocialVerificationBadge({ subject, actionChip = false }: { subject: VerificationSubject; actionChip?: boolean }) {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const { preferences, records } = useSocialVerification();
  if (subject.did === JERRY_CHEN_DID && preferences.verifiesJerry === false) return null;
  const status = verificationLabel(subject, preferences, records);
  const trusted = preferences.trustedVerifierDIDs.includes(subject.did);
  const official = status === "Trusted Verifier on Bluesky";
  const label = official ? status : trusted ? "Trusted by You" : status;
  if (!label) return null;
  const issuers = verificationIssuers(subject, preferences, records);
  const colors = preferences.verifierColors;
  const blueskyColor = preferences.includesBlueskyVerification ? colors?.bluesky : undefined;
  const issuerColor = (did: string) => colors?.[did] ?? (
    blueskyColor && subject.verification?.verifiedStatus === "valid" && subject.verification.verifications.some(item => item.isValid && item.issuer === did)
      ? blueskyColor : undefined
  );
  const verifierColor = colors?.[subject.did] ?? (official ? blueskyColor : undefined);
  const color = actionChip ? "inherit" : trusted || official ? verifierColor : issuers.length ? issuerColor(issuers[0]) : blueskyColor;
  const ChipIcon = trusted || official ? BadgeCheck : CircleCheck;
  return <Tooltip open={open} onOpenChange={setOpen}>
    <TooltipTrigger delay={150} render={<span style={{ color }} role="img" tabIndex={0} aria-label={label} aria-describedby={open ? tooltipId : undefined} className="inline-flex shrink-0 items-center -space-x-1 rounded-sm text-primary focus-visible:outline-2 focus-visible:outline-ring" />}>
      {actionChip ? <ChipIcon aria-hidden="true" className="size-4" /> : <>
        {(trusted || official) && <BadgeCheck aria-hidden="true" className="size-4" />}
        {issuers.map(did => <CircleCheck key={did} aria-hidden="true" style={{ color: issuerColor(did) }} className="relative size-4 rounded-full bg-background text-primary" />)}
        {!issuers.length && status === "Verified on Bluesky" && <CircleCheck aria-hidden="true" style={{ color: blueskyColor }} className="size-4 text-primary" />}
      </>}
    </TooltipTrigger>
    <TooltipContent id={tooltipId} role="tooltip" className="block max-w-[min(20rem,calc(100vw-2rem))] whitespace-normal">
      <p className="font-semibold">{label}</p>
      {issuers.length ? <><p className="mt-1">Verified By</p><ul className="mt-1 space-y-1">{issuers.map(did => <SocialVerifierIdentity key={did} did={did} color={issuerColor(did)} />)}</ul></> : label === "Trusted by You" ? null : <p className="mt-1">{label === "Trusted Verifier on Bluesky" ? "Recognized as a Trusted Verifier by Bluesky." : "Verifier Details Are Unavailable."}</p>}
    </TooltipContent>
  </Tooltip>;
}
