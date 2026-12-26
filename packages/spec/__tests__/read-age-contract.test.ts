import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { registeredGoRoutes } from "./helpers/goRoutes";

const root = join(import.meta.dir, "../../..");
const document = Bun.YAML.parse(readFileSync(join(root, "packages/spec/openapi.yaml"), "utf8")) as {
  paths: Record<string, Record<string, any>>;
};

describe("calendar-day feed read contracts", () => {
  it("documents explicit time-zone queries and required cutoff mutations", () => {
    const query = document.paths["/xrpc/app.thesocialwire.appview.getReadAgeOptions"].get;
    expect(query.parameters.find((parameter: any) => parameter.name === "timeZone").required).toBe(true);
    const output = query.responses["200"].content["application/json"].schema;
    expect(output.required).toEqual(["referenceDay", "options"]);
    expect(output.properties.options.items.required).toEqual(["days", "before", "count"]);
    expect(output.properties.options.items.properties.days.minimum).toBe(1);
    expect(output.properties.options.items.properties.days.maximum).toBe(7);
    expect(output.properties.options.maxItems).toBe(7);

    const mutation = document.paths["/xrpc/app.thesocialwire.appview.markReadBefore"].post;
    expect(mutation.requestBody.content["application/json"].schema.required).toEqual(["scope", "before"]);
    const result = mutation.responses["200"].content["application/json"].schema;
    expect(result.required).toEqual(["marked", "entryIds", "readAt", "unreadCounts"]);
    expect(result.properties.unreadCounts.additionalProperties).toEqual({ type: "integer", minimum: 0 });
    expect(result.properties.unreadCounts.description).toContain("Missing publication keys mean unknown");
    expect(query.responses["404"]).toBeDefined();
    expect(mutation.responses["404"]).toBeDefined();
  });

  it("documents opt-in progressive snapshots and explicit stream completion", () => {
    const query = document.paths["/xrpc/app.thesocialwire.appview.getReadAgeOptions"].get;
    expect(query.description).toContain("Accept: application/x-ndjson");
    expect(query.description).toContain("seven calendar days or more");
    const stream = query.responses["200"].content["application/x-ndjson"].schema;
    expect(stream.type).toBe("string");
    for (const event of ["options", "done", "error"]) {
      expect(stream.description).toContain(`"type": "${event}"`);
    }
    expect(stream.description).toContain('"message"');
    expect(stream.description).toContain("replace earlier snapshots");
    expect(stream.description).toContain("without done");

    const lexicon = JSON.parse(readFileSync(join(root, "packages/lexicons/app/thesocialwire/appview/getReadAgeOptions.json"), "utf8"));
    const output = query.responses["200"].content["application/json"].schema;
    expect(output.properties.options.maxItems).toBe(lexicon.defs.main.output.schema.properties.options.maxLength);
    expect(output.properties.options.items.properties.days.maximum).toBe(lexicon.defs.option.properties.days.maximum);
  });

  it("keeps age-based calls separate from the existing mark-all contract", () => {
    const existing = document.paths["/v1/appview/mark-all-read"].post.requestBody.content["application/json"].schema;
    expect(existing.required).toEqual(["scope"]);
    expect(existing.properties.before).toBeUndefined();
    const routes = registeredGoRoutes();
    for (const [name, method] of [["getReadAgeOptions", "get"], ["markReadBefore", "post"]]) {
      const path = `/xrpc/app.thesocialwire.appview.${name}`;
      expect(routes.has(`${method.toUpperCase()} ${path}`)).toBe(true);
      for (const service of ["appview"]) {
        const bruno = readFileSync(join(root, `services/${service}/bruno/XRPC/app.thesocialwire.appview.${name}.bru`), "utf8");
        expect(bruno).toContain(`${method} {`);
        expect(bruno).toContain(path);
        expect(bruno).toContain("DPoP: {{dpopProof}}");
      }
    }
  });
});

it("keeps full-scope unread preparation opt-in and disallows age cutoffs", () => {
  const nsid = "app.thesocialwire.appview.prepareReadState";
  const path = `/xrpc/${nsid}`;
  expect(registeredGoRoutes().has(`POST ${path}`)).toBe(true);
  const operation = document.paths[path].post;
  const input = operation.requestBody.content["application/json"].schema;
  const output = operation.responses["200"].content["application/json"].schema;
  expect(input.required).toEqual(["scope"]);
  expect(input.properties.state.enum).toEqual(["read", "unread"]);
  expect(input.properties.state.default).toBe("read");
  expect(input.if).toEqual({ required: ["state"], properties: { state: { const: "unread" } } });
  expect(input.then.not.anyOf).toEqual(["before", "timeZone", "referenceDate"].map(field => ({ required: [field] })));
  expect(output.required).not.toContain("state");
  expect(output.properties.state.enum).toEqual(["unread"]);
  expect(output.if.required).toEqual(["state"]);
  expect(output.then.not.required).toEqual(["calendar"]);
  const lexicon = JSON.parse(readFileSync(join(root, "packages/lexicons/app/thesocialwire/appview/prepareReadState.json"), "utf8"));
  expect(lexicon.defs.main.input.schema.properties.state).toEqual(input.properties.state);
  expect(lexicon.defs.main.output.schema.properties.state).toEqual(output.properties.state);
  const scope = input.properties.scope;
  const lexiconScope = lexicon.defs.main.input.schema.properties.scope;
  expect(scope.properties.kind.enum).toEqual(lexiconScope.properties.kind.knownValues);
  expect(input.else.properties.scope.properties.kind.not.const).toBe("publications");
  expect(scope.if.properties.kind.const).toBe("publications");
  expect(scope.then.required).toEqual(["publicationIds"]);
  expect(scope.properties.publicationIds.maxItems).toBe(5000);
  expect(lexiconScope.properties.publicationIds.maxLength).toBe(scope.properties.publicationIds.maxItems);
  const bruno = readFileSync(join(root, `services/appview/bruno/XRPC/${nsid}.bru`), "utf8");
  expect(bruno).toContain(path);
  expect(bruno).toContain('"state": "unread"');
});
