import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import * as appEnv from "@/lib/appEnv";
import * as NextImage from "next/image";
import type { ImageProps } from "next/image";

describe("AppSidebarBrandHeader", () => {
  let restoreImageSpy: (() => void) | undefined;

  beforeEach(() => {
    const imageFixture = (({ alt, className, src }: ImageProps) => (
      // eslint-disable-next-line @next/next/no-img-element -- scoped test double for next/image.
      <img alt={alt} className={className} src={typeof src === "string" ? src : undefined} />
    )) as typeof NextImage.default;
    const imageSpy = spyOn(NextImage, "default").mockImplementation(imageFixture);
    restoreImageSpy = () => imageSpy.mockRestore();
  });

  afterEach(() => {
    cleanup();
    restoreImageSpy?.();
    restoreImageSpy = undefined;
  });

  for (const env of ["dev", "prod", "local", "test"]) {
    it(`shows the sidebar version only in dev (environment ${env})`, async () => {
      const { AppSidebarBrandHeader } = await import("@/components/AppSidebar/AppSidebarBrandHeader");
      const { version } = await import("../../package.json");
      const environment = spyOn(appEnv, "getAppEnv").mockReturnValue(env);
      try {
        render(<AppSidebarBrandHeader />);
        expect(Boolean(screen.queryByText(`v${version}`))).toBe(env === "dev");
      } finally {
        environment.mockRestore();
      }
    });
  }

  it("places the logo and unclipped title on one row without status badges or actions", async () => {
    const { AppSidebarBrandHeader } = await import(
      "@/components/AppSidebar/AppSidebarBrandHeader"
    );
    const { container } = render(<AppSidebarBrandHeader />);

    const logo = container.querySelector("img");
    const darkLogo = container.querySelector('img[src="/icons/social-wire-icon-dark-192.png"]');
    expect(logo?.getAttribute("src")).toBe("/icons/social-wire-icon-light-192.png");
    expect(logo?.className).toContain("dark:hidden");
    expect(darkLogo?.className).toContain("dark:block");
    expect(darkLogo?.getAttribute("alt")).toBe("");
    const title = screen.getByText("The Social Wire");

    expect(logo?.parentElement?.className).toContain("gap-x-1.5");
    expect(logo?.className).toContain("row-start-1");
    expect(title.className).toContain("whitespace-nowrap");
    expect(title.className).not.toContain("truncate");
    expect(screen.queryByText("Beta")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
