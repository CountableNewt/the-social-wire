import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const OPENAPI_PATH = join(import.meta.dir, "../openapi.yaml");
import { registeredGoRoutes } from "./helpers/goRoutes";

function extractOpenAPIPaths(yaml: string): string[] {
  const paths: string[] = [];
  for (const line of yaml.split("\n")) {
    const match = line.match(/^  (\/[^\s:]+):/);
    if (match) paths.push(match[1]!);
  }
  return paths;
}

describe("OpenAPI route drift", () => {
  it("documents partial private feed pages and continuations", () => {
    const path = "/v1/appview/feed";
    expect(registeredGoRoutes().has("GET /xrpc/app.thesocialwire.appview.getFeed")).toBe(true);
    expect(registeredGoRoutes().has(`GET ${path}`)).toBe(true);
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    const headers = document.paths[path].get.responses["200"].headers;
    const bruno = readFileSync(join(import.meta.dir, "../../../services/appview/bruno/XRPC/app.thesocialwire.appview.getFeed.bru"), "utf8");
    for (const name of ["X-AppView-Private-RSS-Partial", "X-AppView-Private-RSS-More"]) {
      expect(headers[name].schema.type).toBe("boolean");
      expect(bruno).toContain(name);
    }
  });

  it("documents authenticated Space migration credentials and the private projection location", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    for (const name of ["beginSpaceReadState", "confirmSpaceReadState"]) {
      const nsid = `app.thesocialwire.appview.${name}`;
      const operation = document.paths[`/xrpc/${nsid}`].post;
      expect(registeredGoRoutes().has(`POST /xrpc/${nsid}`)).toBe(true);
      expect(operation.security).toEqual([{ ATProtoOAuthDPoP: [] }]);
      const input = operation.requestBody.content["application/json"].schema;
      expect(input.required).toEqual(["delegationToken"]);
      expect(input.properties.delegationToken).toMatchObject({ type: "string", maxLength: 32768, writeOnly: true });
      const output = operation.responses["200"].content["application/json"].schema;
      expect(output.properties.storage.enum).toEqual(["space"]);
      expect(output.properties.spaceUri.maxLength).toBe(4096);
      for (const code of ["400", "401", "409", "502"]) expect(operation.responses[code]).toBeDefined();
      const bruno = readFileSync(join(import.meta.dir, `../../../services/appview/bruno/XRPC/${nsid}.bru`), "utf8");
      expect(bruno).toContain(`{{baseUrl}}/xrpc/${nsid}`);
      expect(bruno).toContain("DPoP:");
      expect(bruno).toContain('"delegationToken": "{{spaceDelegationToken}}"');
    }
  });

  it("keeps the authenticated admission probe protected and independent of reader data", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    const operation = document.paths["/v1/auth/session"].get;
    expect(registeredGoRoutes().has("GET /v1/auth/session")).toBe(true);
    expect(operation.security).toEqual([{ ATProtoOAuthDPoP: [] }]);
    expect(operation.responses["401"].$ref).toBe("#/components/responses/Unauthorized");
    expect(operation.responses["200"].content["application/json"].schema.$ref).toBe("#/components/schemas/AuthenticatedSession");
    expect(document.components.schemas.AuthenticatedSession).toMatchObject({ additionalProperties: false, required: ["did"], properties: { did: { type: "string" } } });
    const bruno = readFileSync(join(import.meta.dir, "../../../services/appview/bruno/AppView/Get Authenticated Session.bru"), "utf8");
    expect(bruno).toContain("{{baseUrl}}/v1/auth/session");
    expect(bruno).toContain("DPoP:");
  });

  it("documents the composer link preview as an uncached authenticated XRPC query aligned with its lexicon", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    const nsid = "app.thesocialwire.publication.getLinkPreview";
    expect(registeredGoRoutes().has(`GET /xrpc/${nsid}`)).toBe(true);
    const operation = document.paths[`/xrpc/${nsid}`].get;
    expect(operation.security).toEqual([{ ATProtoOAuthDPoP: [] }]);
    const ok = operation.responses["200"];
    expect(ok.headers["Cache-Control"].schema.const).toBe("private, no-store");
    const schema = ok.content["application/json"].schema;
    const lexicon = JSON.parse(readFileSync(join(import.meta.dir, `../../lexicons/app/thesocialwire/publication/getLinkPreview.json`), "utf8"));
    const output = lexicon.defs.main.output.schema;
    expect(schema.required).toEqual(output.required);
    expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(output.properties).sort());
    for (const code of ["400", "401", "404", "502"]) expect(operation.responses[code]).toBeDefined();
    const bruno = readFileSync(join(import.meta.dir, `../../../services/appview/bruno/XRPC/${nsid}.bru`), "utf8");
    expect(bruno).toContain(`{{baseUrl}}/xrpc/${nsid}`);
    expect(bruno).toContain("DPoP:");
  });

  it("documents authenticated DASL Web Tile XRPC queries aligned with lexicons and Bruno requests", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    const tileNsid = "app.thesocialwire.tile.getTile";
    expect(registeredGoRoutes().has(`GET /xrpc/${tileNsid}`)).toBe(true);
    const tileOp = document.paths[`/xrpc/${tileNsid}`].get;
    expect(tileOp.security).toEqual([{ ATProtoOAuthDPoP: [] }]);
    const tileLexicon = JSON.parse(readFileSync(join(import.meta.dir, "../../lexicons/app/thesocialwire/tile/getTile.json"), "utf8"));
    const tileSchema = tileOp.responses["200"].content["application/json"].schema;
    expect(tileSchema.required).toEqual(tileLexicon.defs.main.output.schema.required);
    expect(Object.keys(tileSchema.properties).sort()).toEqual(Object.keys(tileLexicon.defs.main.output.schema.properties).sort());
    for (const code of ["400", "401", "404", "422", "502"]) expect(tileOp.responses[code]).toBeDefined();
    const tileBruno = readFileSync(join(import.meta.dir, `../../../services/appview/bruno/XRPC/${tileNsid}.bru`), "utf8");
    expect(tileBruno).toContain(`{{baseUrl}}/xrpc/${tileNsid}`);
    expect(tileBruno).toContain("DPoP:");

    const resNsid = "app.thesocialwire.tile.getTileResource";
    expect(registeredGoRoutes().has(`GET /xrpc/${resNsid}`)).toBe(true);
    const resOp = document.paths[`/xrpc/${resNsid}`].get;
    expect(resOp.security).toEqual([{ ATProtoOAuthDPoP: [] }]);
    expect(resOp.responses["200"].headers["X-Content-Type-Options"].schema.const).toBe("nosniff");
    for (const code of ["400", "401", "404", "422", "428", "502"]) expect(resOp.responses[code]).toBeDefined();
    const resBruno = readFileSync(join(import.meta.dir, `../../../services/appview/bruno/XRPC/${resNsid}.bru`), "utf8");
    expect(resBruno).toContain(`{{baseUrl}}/xrpc/${resNsid}`);
    expect(resBruno).toContain("DPoP:");

    const listNsid = "app.thesocialwire.tile.listTiles";
    expect(registeredGoRoutes().has(`GET /xrpc/${listNsid}`)).toBe(true);
    const listOp = document.paths[`/xrpc/${listNsid}`].get;
    expect(listOp.security).toEqual([{ ATProtoOAuthDPoP: [] }]);
    const listLexicon = JSON.parse(readFileSync(join(import.meta.dir, "../../lexicons/app/thesocialwire/tile/listTiles.json"), "utf8"));
    const listSchema = listOp.responses["200"].content["application/json"].schema;
    expect(listSchema.required).toEqual(listLexicon.defs.main.output.schema.required);
    for (const code of ["400", "401", "502"]) expect(listOp.responses[code]).toBeDefined();
    const listBruno = readFileSync(join(import.meta.dir, `../../../services/appview/bruno/XRPC/${listNsid}.bru`), "utf8");
    expect(listBruno).toContain(`{{baseUrl}}/xrpc/${listNsid}`);
    expect(listBruno).toContain("DPoP:");
  });

  it("keeps publisher content labels optional and aligned across reader and preview contracts", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    const labels = document.components.schemas.ArticleContentLabels;
    expect(labels).toEqual(expect.objectContaining({ type: "array", maxItems: 2, uniqueItems: true }));
    expect(labels.items).toEqual({ type: "string", enum: ["ai-generated", "sexual"] });
    const schemas = [document.components.schemas.EntryListItem, document.components.schemas.EntryDetail,
      document.paths["/v1/publications/article-embed"].get.responses["200"].content["application/json"].schema];
    for (const schema of schemas) {
      expect(schema.properties.contentLabels).toEqual({ $ref: "#/components/schemas/ArticleContentLabels" });
      expect(schema.required).not.toContain("contentLabels");
    }
    const lexicon = JSON.parse(readFileSync(join(import.meta.dir, "../../lexicons/app/thesocialwire/publication/getArticleEmbed.json"), "utf8"));
    const output = lexicon.defs.main.output.schema;
    expect(output.required).not.toContain("contentLabels");
    expect(output.properties.contentLabels).toEqual(expect.objectContaining({ type: "array", maxLength: 2 }));
    expect(output.properties.contentLabels.items.knownValues).toEqual(labels.items.enum);
    expect(output.required).not.toContain("theme");
    expect(output.properties.theme).toEqual(expect.objectContaining({ type: "ref", ref: "#articleTheme" }));
    expect(document.paths["/v1/publications/article-embed"].get.responses["200"].content["application/json"].schema.properties.theme).toEqual({
      $ref: "#/components/schemas/ArticleEmbedTheme",
    });
    expect(Object.keys(document.components.schemas.ArticleEmbedTheme.properties).sort()).toEqual(
      Object.keys(lexicon.defs.articleTheme.properties).sort()
    );
  });

  it("documents reconciled RSS source failures without treating enrollment as successful", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
      paths: Record<string, { post: { responses: Record<string, { content?: Record<string, { schema: { $ref: string } }> }> } }>;
      components: { schemas: Record<string, { allOf: Array<{ properties?: Record<string, unknown> }> }> };
    };
    const enrollment = document.paths["/v1/appview/enroll"]!.post.responses;
    expect(enrollment["503"]?.content?.["application/json"]?.schema.$ref).toBe("#/components/schemas/AppViewEnrollmentError");
    const details = document.components.schemas.AppViewEnrollmentError!.allOf[1]!.properties!;
    expect(details.articlesUpdated).toEqual(expect.objectContaining({ type: "boolean", enum: [true] }));
    expect(details.sourceFailures).toEqual(expect.objectContaining({ type: "array" }));
    expect(details.unavailablePublicationIds).toEqual(expect.objectContaining({ type: "array", uniqueItems: true }));
  });

  it("keeps documented methods and paths aligned with Go registrations in both directions", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const documented = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item).filter(method => ["get", "post", "put", "patch", "delete"].includes(method))
        .map(method => `${method.toUpperCase()} ${path}`));
    // Canonical XRPC adapters inherit their REST compatibility contract via
    // the authoritative transport manifest rather than duplicating schemas.
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, "../endpoint-manifest.json"), "utf8")) as {
      entries: { classification: string; xrpcNsid?: string }[];
    };
    for (const entry of manifest.entries) {
      if (entry.classification !== "xrpc-migration" || !entry.xrpcNsid) continue;
      const method = /\.(get|list|search)(?:[A-Z]|$)/.test(entry.xrpcNsid) ? "GET" : "POST";
      documented.push(`${method} /xrpc/${entry.xrpcNsid}`);
    }
    const registered = registeredGoRoutes();
    for (const route of documented) expect(registered.has(route), `unregistered contract: ${route}`).toBe(true);
    for (const route of registered) expect(documented, `undocumented Go route: ${route}`).toContain(route);
  });

  it("documents Semble ownership, pagination, and partial record-link contracts", () => {
    const document = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as {
      paths: Record<string, Record<string, any>>;
      components: { schemas: Record<string, any> };
    };
    const schemas = document.components.schemas;

    expect(document.paths["/v1/semble/collections"].get.responses["403"]).toBeDefined();
    expect(document.paths["/v1/semble/collection"].get.responses["404"]).toBeDefined();
    for (const path of [
      "/v1/semble/collections",
      "/v1/semble/collection",
      "/v1/semble/connections",
    ]) {
      expect(document.paths[path].get.responses["502"], path).toBeDefined();
      expect(document.paths[path].get.parameters.some((item: any) => item.name === "cursor"), path)
        .toBe(true);
    }

    expect(schemas.SembleCollection.required).toEqual(["uri", "name", "cardCount"]);
    expect(schemas.SembleCollectionPage.required).toEqual([
      "collection",
      "items",
      "membershipComplete",
      "recordLinksComplete",
    ]);
    expect(schemas.SembleCollectionItem.required).toContain("membership");
    expect(schemas.SembleCollectionItem.required).toContain("unlinkAvailable");
    expect(schemas.SembleNote.required).toContain("uri");
    expect(schemas.SembleNote.properties.uri.type).toEqual(["string", "null"]);
    expect(schemas.SembleConnection.required).toContain("uri");
    expect(schemas.SembleConnection.properties.uri.type).toEqual(["string", "null"]);
    expect(schemas.SembleConnectionsPage.required).toContain("recordLinksComplete");
  });


});


