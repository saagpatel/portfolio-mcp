// The reading graph: the links among the points (see links.ts), indexed in both
// directions, with paths, islands and cut points. Pure: no I/O, no SDK, no DOM.
//
// A path may walk a link backwards ("linked from"), because most links point
// from newer pieces to older ones and a forward-only walk joins very little.
// The tie-break is fixed so the same pair always gives the same path: at each
// step, among the neighbours that are one step closer to the goal, take a
// forward link before a backward one, then the smaller id.

import type { ReadingLink, ReadingPoint } from "./types";

// ---- the graph ----

/** Orders ids the same way on every machine, whatever its language. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The directed links among a set of ids, with both directions indexed. */
export interface GraphCore {
	ids: string[]; // sorted
	out: Map<string, string[]>; // sorted
	into: Map<string, string[]>; // sorted
}

export function makeCore(
	ids: Iterable<string>,
	edges: Iterable<readonly [string, string]>,
): GraphCore {
	const sorted = [...new Set(ids)].sort();
	const known = new Set(sorted);
	const out = new Map<string, Set<string>>(sorted.map((id) => [id, new Set()]));
	const into = new Map<string, Set<string>>(
		sorted.map((id) => [id, new Set()]),
	);
	for (const [a, b] of edges) {
		if (a === b || !known.has(a) || !known.has(b)) continue;
		out.get(a)?.add(b);
		into.get(b)?.add(a);
	}
	const sortedMap = (m: Map<string, Set<string>>) =>
		new Map([...m].map(([k, v]) => [k, [...v].sort()]));
	return { ids: sorted, out: sortedMap(out), into: sortedMap(into) };
}

/** Neighbours in either direction, forward links first, then by id. */
export function neighbours(core: GraphCore, id: string): string[] {
	const forward = core.out.get(id) ?? [];
	const seen = new Set(forward);
	const backward = (core.into.get(id) ?? []).filter((n) => !seen.has(n));
	return [...forward, ...backward];
}

const degreeOf = (core: GraphCore, id: string): number =>
	neighbours(core, id).length;

/** Steps from every point to `goal`, walking links either way. */
function distancesTo(core: GraphCore, goal: string): Map<string, number> {
	const dist = new Map<string, number>([[goal, 0]]);
	const queue = [goal];
	for (let head = 0; head < queue.length; head += 1) {
		const here = queue[head] as string;
		for (const n of neighbours(core, here)) {
			if (dist.has(n)) continue;
			dist.set(n, (dist.get(here) ?? 0) + 1);
			queue.push(n);
		}
	}
	return dist;
}

/** The shortest chain of points from `from` to `to`, or null when none exists.
 * Links may be walked either way; ties break as described at the top. */
export function shortestPath(
	core: GraphCore,
	from: string,
	to: string,
): string[] | null {
	if (!core.out.has(from) || !core.out.has(to)) return null;
	const dist = distancesTo(core, to);
	const total = dist.get(from);
	if (total === undefined) return null;
	const path = [from];
	let here = from;
	while (here !== to) {
		const left = dist.get(here) as number;
		const next = neighbours(core, here).find((n) => dist.get(n) === left - 1);
		if (next === undefined) return null;
		path.push(next);
		here = next;
	}
	return path;
}

/** Connected groups (links walked either way), largest first, then by first id. */
export function components(core: GraphCore): string[][] {
	const seen = new Set<string>();
	const groups: string[][] = [];
	for (const id of core.ids) {
		if (seen.has(id)) continue;
		const group: string[] = [];
		const stack = [id];
		seen.add(id);
		while (stack.length) {
			const here = stack.pop() as string;
			group.push(here);
			for (const n of neighbours(core, here)) {
				if (seen.has(n)) continue;
				seen.add(n);
				stack.push(n);
			}
		}
		groups.push(group.sort());
	}
	return groups.sort(
		(a, b) => b.length - a.length || byCode(a[0] ?? "", b[0] ?? ""),
	);
}

/** Points with no link in either direction. */
export function islands(core: GraphCore): string[] {
	return core.ids.filter((id) => degreeOf(core, id) === 0);
}

export interface CutPoint {
	id: string;
	/** Points that lose their connection to the main group when this one goes. */
	cutsOff: number;
	/** How many separate pieces the group falls into without it. */
	pieces: number;
}

/** Cut points (Tarjan's lowpoint method on the undirected graph). For each, how
 * many points would be cut off from the biggest piece that is left. */
