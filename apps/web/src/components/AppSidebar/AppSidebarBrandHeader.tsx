"use client";

import Image from "next/image";
import { version } from "../../../package.json";

import { getAppEnv } from "@/lib/appEnv";
import { SidebarHeader } from "@/components/ui/sidebar";

export function AppSidebarBrandHeader() {
  return (
    <SidebarHeader className="px-2 py-3">
      <div className="grid min-w-0 grid-cols-[1.5rem_auto_1fr] items-center gap-x-1.5">
        <Image
          unoptimized
          src="/icons/social-wire-icon-light-192.png"
          alt=""
          width={24}
          height={24}
          className="col-start-1 row-start-1 shrink-0 rounded dark:hidden"
        />
        <Image
          unoptimized
          src="/icons/social-wire-icon-dark-192.png"
          alt=""
          width={24}
          height={24}
          className="col-start-1 row-start-1 hidden shrink-0 rounded dark:block"
        />
        <span className="col-start-2 whitespace-nowrap text-[13px] font-bold leading-tight tracking-[-0.02em] text-sidebar-foreground">
          The Social Wire
        </span>
        {getAppEnv() === "dev" && (
          <span className="text-[11px] tabular-nums text-sidebar-foreground/65">
            v{version}
          </span>
        )}
      </div>
    </SidebarHeader>
  );
}
