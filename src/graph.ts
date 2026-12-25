// The reading graph: the links among the points (see links.ts), indexed in both
// directions. Pure: no I/O, no SDK, no DOM.

// ---- the graph ----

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
