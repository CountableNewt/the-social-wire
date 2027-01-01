import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Navigation from "next/navigation";
import * as Auth from "@/hooks/useAuth";
import * as Appearance from "@/hooks/useAppearance";
import * as ProfileLinks from "@/lib/profileLinks";
import * as CompanionsClient from "@/lib/companions";
import {
  ATMOCHI_PET_COLLECTION,
  RPG_ACTOR_SPRITE_COLLECTION,
  loadUserCompanions,
  parseAtmochiCompanion,
  parseRpgActorCompanion,
  type CompanionSprite,
} from "@/lib/companions";
import {
  COMPANION_PET_FOLLOW_GAP,
  createCompanionSimulation,
  resizeCompanionSimulation,
  spriteFrameForActor,
  stepCompanionSimulation,
  triggerCompanionReaction,
} from "@/lib/companionSimulation";
import { CompanionOverlay } from "@/components/Companions/CompanionOverlay";

const ACTOR_DID = "did:plc:qy5pluw2bsuq2x6albsgkvx3";
const PDS_URL = new URL("https://pds.example.com");
const ATMOCHI_CID = "bafkreihhbsltqzgvespcduhxdkh7p2bmfeg5jihydtuvndsz4hqsnlccza";
const RPG_CID = "bafkreidfejomwzubcaprf4ojdhrct3364i3vrcnji726rf3sun733szqua";
const HAPPY_CID = "bafkreigdxxtdxlwe7flvkxzuyekcjqhbqeoz5wndf64jrkzici6k6nldou";

const restores: (() => void)[] = [];
const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  restores.splice(0).reverse().forEach((restore) => restore());
});