describe("L@tr bookmark state transport compatibility", () => {
  it("documents and exercises the protected PATCH alias alongside canonical POST", () => {
    const yaml = readFileSync(OPENAPI_PATH, "utf8");
    const block = yaml.split("  /xrpc/link.latr.bookmarks.setState:\n")[1]?.split("\n  /xrpc/")[0] ?? "";
    expect(block).toContain("    post:");
    expect(block).toContain("    patch:");
    expect(block).toContain("operationId: setLatrBookmarkStatePatchCompatibility");
    expect(block.match(/responses:\n[\s\S]*?401/g)).toHaveLength(2);
    const routes = registeredGoRoutes();
    expect(routes.has("PATCH /xrpc/link.latr.bookmarks.setState")).toBe(true);
    expect(routes.has("POST /xrpc/link.latr.bookmarks.setState")).toBe(true);
    const bruno = readFileSync(join(import.meta.dir, "../../../services/appview/bruno/Latr/Set Bookmark State PATCH Compatibility.bru"), "utf8");
    expect(bruno).toContain("patch {");
    expect(bruno).toContain("X-Latr-Gateway-DPoP:");
  });
});

describe("Standard Reader list interoperability", () => {
  it("returns resolved creator identity independently of public list membership", () => {
    const spec = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    const schema = spec.components.schemas.StandardReaderListsResponse;
    expect(schema.properties.creatorDid.type).toBe("string");
    expect(schema.required).not.toContain("creatorDid");
    expect(spec.paths["/v1/lists/search"].get.responses["200"].content["application/json"].schema.$ref)
      .toBe("#/components/schemas/StandardReaderListsResponse");
  });
  it("documents creator lookup, canonical resolution, feed scope, and opt-in bootstrap", () => {
    const spec = Bun.YAML.parse(readFileSync(OPENAPI_PATH, "utf8")) as any;
    expect(spec.paths["/v1/lists/search"].get.parameters[0].name).toBe("creator");
    expect(spec.paths["/v1/lists/resolve"].post.requestBody.content["application/json"].schema.required).toEqual(["input"]);
    expect(spec.paths["/v1/appview/feed"].get.parameters.find((p: any) => p.name === "kind").schema.enum).toContain("list");
    expect(spec.paths["/v1/appview/bootstrap-stream"].get.parameters.find((p: any) => p.name === "includeLists").schema.default).toBe(false);
    for (const service of ["appview"]) {
      for (const name of ["Get Lists", "Search Creator Lists", "Resolve List", "Refresh Lists"]) {
        expect(readFileSync(join(import.meta.dir, `../../../services/${service}/bruno/Lists/${name}.bru`), "utf8")).toContain("DPoP:");
      }
    }
  });
});
