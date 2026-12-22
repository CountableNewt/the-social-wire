import { parseVerificationPreferences, type VerificationPreferences } from "./socialVerification";

export const verificationChange = "social-wire-verification-preferences";

export function readVerificationCache(raw: string | null) {
  const choices = parseVerificationPreferences(raw);
  try {
    const value = JSON.parse(raw ?? "null");
    const base = value?.pendingFrom ? parseVerificationPreferences(JSON.stringify(value.pendingFrom)) : undefined;
    const legacy = !base && !value?.synced && Array.isArray(value?.trustedVerifierDIDs);
    return { choices, base, legacy };
  } catch {
    return { choices, base: undefined, legacy: false };
  }
}

// Replay only local changes, including removals, over another device's latest choices.
export function mergeVerification(
  local: ReturnType<typeof readVerificationCache>,
  remote?: VerificationPreferences,
): VerificationPreferences {
  const { choices, base } = local;
  if (!remote) return choices;
  const latest = parseVerificationPreferences(JSON.stringify(remote));
  if (!base) return latest;
  const issuers = new Set(latest.trustedVerifierDIDs);
  for (const did of base.trustedVerifierDIDs) if (!choices.trustedVerifierDIDs.includes(did)) issuers.delete(did);
  for (const did of choices.trustedVerifierDIDs) if (!base.trustedVerifierDIDs.includes(did)) issuers.add(did);
  const colors = { ...latest.verifierColors };
  for (const did of Object.keys({ ...base.verifierColors, ...choices.verifierColors })) {
    const color = choices.verifierColors?.[did];
    if (color === base.verifierColors?.[did]) continue;
    if (color) colors[did] = color;
    else delete colors[did];
  }
  return parseVerificationPreferences(JSON.stringify({
    includesBlueskyVerification: choices.includesBlueskyVerification === base.includesBlueskyVerification
      ? latest.includesBlueskyVerification : choices.includesBlueskyVerification,
    verifiesJerry: choices.verifiesJerry === base.verifiesJerry ? latest.verifiesJerry : choices.verifiesJerry,
    trustedVerifierDIDs: [...issuers],
    verifierColors: colors,
  }));
}
