import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export function SocialModerationRecovery({ error }: { error: string }) {
  if (!error.includes("moderation settings")) return null;
  return <Link href="/me/settings#social-moderation" className={buttonVariants({ variant: "outline" })}>Manage Labelers</Link>;
}
