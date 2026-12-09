import { hashKey } from "@tanstack/react-query";
import { interpretLabelValueDefinition, type ComAtprotoLabelDefs, type InterpretedLabelValueDefinition } from "@atproto/api";
import type { PersistedClient } from "@tanstack/react-query-persist-client";
import type { BlueskySocialCatalog } from "./blueskySocialClient";
import { socialModerationScope } from "./socialQueryScope";

type PersistedQuery = PersistedClient["clientState"]["queries"][number];

function isSocialCatalogQuery(query: PersistedQuery): boolean {
  return query.queryKey[0] === "blueskySocial" && query.queryKey[2] === "catalog";
}

/** Keep only the labeler-published fields; the SDK derives the rest on restore. */
function rawLabelValueDefinition(definition: InterpretedLabelValueDefinition): ComAtprotoLabelDefs.LabelValueDefinition {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { definedBy, configurable, flags, behaviors, ...raw } = definition;
  return raw;
}

function mapLabelDefinitions(
  catalog: BlueskySocialCatalog,
  map: (definition: InterpretedLabelValueDefinition, labeler: string) => InterpretedLabelValueDefinition | ComAtprotoLabelDefs.LabelValueDefinition,
): BlueskySocialCatalog {
  const labelDefs = catalog.moderation.labelDefs;
  if (!labelDefs) return catalog;
  return { ...catalog, moderation: { ...catalog.moderation, labelDefs: Object.fromEntries(
    Object.entries(labelDefs).map(([labeler, definitions]) => [labeler, definitions.map(definition => map(definition, labeler))]),
  ) as typeof labelDefs } };
}

function mapCatalogQuery(query: PersistedQuery, map: (catalog: BlueskySocialCatalog) => BlueskySocialCatalog): PersistedQuery {
  const catalog = query.state.data as BlueskySocialCatalog | undefined;
  return catalog?.moderation ? { ...query, state: { ...query.state, data: map(catalog) } } : query;
}

/**
 * Store moderation catalogs apart from the frequently rewritten query snapshot.
 * Label definitions can reach megabytes, but only change with the viewer's
 * labelers or settings, so the version identifies when they must be rewritten.
 */
export function splitSocialCatalogs(client: PersistedClient) {
  const catalogs = client.clientState.queries.filter(isSocialCatalogQuery);
  return {
    client: { ...client, clientState: { ...client.clientState, queries: client.clientState.queries.filter(query => !isSocialCatalogQuery(query)) } },
    version: catalogs.flatMap(query => {
      const catalog = query.state.data as BlueskySocialCatalog | undefined;
      return [hashKey(query.queryKey), socialModerationScope(catalog?.moderation), hashKey([catalog?.feeds, catalog?.metadataError])];
    }),
    value: () => catalogs.map(query => mapCatalogQuery(query, catalog => mapLabelDefinitions(catalog, rawLabelValueDefinition))),
  };
}

/** Restore separately stored catalogs, deriving full label definitions again. */
export function joinSocialCatalogs(client: PersistedClient, value: unknown): PersistedClient {
  if (!Array.isArray(value)) return client;
  const catalogs = (value as PersistedQuery[]).filter(isSocialCatalogQuery).map(query => mapCatalogQuery(query, catalog =>
    mapLabelDefinitions(catalog, (definition, labeler) => interpretLabelValueDefinition(rawLabelValueDefinition(definition), labeler))));
  return { ...client, clientState: { ...client.clientState, queries: [
    ...client.clientState.queries.filter(query => !isSocialCatalogQuery(query)),
    ...catalogs,
  ] } };
}
