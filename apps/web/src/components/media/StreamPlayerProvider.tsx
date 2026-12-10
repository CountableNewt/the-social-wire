"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  HOSTED_STREAMPLACE,
  streamplaceNodeOrigin,
} from "@/lib/livestream/streamplaceNode";

const StreamViewer = dynamic(() =>
  import("./StreamViewer").then((module) => module.StreamViewer),
);

export type StreamChannel = {
  handle: string;
  title: string;
  did?: string;
  poster?: string;
  node?: string;
  startedAt?: string;
};
type Mode = "theater" | "mini";
type Player = { channel: StreamChannel; mode: Mode; pathname: string | null };
type StreamPlayerControls = {
  watchStream: (channel: StreamChannel, mode?: Mode) => void;
};
const StreamPlayerContext = createContext<StreamPlayerControls | null>(null);

export function useStreamPlayer() {
  const controls = useContext(StreamPlayerContext);
  if (!controls)
    throw new Error("Stream player controls require StreamPlayerProvider");
  return controls;
}

export function StreamPlayerProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [player, setPlayer] = useState<Player | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const watchStream = useCallback(
    (channel: StreamChannel, mode: Mode = "theater") => {
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const node = streamplaceNodeOrigin(channel.node ?? HOSTED_STREAMPLACE);
      setPlayer({ channel: { ...channel, node }, mode, pathname });
    },
    [pathname],
  );
  const controls = useMemo(() => ({ watchStream }), [watchStream]);
  if (player && player.pathname !== pathname)
    setPlayer({ ...player, pathname, mode: "mini" });

  return (
    <StreamPlayerContext.Provider value={controls}>
      {children}
      {player && (
        <StreamViewer
          key={JSON.stringify([
            player.channel.node,
            player.channel.did ?? player.channel.handle,
          ])}
          channel={player.channel}
          mini={player.mode === "mini"}
          onToggleMini={() =>
            setPlayer({
              ...player,
              mode: player.mode === "mini" ? "theater" : "mini",
            })
          }
          onClose={() => {
            setPlayer(null);
            if (opener.current?.isConnected)
              opener.current.focus({ preventScroll: true });
          }}
        />
      )}
    </StreamPlayerContext.Provider>
  );
}
