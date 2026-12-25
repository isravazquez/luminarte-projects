import { env } from "cloudflare:workers";
import { readStrapiProposal } from "./strapi";
import type { Proposal } from "./types";

export type { Proposal } from "./types";

// null significa que no hay publicación para ese slug; los fallos de lectura se propagan.
export function getPublishedProposal(slug: string): Promise<Proposal | null> {
  return readStrapiProposal(env.FIXTURE_ORIGIN, slug);
}
