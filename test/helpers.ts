import { readingGraph } from "../src/graph";
import { type GraphDoc, readingLinks } from "../src/links";

/** The graph over made-up or real documents (the Worker reads a baked one). */
export function buildReadingGraph(docs: readonly GraphDoc[], site: string) {
	const { points, links } = readingLinks(docs, site);
	return readingGraph(points, links);
}
