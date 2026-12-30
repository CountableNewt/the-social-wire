import { type NextRequest, NextResponse } from "next/server";

/** Cover direct requests, nested routes, and client navigation to Tools. */
export function proxy(request: NextRequest) {
  const section = request.nextUrl.pathname.split("/")[1];
  const allowedMediaPaths = ["/media/streams", "/media/minis"];
  if (section === "media" && !allowedMediaPaths.includes(request.nextUrl.pathname)) {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/media/:path*"],
};
