export const terminologyChoices = {
  post: ["Post", "Poast", "Skeet"],
  follower: ["Follower", "oomf"],
  mutual: ["Mutual", "moot"],
} as const;

export type SocialTerminology = {
  [Key in keyof typeof terminologyChoices]: (typeof terminologyChoices)[Key][number];
};

export function socialTerminology(value?: unknown): SocialTerminology {
  const input = value && typeof value === "object" ? value : {};
  return {
    post: terminologyChoices.post.find(term => "post" in input && input.post === term) ?? "Post",
    follower: terminologyChoices.follower.find(term => "follower" in input && input.follower === term) ?? "Follower",
    mutual: terminologyChoices.mutual.find(term => "mutual" in input && input.mutual === term) ?? "Mutual",
  };
}

export function socialTerms(choices: SocialTerminology) {
  return { ...choices, posts: choices.post + "s", followers: choices.follower + "s", mutuals: choices.mutual + "s" };
}
