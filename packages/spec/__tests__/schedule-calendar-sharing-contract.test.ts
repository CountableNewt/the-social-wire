import { describe, expect, it } from "bun:test";
import { Lexicons } from "@atproto/lexicon";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { registeredGoRoutes } from "./helpers/goRoutes";

const root = join(import.meta.dir, "../../..");
const nsid = "at.skej.schedule.share";
const path = `/xrpc/${nsid}`;
const lexicon = JSON.parse(readFileSync(join(root, "packages/lexicons/at/skej/schedule/share.json"), "utf8"));
const spec = Bun.YAML.parse(readFileSync(join(root, "packages/spec/openapi.yaml"), "utf8")) as any;

describe("operator calendar hold sharing contract", () => {
  it("registers an operator-authenticated procedure with owner-authorized sharing", () => {
    const operation = spec.paths[path].post;
    expect(registeredGoRoutes().has(`POST ${path}`)).toBe(true);
    expect(operation.security).toEqual([{ ATProtoOAuthDPoP: [] }]);
    expect(operation["x-lexicon"]).toBe("../lexicons/at/skej/schedule/share.json");
    const input = operation.requestBody.content["application/json"].schema;
    expect(input.required).toEqual(["scheduleUri"]);
    expect(Object.keys(input.properties)).toEqual(["scheduleUri", "calendarShareProof"]);
    expect(input.additionalProperties).toBe(false);
    expect(lexicon.defs.main.type).toBe("procedure");
    expect(lexicon.defs.main.input.schema.required).toEqual(input.required);
    expect(Object.keys(lexicon.defs.main.input.schema.properties)).toEqual(["scheduleUri", "calendarShareProof"]);
    expect(lexicon.defs.main.input.schema.properties.scheduleUri.format).toBe("at-uri");
    expect(() => new Lexicons([lexicon])).not.toThrow();
  });

  it("distinguishes delivered projections from durable pending delivery without changing canonical identity", () => {
    const operation = spec.paths[path].post;
    const schema = spec.components.schemas.ScheduleCalendarShareResult;
    for (const status of ["200", "202"]) {
      expect(operation.responses[status].content["application/json"].schema.$ref)
        .toBe("#/components/schemas/ScheduleCalendarShareResult");
    }
    const output = lexicon.defs.main.output.schema;
    expect(schema.required).toEqual(["scheduleUri", "operatorDid", "mirrorEventUri", "sharingStatus"]);
    expect(output.required).toEqual(schema.required);
    expect(output.properties.sharingStatus.enum).toEqual(schema.properties.sharingStatus.enum);
    expect(output.properties.mirrorEventUri.format).toBe("at-uri");
    expect(output.required).not.toContain("mirrorEventCid");
    expect(output.properties.mirrorEventCid.format).toBe("cid");
    for (const status of ["400", "401", "404", "409", "502"]) expect(operation.responses[status]).toBeDefined();
    expect(lexicon.defs.main.errors.map((error: { name: string }) => error.name)).toEqual([
      "InvalidRequest", "Unauthorized", "AccountNeedsReauth", "ScheduleNotFound", "InvalidCalendarEvent", "SchedulingUnavailable",
    ]);
  });

  it("provides a matching DPoP Bruno request and transport manifest entry", () => {
    const bruno = readFileSync(join(root, `services/appview/bruno/Scheduling/${nsid}.bru`), "utf8");
    expect(bruno).toContain(`{{baseUrl}}${path}`);
    expect(bruno).toContain("post {");
    expect(bruno).toContain("Authorization: DPoP {{accessToken}}");
    expect(bruno).toContain("DPoP: {{dpopProof}}");
    expect(bruno).toContain('"scheduleUri": "at://{{accountDid}}/at.skej.schedule/{{scheduleRkey}}"');
    expect(bruno).not.toContain('"operatorDid":');
    const manifest = JSON.parse(readFileSync(join(root, "packages/spec/endpoint-manifest.json"), "utf8"));
    expect(manifest.entries).toContainEqual({
      surface: "openapi", method: "POST", path, classification: "foreign-xrpc", xrpcNsid: nsid,
    });
  });
});
