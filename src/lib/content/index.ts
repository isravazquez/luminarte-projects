import { env } from "cloudflare:workers";
import { readPublishedProposal } from "./d1";
import type { Proposal } from "./types";

export type { Proposal } from "./types";

// null significa que no hay publicación para ese slug; los fallos de lectura se propagan.
export function getPublishedProposal(slug: string): Promise<Proposal | null> {
  return readPublishedProposal(env.DB, slug, env.MEDIA_ORIGIN);
}
