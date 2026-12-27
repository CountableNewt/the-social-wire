# The Social Wire Designs

This Elyx project covers the Web and Apple clients of the same product. Keep shared tokens, components, and blocks here, and put client-specific screens under `screens/web/` or `screens/apple/`. The Web app’s reusable React controls can be placed from **Insert → Code**; the Apple app is SwiftUI and its screens are designed with Elyx layers.

## Web preview styles

From the repository root, with the Web workspace’s existing dependencies available, run:

```sh
bun apps/web/scripts/build-elyx-css.mjs
```

Run this on a fresh checkout and again after changes to `apps/web/src/app/globals.css`, the article typography stylesheet, or Tailwind classes in Web components. It generates the ignored `apps/web/src/elyx/dist/globals.css` used by `ElyxRoot.tsx` without running Next.js. The preview uses the product’s default system typography and the design’s light or dark appearance, not a signed-in user’s preferences.