export function cutPoints(core: GraphCore): CutPoint[] {
	const disc = new Map<string, number>();
	const low = new Map<string, number>();
	const result: CutPoint[] = [];
	let clock = 0;

	for (const root of core.ids) {
		if (disc.has(root)) continue;
		const size = new Map<string, number>(); // nodes in each DFS subtree
		const detached = new Map<string, number[]>(); // child subtrees cut off
		const walk = (v: string, parent: string | null): void => {
			disc.set(v, clock);
			low.set(v, clock);
			clock += 1;
			let nodes = 1;
			const cut: number[] = [];
			for (const w of neighbours(core, v)) {
				if (w === parent) continue;
				const seen = disc.get(w);
				if (seen !== undefined) {
					low.set(v, Math.min(low.get(v) as number, seen));
					continue;
				}
				walk(w, v);
				const sub = size.get(w) as number;
				nodes += sub;
				low.set(v, Math.min(low.get(v) as number, low.get(w) as number));
				if ((low.get(w) as number) >= (disc.get(v) as number)) cut.push(sub);
			}
			size.set(v, nodes);
			detached.set(v, cut);
		};
		walk(root, null);
		const total = size.get(root) as number;
		for (const [v, cut] of detached) {
			// What is left joins the parent side: everything not under a cut child.
			const rest = total - 1 - cut.reduce((a, b) => a + b, 0);
			const pieces = (v === root ? cut : [...cut, rest]).filter((n) => n > 0);
			if (cut.length === 0 || pieces.length < 2) continue;
			result.push({
				id: v,
				cutsOff: total - 1 - Math.max(...pieces),
				pieces: pieces.length,
			});
		}
	}
	return result.sort((a, b) => b.cutsOff - a.cutsOff || byCode(a.id, b.id));
}

/** The most load-bearing of the given points: the cut point that strands the
 * most others; a tie goes to the one with more links, then the smaller id. */
export function hub(
	core: GraphCore,
	among: readonly string[] = core.ids,
): CutPoint | null {
	const cuts = cutPoints(core).filter((c) => among.includes(c.id));
	if (!cuts.length) return null;
	return [...cuts].sort(
		(a, b) =>
			b.cutsOff - a.cutsOff ||
			degreeOf(core, b.id) - degreeOf(core, a.id) ||
			byCode(a.id, b.id),
	)[0] as CutPoint;
}

/** The pair farthest apart inside one group (first by id on a tie). */
export function farthestPair(
	core: GraphCore,
	group: string[],
): [string, string] | null {
	let best: [string, string] | null = null;
	let bestDistance = 0;
	for (const a of [...group].sort()) {
		const dist = distancesTo(core, a);
		for (const b of [...group].sort()) {
			if (b <= a) continue;
			const d = dist.get(b);
			if (d !== undefined && d > bestDistance) {
				bestDistance = d;
				best = [a, b];
			}
		}
	}
	return best;
}

/** How many pairs of the given points are joined: walking links either way
 * (unordered pairs), and following links forward only (ordered pairs). */
export function reachability(
	core: GraphCore,
	among: string[],
): {
	pairs: number;
	joinedEitherWay: number;
	ordered: number;
	reachableForward: number;
} {
	const set = new Set(among);
	const group = new Map<string, number>();
	components(core).forEach((g, i) => {
		for (const id of g) group.set(id, i);
	});
	let joinedEitherWay = 0;
	let pairs = 0;
	for (const a of among)
		for (const b of among)
			if (a < b) {
				pairs += 1;
				if (group.get(a) === group.get(b)) joinedEitherWay += 1;
			}
	let reachableForward = 0;
	for (const a of among) {
		const seen = new Set([a]);
		const queue = [a];
		for (let head = 0; head < queue.length; head += 1) {
			for (const n of core.out.get(queue[head] as string) ?? []) {
				if (seen.has(n)) continue;
				seen.add(n);
				queue.push(n);
			}
		}
		for (const id of seen) if (id !== a && set.has(id)) reachableForward += 1;
	}
	return {
		pairs,
		joinedEitherWay,
		ordered: among.length * (among.length - 1),
		reachableForward,
	};
}

// ---- the reading graph over documents ----

export interface ReadingGraph {
	points: ReadingPoint[];
	links: ReadingLink[];
	core: GraphCore;
}

/** The graph over points and links as read (see links.ts, or the baked
 * reading.generated.ts the Worker uses). */
export function readingGraph(
	points: ReadingPoint[],
	links: ReadingLink[],
): ReadingGraph {
	const core = makeCore(
		points.map((p) => p.id),
		links.map((l) => [l.from, l.to] as const),
	);
	return { points, links, core };
}

// ---- a path with the sentence behind each step ----

export interface PathStep {
	from: string;
	to: string;
	/** "forward": `from` links to `to`. "backward": `to` links to `from`
	 * (the step reads "linked from"). */
	direction: "forward" | "backward";
	/** Which document the sentence is taken from. */
	sentenceIn: string;
	sentence: string;
}

export type ReadingPathResult =
	| { found: true; from: string; to: string; steps: PathStep[] }
	| { found: false; from: string; to: string };

export function findReadingPath(
	links: readonly ReadingLink[],
	core: GraphCore,
	from: string,
	to: string,
): ReadingPathResult {
	const path = shortestPath(core, from, to);
	if (!path) return { found: false, from, to };
	const sentenceOf = new Map(links.map((l) => [`${l.from}\n${l.to}`, l]));
	const steps: PathStep[] = [];
	for (let i = 1; i < path.length; i += 1) {
		const a = path[i - 1] as string;
		const b = path[i] as string;
		const forward = sentenceOf.get(`${a}\n${b}`);
		const link = forward ?? (sentenceOf.get(`${b}\n${a}`) as ReadingLink);
		steps.push({
			from: a,
			to: b,
			direction: forward ? "forward" : "backward",
			sentenceIn: link.from,
			sentence: link.sentence,
		});
	}
	return { found: true, from, to, steps };
}
