import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { getImageProps, type StaticImageData } from "next/image";
import ts from "typescript";

const root = path.resolve(import.meta.dir, "../..");
const files = ["src/app/page.tsx", "src/app/(auth)/login/page.tsx", "src/components/AppSidebar/AppSidebarBrandHeader.tsx"];

describe("branding images on Vercel Services", () => {
  it("serves all five branding images from existing original assets without optimizer URLs", () => {
    let images = 0;
    for (const file of files) {
      const source = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const importedImages = new Map<string, StaticImageData>();
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
        const name = statement.importClause?.name?.text;
        const specifier = statement.moduleSpecifier.text;
        if (!name || !specifier.endsWith(".png")) continue;
        const filename = specifier.startsWith("@/")
          ? path.join(root, "src", specifier.slice(2))
          : path.resolve(root, path.dirname(file), specifier);
        expect(existsSync(filename)).toBe(true);
        const png = readFileSync(filename);
        expect(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
        // Model Next's emitted StaticImageData with the actual imported PNG dimensions.
        importedImages.set(name, {
          src: `/_next/static/media/${path.basename(filename, ".png")}.fixture.png`,
          width: png.readUInt32BE(16),
          height: png.readUInt32BE(20),
        });
      }
      const visit = (node: ts.Node) => {
        if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === "Image") {
          images++;
          const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
          const attr = (name: string) => attributes.find(a => a.name.getText(source) === name);
          const bypass = attr("unoptimized");
          expect(bypass).toBeDefined();
          expect(bypass?.initializer).toBeUndefined();
          const src = attr("src")?.initializer;
          let image: string | StaticImageData;
          if (src && ts.isStringLiteral(src)) {
            image = src.text;
            expect(existsSync(path.join(root, "public", image))).toBe(true);
          } else {
            expect(src && ts.isJsxExpression(src) && src.expression && ts.isIdentifier(src.expression)).toBe(true);
            const name = (src as ts.JsxExpression).expression!.getText(source);
            expect(importedImages.has(name)).toBe(true);
            image = importedImages.get(name)!;
          }
          const { props } = getImageProps({ src: image, alt: "", width: 640, height: 640, unoptimized: !!bypass });
          expect(props.src).toBe(typeof image === "string" ? image : image.src);
          expect(props.srcSet).toBeUndefined();
          expect(props.src).not.toContain("/_next/image");
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(images).toBe(5);
  });
});
