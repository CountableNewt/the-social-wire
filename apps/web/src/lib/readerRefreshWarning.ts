import { PublicationSourceRefreshError } from "@/lib/publicationSourceRefreshError";

/** Only emitted after the final article read has succeeded. */
export class ReaderRefreshWarning extends Error {
  constructor(
    readonly statusMessage: string,
    message: string,
    options?: ErrorOptions,
    readonly publisherWarning?: PublicationSourceRefreshError,
  ) {
    super(message, options);
    this.name = "ReaderRefreshWarning";
  }
}
