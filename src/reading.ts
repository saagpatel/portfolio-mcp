// The reading tools as pure functions over the baked corpus: find_reading_path
// and the data behind show_reading_map. The graph only knows links Saagar
// wrote in the text; every step carries the sentence that holds the link.

import {
	components,
	farthestPair,
	findReadingPath,
	hub,
	islands,
	neighbours,
	reachability,
	readingGraph,
} from "./graph";
import { layoutPoints, MAP_MAIN_HEIGHT, MAP_WIDTH, mapHeight } from "./layout";
import {
	links as bakedLinks,
	points as bakedPoints,
} from "./reading.generated";
import type {
	Corpus,
	ReadingMapPoint,
	ReadingMapView,
	ReadingPoint,
} from "./types";

/** Said by both tools, so no reader takes the map for the whole picture. */
export const READING_NOTE =
	"This map shows only the links Saagar wrote in the text of each piece. " +
	'The site also shows an "Adjacent reading" block on each essay and note, ' +
	"picked by word similarity; those suggestions are not links and are not " +
	"part of this map.";

export type PathRef = { id: string; title: string; url: string };

export type ReadingStepOut = {
	step: number;
	direction: "forward" | "backward";
	/** Plain words: "A links to B" or "A is linked from B". */
	relation: string;
	from: PathRef;
	to: PathRef;
	/** The sentence, as written, that holds the link (Markdown markers removed). */
	sentence: string;
	/** The piece the sentence is from. */
	sentence_in: PathRef;
};

export type ReadingPathOut =
	| {
			found: true;
			from: PathRef;
			to: PathRef;
			length: number;
			steps: ReadingStepOut[];
			note: string;
	  }
	| { found: false; from: PathRef; to: PathRef; message: string; note: string }
	| { error: string };

