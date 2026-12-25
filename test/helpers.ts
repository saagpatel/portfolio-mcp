import { readingGraph } from "../src/graph";
import { type GraphDoc, readingLinks } from "../src/links";
import type { createReading } from "../src/reading";

/** The graph over made-up or real documents (the Worker reads a baked one). */
export function buildReadingGraph(docs: readonly GraphDoc[], site: string) {
	const { points, links } = readingLinks(docs, site);
	return readingGraph(points, links);
}

/** A piece that no link joins to the others, taken from the corpus itself. */
export function standsAlone(reading: ReturnType<typeof createReading>): string {
	const view = reading.mapView();
	const id = "islands" in view ? view.islands[0] : undefined;
	if (id === undefined) throw new Error("no piece stands alone");
	return id;
}