describe("companions parser and loader", () => {
  it("parses an Atmochi pet record with 24x24 3x4 sprite sheet at 2x integer scale", () => {
    const parsed = parseAtmochiCompanion(
      {
        $type: ATMOCHI_PET_COLLECTION,
        name: "Matcha",
        form: "bytebot",
        spriteSheet: {
          spriteSheet: {
            $type: "blob",
            ref: { $link: ATMOCHI_CID },
            mimeType: "image/png",
            size: 1335,
          },
          width: 72,
          height: 96,
          columns: 3,
          rows: 4,
          frameWidth: 24,
          frameHeight: 24,
          animationSpeed: 200,
        },
      },
      ACTOR_DID,
      PDS_URL,
    );

    expect(parsed).toEqual({
      kind: "atmochi",
      name: "Matcha",
      subtitle: "Bytebot",
      spriteUrl: `https://pds.example.com/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(ACTOR_DID)}&cid=${ATMOCHI_CID}`,
      cid: ATMOCHI_CID,
      width: 72,
      height: 96,
      columns: 3,
      rows: 4,
      frameWidth: 24,
      frameHeight: 24,
      animationSpeed: 200,
      frameOrder: [0, 1, 2, 1],
      idleFrame: 1,
      directionRows: { down: 0, left: 1, right: 2, up: 3 },
      pixelScale: 2,
    });
  });

  it("returns null for an older Atmochi pet without a spriteSheet", () => {
    expect(
      parseAtmochiCompanion(
        { $type: ATMOCHI_PET_COLLECTION, name: "Blob", form: "blob" },
        ACTOR_DID,
        PDS_URL,
      ),
    ).toBeNull();
  });

  it("parses an rpg.actor sprite record including happy emote sheet and custom playback", () => {
    const parsed = parseRpgActorCompanion(
      {
        $type: RPG_ACTOR_SPRITE_COLLECTION,
        name: "Ari",
        columns: 3,
        rows: 4,
        width: 144,
        height: 192,
        frameWidth: 48,
        frameHeight: 48,
        animationSpeed: 150,
        frameOrder: [0, 1, 2, 1],
        idleFrame: 1,
        spriteSheet: {
          $type: "blob",
          ref: { $link: RPG_CID },
          mimeType: "image/png",
          size: 10142,
        },
        emoteSheets: [
          {
            name: "happy",
            columns: 3,
            rows: 4,
            width: 144,
            height: 192,
            frameWidth: 48,
            frameHeight: 48,
            emoteSheet: {
              $type: "blob",
              ref: { $link: HAPPY_CID },
              mimeType: "image/png",
              size: 6264,
            },
          },
        ],
      },
      ACTOR_DID,
      PDS_URL,
    );

    expect(parsed).toMatchObject({
      kind: "rpgActor",
      name: "Ari",
      cid: RPG_CID,
      frameWidth: 48,
      frameHeight: 48,
      animationSpeed: 150,
      pixelScale: 2,
      happySpriteUrl: `https://pds.example.com/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(ACTOR_DID)}&cid=${HAPPY_CID}`,
    });
  });

  it("loads both records from the viewer PDS and gracefully handles a missing record", async () => {
    const resolve = spyOn(ProfileLinks, "resolveProfilePDS").mockResolvedValue(PDS_URL);
    restores.push(() => resolve.mockRestore());

    globalThis.fetch = mock(async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const collection = url.searchParams.get("collection");
      if (collection === ATMOCHI_PET_COLLECTION) {
        return new Response(
          JSON.stringify({
            uri: `at://${ACTOR_DID}/${ATMOCHI_PET_COLLECTION}/self`,
            value: {
              $type: ATMOCHI_PET_COLLECTION,
              name: "Matcha",
              form: "bytebot",
              spriteSheet: {
                spriteSheet: { $type: "blob", ref: { $link: ATMOCHI_CID }, mimeType: "image/png" },
                width: 72,
                height: 96,
                columns: 3,
                rows: 4,
                frameWidth: 24,
                frameHeight: 24,
                animationSpeed: 200,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "RecordNotFound" }), { status: 400 });
    }) as unknown as typeof fetch;

    const companions = await loadUserCompanions(ACTOR_DID);
    expect(companions.rpgActor).toBeNull();
    expect(companions.atmochi?.name).toBe("Matcha");
  });
});

describe("companion walk simulation", () => {
  it("walks the rpg.actor while the Atmochi hops behind as their pet", () => {
    const initial = createCompanionSimulation({
      hasRpgActor: true,
      hasAtmochi: true,
      viewportWidth: 1000,
      rng: () => 0.85,
    })!;

    expect(initial.mode).toBe("pair");
    expect(initial.rpgActor).not.toBeNull();
    expect(initial.atmochi).not.toBeNull();
    // Atmochi starts trailing behind the RPG Actor.
    expect(initial.atmochi!.x).toBeLessThan(initial.rpgActor!.x);
    expect(Math.round(initial.rpgActor!.x - initial.atmochi!.x)).toBe(COMPANION_PET_FOLLOW_GAP);

    let current = initial;
    let sawAtmochiHop = false;
    const atmochiSprite: CompanionSprite = {
      kind: "atmochi",
      name: "Matcha",
      spriteUrl: "https://pds.example.com/atmochi.png",
      cid: ATMOCHI_CID,
      width: 72,
      height: 96,
      columns: 3,
      rows: 4,
      frameWidth: 24,
      frameHeight: 24,
      animationSpeed: 200,
      frameOrder: [0, 1, 2, 1],
      idleFrame: 1,
      directionRows: { down: 0, left: 1, right: 2, up: 3 },
      pixelScale: 2,
    };

    for (let i = 0; i < 40; i++) {
      current = stepCompanionSimulation(current, 50, () => 0.5);
      const frame = spriteFrameForActor(atmochiSprite, current.atmochi!, false);
      if (frame.hopOffsetPx > 0) sawAtmochiHop = true;
    }

    expect(current.rpgActor!.x).toBeGreaterThan(initial.rpgActor!.x);
    expect(current.atmochi!.x).toBeGreaterThan(initial.atmochi!.x);
    expect(current.atmochi!.x).toBeLessThan(current.rpgActor!.x);
    expect(sawAtmochiHop).toBe(true);
  });

  it("pauses both companions facing down and triggers a hop reaction on click", () => {
    const initial = createCompanionSimulation({
      hasRpgActor: true,
      hasAtmochi: true,
      viewportWidth: 900,
      rng: () => 0.9,
    })!;

    const reacted = triggerCompanionReaction(initial, "atmochi");
    expect(reacted.atmochi!.facing).toBe("down");
    expect(reacted.rpgActor!.facing).toBe("down");
    expect(reacted.atmochi!.reactionMs).toBeGreaterThan(0);
    expect(reacted.atmochi!.hopProgress).toBeGreaterThan(0);

    const stepped = stepCompanionSimulation(reacted, 80);
    // Neither walks away while reacting.
    expect(stepped.rpgActor!.x).toBe(reacted.rpgActor!.x);
    expect(stepped.atmochi!.x).toBe(reacted.atmochi!.x);
  });

  it("clamps companion positions safely on viewport resize", () => {
    const initial = createCompanionSimulation({
      hasRpgActor: true,
      hasAtmochi: true,
      viewportWidth: 1400,
      rng: () => 0.95,
    })!;
    const resized = resizeCompanionSimulation(initial, 360);
    expect(resized.viewportWidth).toBe(360);
    expect(resized.rpgActor!.x).toBeLessThan(360);
    expect(resized.atmochi!.x).toBeLessThan(360);
  });
});

describe("CompanionOverlay", () => {
  const sampleRpg: CompanionSprite = {
    kind: "rpgActor",
    name: "Ari",
    spriteUrl: "https://pds.example.com/rpg.png",
    happySpriteUrl: "https://pds.example.com/rpg-happy.png",
    cid: RPG_CID,
    width: 144,
    height: 192,
    columns: 3,
    rows: 4,
    frameWidth: 48,
    frameHeight: 48,
    animationSpeed: 200,
    frameOrder: [0, 1, 2, 1],
    idleFrame: 1,
    directionRows: { down: 0, left: 1, right: 2, up: 3 },
    pixelScale: 2,
  };

  const sampleAtmochi: CompanionSprite = {
    kind: "atmochi",
    name: "Matcha",
    subtitle: "Bytebot",
    spriteUrl: "https://pds.example.com/atmochi.png",
    cid: ATMOCHI_CID,
    width: 72,
    height: 96,
    columns: 3,
    rows: 4,
    frameWidth: 24,
    frameHeight: 24,
    animationSpeed: 200,
    frameOrder: [0, 1, 2, 1],
    idleFrame: 1,
    directionRows: { down: 0, left: 1, right: 2, up: 3 },
    pixelScale: 2,
  };

  function renderOverlay({ showCompanions, pathname = "/read" }: { showCompanions: boolean; pathname?: string }) {
    const pathSpy = spyOn(Navigation, "usePathname").mockReturnValue(pathname);
    const authSpy = spyOn(Auth, "useAuth").mockReturnValue({
      session: { did: ACTOR_DID },
    } as ReturnType<typeof Auth.useAuth>);
    const appearanceSpy = spyOn(Appearance, "useAppearance").mockReturnValue({
      showCompanions,
    } as ReturnType<typeof Appearance.useAppearance>);
    const loaderSpy = spyOn(CompanionsClient, "loadUserCompanions").mockResolvedValue({
      rpgActor: sampleRpg,
      atmochi: sampleAtmochi,
    });
    restores.push(
      () => pathSpy.mockRestore(),
      () => authSpy.mockRestore(),
      () => appearanceSpy.mockRestore(),
      () => loaderSpy.mockRestore(),
    );

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    restores.push(() => queryClient.clear());
    const view = render(
      <QueryClientProvider client={queryClient}>
        <CompanionOverlay />
      </QueryClientProvider>,
    );
    return { view, loaderSpy };
  }

  it("does not fetch or render companions when disabled", () => {
    const { loaderSpy } = renderOverlay({ showCompanions: false });
    expect(screen.queryByTestId("companion-overlay")).toBeNull();
    expect(loaderSpy).not.toHaveBeenCalled();
  });

  it("renders interactive click-through companions and reacts when clicked", async () => {
    renderOverlay({ showCompanions: true });

    const overlay = await waitFor(() => screen.getByTestId("companion-overlay"));
    expect(overlay.className).toContain("pointer-events-none");

    const petButton = screen.getByRole("button", { name: "Pet Matcha (Atmochi)" });
    const actorButton = screen.getByRole("button", { name: "Wave at Ari (rpg.actor)" });
    expect(petButton.className).toContain("pointer-events-auto");
    expect(actorButton.className).toContain("pointer-events-auto");

    fireEvent.click(petButton);
    expect(screen.getByText("Matcha")).toBeTruthy();
    expect(screen.getByText("Ari")).toBeTruthy();
    // Clicking swaps the rpg.actor image to its happy emote sheet.
    const actorImg = actorButton.querySelector("img");
    expect(actorImg?.getAttribute("src")).toBe(sampleRpg.happySpriteUrl);
  });
});