export function createReading(corpus: Corpus) {
	let cache: ReturnType<typeof build> | undefined;

	function build() {
		const graph = readingGraph(bakedPoints, bakedLinks); // baked, see scripts/build-reading.mjs
		const byId = new Map(graph.points.map((p) => [p.id, p]));
		return { ...graph, byId, positions: layoutPoints(graph.core) };
	}
	const get = () => {
		cache ??= build();
		return cache;
	};

	const ref = (p: ReadingPoint): PathRef => ({
		id: p.id,
		title: p.title,
		url: p.url,
	});

	/** A helpful error for an id that is not a point of the map. */
	function unknown(id: string): { error: string } {
		const { points } = get();
		// "/writing/x" and a full page address point at the same id.
		const q = id
			.trim()
			.toLowerCase()
			.replace(/^(https?:\/\/[^/]+)?\/+/, "");
		const shown = id.length > 100 ? `${id.slice(0, 99)}…` : id;
		if (Object.hasOwn(corpus.documents, id)) {
			return {
				error:
					`"${id}" exists but is not part of the reading map, which covers the essays, ` +
					"the field notes and the numbered book chapters (not the preface, afterword, " +
					"colophon, list pages or About). Call list_corpus with type essay, note or chapter.",
			};
		}
		const close =
			q.length >= 3
				? points
						.filter(
							(p) =>
								p.id.toLowerCase().includes(q) ||
								p.title.toLowerCase().includes(q),
						)
						.slice(0, 5)
						.map((p) => p.id)
				: [];
		const hint = close.length ? ` Did you mean ${close.join(", ")}?` : "";
		return {
			error: `No document with id "${shown}" in the reading map.${hint} Call list_corpus to see available ids, e.g. "writing/the-handoff".`,
		};
	}

	function findPath(from: string, to: string): ReadingPathOut {
		const g = get();
		const a = g.byId.get(from);
		if (!a) return unknown(from);
		const b = g.byId.get(to);
		if (!b) return unknown(to);
		if (a.id === b.id) {
			return {
				error: "Pick two different documents: from and to are the same.",
			};
		}
		const result = findReadingPath(g.links, g.core, a.id, b.id);
		if (!result.found) {
			return {
				found: false,
				from: ref(a),
				to: ref(b),
				message:
					`No path: "${a.title}" and "${b.title}" are not joined by links ` +
					"Saagar wrote, in either direction.",
				note: READING_NOTE,
			};
		}
		const steps = result.steps.map((s, i): ReadingStepOut => {
			const x = g.byId.get(s.from) as ReadingPoint;
			const y = g.byId.get(s.to) as ReadingPoint;
			const holder = g.byId.get(s.sentenceIn) as ReadingPoint;
			return {
				step: i + 1,
				direction: s.direction,
				relation:
					s.direction === "forward"
						? `"${x.title}" links to "${y.title}"`
						: `"${x.title}" is linked from "${y.title}"`,
				from: ref(x),
				to: ref(y),
				sentence: s.sentence,
				sentence_in: ref(holder),
			};
		});
		return {
			found: true,
			from: ref(a),
			to: ref(b),
			length: steps.length,
			steps,
			note: READING_NOTE,
		};
	}

	function mapView(
		from?: string,
		to?: string,
	): ReadingMapView | { error: string } {
		const g = get();
		const a = from === undefined ? undefined : g.byId.get(from);
		if (from !== undefined && !a) return unknown(from);
		const b = to === undefined ? undefined : g.byId.get(to);
		if (to !== undefined && !b) return unknown(to);
		if (a && b && a.id === b.id) {
			return {
				error: "Pick two different documents: from and to are the same.",
			};
		}

		const groups = components(g.core);
		const main = (groups[0] ?? []).slice();
		let start: string | undefined = a?.id;
		let end: string | undefined = b?.id;
		if (!start && !end) {
			[start, end] = farthestPair(g.core, main) ?? [undefined, undefined];
		} else if (start && !end) {
			const own = groups.find((grp) => grp.includes(start as string)) ?? [];
			end =
				own.length > 1
					? farthestFrom(start, own)
					: main.find((id) => id !== start);
		} else if (end && !start) {
			const own = groups.find((grp) => grp.includes(end as string)) ?? [];
			start =
				own.length > 1 ? farthestFrom(end, own) : main.find((id) => id !== end);
		}

		function farthestFrom(origin: string, group: string[]): string | undefined {
			let best: string | undefined;
			let bestDistance = 0;
			for (const other of group) {
				if (other === origin) continue;
				const r = findReadingPath(g.links, g.core, origin, other);
				if (r.found && r.steps.length > bestDistance) {
					bestDistance = r.steps.length;
					best = other;
				}
			}
			return best;
		}

		const lone = new Set(islands(g.core));
		const points: ReadingMapPoint[] = g.points.map((p) => {
			const pos = g.positions.get(p.id) ?? { x: 0, y: 0 };
			return {
				...p,
				x: pos.x,
				y: pos.y,
				links: neighbours(g.core, p.id).length,
				island: lone.has(p.id),
			};
		});
		const essays = g.points.filter((p) => p.type === "essay").map((p) => p.id);
		const pairs = reachability(g.core, essays);
		const top = hub(g.core, essays);
		const topPoint = top ? g.byId.get(top.id) : undefined;
		return {
			view: "reading-map",
			note: READING_NOTE,
			counts: {
				points: g.points.length,
				links: g.links.length,
				islands: lone.size,
				essays: essays.length,
				notes: g.points.filter((p) => p.type === "note").length,
				chapters: g.points.filter((p) => p.type === "chapter").length,
				essay_pairs: pairs.pairs,
				essay_pairs_joined: pairs.joinedEitherWay,
			},
			frame: {
				width: MAP_WIDTH,
				height: mapHeight(lone.size),
				main_height: MAP_MAIN_HEIGHT,
			},
			points,
			links: g.links,
			islands: [...lone].sort(),
			hub:
				top && topPoint
					? { id: top.id, title: topPoint.title, cuts_off: top.cutsOff }
					: null,
			from: start ?? "",
			to: end ?? "",
		};
	}

	return { findPath, mapView };
}
