import type { VerificationSubject } from "../lib/socialVerification";

export function verification({
  scenario = "unverified",
}: {
  scenario?: "unverified" | "verified" | "trusted-verifier";
} = {}): VerificationSubject {
  return {
    did: "did:web:example.org",
    verification: scenario === "unverified" ? undefined : {
      verifications: [],
      verifiedStatus: scenario === "verified" ? "valid" : "none",
      trustedVerifierStatus: scenario === "trusted-verifier" ? "valid" : "none",
    },
  };
}
