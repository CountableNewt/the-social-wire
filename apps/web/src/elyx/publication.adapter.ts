import type { PublicationChipModel } from "../components/shared/PublicationChip";

export function publication({
  name = "The Sunday Edition",
}: {
  name?: string;
} = {}): PublicationChipModel {
  return { name };
}
