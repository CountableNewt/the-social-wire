"use client";

import { useContext } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useUserCompanions } from "@/hooks/useUserCompanions";

function CompanionStatusDetails({ did }: { did: string }) {
  const { data, isPending } = useUserCompanions(did, true);

  if (isPending) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        Checking your account for an rpg.actor character and Atmochi pet…
      </p>
    );
  }

  const rpgActor = data?.rpgActor;
  const atmochi = data?.atmochi;

  if (rpgActor && atmochi) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        {rpgActor.name} is walking {atmochi.name} along the bottom of the app.
      </p>
    );
  }

  if (atmochi) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        Showing {atmochi.name} (Atmochi). Create a character at{" "}
        <a
          href="https://rpg.actor"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          rpg.actor
        </a>{" "}
        to walk them together.
      </p>
    );
  }

  if (rpgActor) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        Showing {rpgActor.name} (rpg.actor). Hatch a pet at{" "}
        <a
          href="https://atmochi.pet"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          atmochi.pet
        </a>{" "}
        to walk them together.
      </p>
    );
  }

  return (
    <p className="mt-1.5 text-xs text-muted-foreground">
      No rpg.actor character or Atmochi pet found on your account yet. Create one at{" "}
      <a
        href="https://rpg.actor"
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-foreground"
      >
        rpg.actor
      </a>{" "}
      or{" "}
      <a
        href="https://atmochi.pet"
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-foreground"
      >
        atmochi.pet
      </a>
      .
    </p>
  );
}

/** Displays live companion discovery status in Appearance settings when signed in. */
export function CompanionStatusHint({ enabled }: { enabled: boolean }) {
  const auth = useOptionalAuth();
  const queryClient = useContext(QueryClientContext);
  const did = auth?.session?.did;

  if (!enabled || !did || !queryClient) return null;
  return <CompanionStatusDetails did={did} />;
}
