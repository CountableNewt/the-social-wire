import { Globe, Network, Trophy, ChartNoAxesCombined } from "lucide-react";

export const articleTopics = [
  { id: "wire", label: "The Wire", icon: Globe },
  { id: "circle", label: "Your Circle", icon: Network },
  { id: "sports", label: "Sports", icon: Trophy },
  { id: "finance", label: "Finance", icon: ChartNoAxesCombined },
] as const;

export function selectedTopic(id: string | null) {
  return articleTopics.find(topic => topic.id === id) ?? articleTopics[0];
}

type TopicId = (typeof articleTopics)[number]["id"];
export type TopicNavigation = {
  items?: readonly (typeof articleTopics)[number][];
  active: TopicId | null;
  open: (id: TopicId) => void;
};
