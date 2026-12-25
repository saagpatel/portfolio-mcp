import { describe, expect, it } from "vitest";
import {
	components,
	cutPoints,
	farthestPair,
	findReadingPath,
	hub,
	islands,
	makeCore,
	neighbours,
	reachability,
	shortestPath,
} from "../src/graph";
import { buildReadingGraph } from "./helpers";

const core = (ids: string[], ...pairs: [string, string][]) =>
	makeCore(ids, pairs);

describe("graph algorithms on made-up graphs", () => {
	it("finds a shortest path, walking a link backwards when that is shorter", () => {
		const c = core(["a", "b", "c", "d"], ["a", "b"], ["c", "b"], ["c", "d"]);
		expect(shortestPath(c, "a", "d")).toEqual(["a", "b", "c", "d"]);
		expect(shortestPath(c, "d", "a")).toEqual(["d", "c", "b", "a"]);
		expect(shortestPath(c, "a", "a")).toEqual(["a"]);
	});

	it("breaks ties by forward link first, then by id", () => {
		// a to e: via b (a links to b), via c (c links to a), via d (a links to d).
		const c = core(
			["a", "b", "c", "d", "e"],
			["a", "b"],
			["c", "a"],
			["a", "d"],
			["b", "e"],
			["c", "e"],
			["d", "e"],
		);
		// Forward neighbours b and d come before the backward neighbour c; of
		// those, b has the smaller id.
		expect(shortestPath(c, "a", "e")).toEqual(["a", "b", "e"]);
		// From e: forward-only neighbours of e are none; backward ones sorted b, c, d.
		expect(shortestPath(c, "e", "a")).toEqual(["e", "b", "a"]);
		// Same pair, same answer on a second run and with the input order shuffled.
		const shuffled = makeCore(
			["e", "d", "c", "b", "a"],
			[
				["d", "e"],
				["c", "e"],
				["b", "e"],
				["a", "d"],
				["c", "a"],
				["a", "b"],
			],
		);
		expect(shortestPath(shuffled, "a", "e")).toEqual(["a", "b", "e"]);
	});

	it("prefers a forward step over a backward one at the same distance", () => {
		const c = core(
			["s", "m", "n", "t"],
			["n", "s"],
			["s", "m"],
			["m", "t"],
			["n", "t"],
		);
		// Both middles are one step from t; s links to m (forward) but n links to s.
		expect(shortestPath(c, "s", "t")).toEqual(["s", "m", "t"]);
	});

	it("returns null when there is no path or an id is unknown", () => {
		const c = core(["a", "b", "c"], ["a", "b"]);
		expect(shortestPath(c, "a", "c")).toBeNull();
		expect(shortestPath(c, "a", "zzz")).toBeNull();
	});

	it("finds islands and components, biggest first", () => {
		const c = core(
			["a", "b", "c", "d", "e", "f"],
			["a", "b"],
			["b", "c"],
			["d", "e"],
		);
		expect(islands(c)).toEqual(["f"]);
		expect(components(c)).toEqual([["a", "b", "c"], ["d", "e"], ["f"]]);
		expect(neighbours(c, "b")).toEqual(["c", "a"]);
	});

	it("finds cut points with Tarjan, and what each one strands", () => {
		// a - b - c - d with a leaf e on c, and a triangle d - f - g behind d.
		const c = core(
			["a", "b", "c", "d", "e", "f", "g"],
			["a", "b"],
			["b", "c"],
			["c", "d"],
			["c", "e"],
			["d", "f"],
			["f", "g"],
			["g", "d"],
		);
		const cuts = cutPoints(c);
		expect(cuts.map((x) => x.id)).toEqual(["c", "d", "b"]);
		const byId = Object.fromEntries(cuts.map((x) => [x.id, x]));
		// Without c: {a,b} {e} {d,f,g}; the biggest left is 3, so 3 are cut off.
		expect(byId.c).toEqual({ id: "c", cutsOff: 3, pieces: 3 });
		// Without d: {f,g} leaves; the rest {a,b,c,e} is bigger, so 2 are cut off.
		expect(byId.d).toEqual({ id: "d", cutsOff: 2, pieces: 2 });
		// Without b: {a} cut off from {c,d,e,f,g}.
		expect(byId.b).toEqual({ id: "b", cutsOff: 1, pieces: 2 });
		expect(hub(c)?.id).toBe("c");
	});

	it("has no cut point in a cycle, a pair or an empty graph; links in either direction count", () => {
		expect(
			cutPoints(core(["a", "b", "c"], ["a", "b"], ["b", "c"], ["c", "a"])),
		).toEqual([]);
		expect(cutPoints(core(["a", "b"], ["a", "b"]))).toEqual([]);
		expect(cutPoints(core([]))).toEqual([]);
		expect(hub(core(["a"]))).toBeNull();
		// A root with two subtrees is a cut point; a root with one is not.
		expect(
			cutPoints(core(["a", "b", "c"], ["b", "a"], ["b", "c"])).map((x) => x.id),
		).toEqual(["b"]);
		expect(
			cutPoints(core(["a", "b", "c"], ["a", "b"], ["b", "c"])).map((x) => x.id),
		).toEqual(["b"]);
	});

	it("handles cut points in a second component", () => {
		const c = core(
			["a", "b", "x", "y", "z"],
			["a", "b"],
			["x", "y"],
			["y", "z"],
		);
		expect(cutPoints(c).map((p) => p.id)).toEqual(["y"]);
	});

	it("counts joined pairs both ways and forward only", () => {
		const c = core(["a", "b", "c", "d"], ["a", "b"], ["b", "c"]);
		expect(reachability(c, ["a", "b", "c", "d"])).toEqual({
			pairs: 6,
			joinedEitherWay: 3,
			ordered: 12,
			reachableForward: 3,
		});
		expect(reachability(c, ["a", "c"])).toMatchObject({
			pairs: 1,
			joinedEitherWay: 1,
			reachableForward: 1,
		});
	});

	it("finds the pair farthest apart, first by id on a tie", () => {
		const c = core(["a", "b", "c", "d"], ["a", "b"], ["b", "c"], ["c", "d"]);
		expect(farthestPair(c, ["a", "b", "c", "d"])).toEqual(["a", "d"]);
		expect(farthestPair(core(["a"]), ["a"])).toBeNull();
	});
});

describe("graph algorithms against counting by hand", () => {
	// Small random graphs from a fixed seed, each checked the slow way.
	let seed = 7;
	const random = () => {
		seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
		return seed / 2 ** 32;
	};
	const graphs = Array.from({ length: 300 }, () => {
		const ids = Array.from({ length: 2 + Math.floor(random() * 7) }, (_, i) =>
			String.fromCharCode(97 + i),
		);
		const pairs = ids.flatMap((a) =>
			ids.filter(() => random() < 0.18).map((b): [string, string] => [a, b]),
		);
		return core(ids, ...pairs);
	});

	it("finds a path as short as the slow count, along real links", () => {
		for (const c of graphs) {
			// Floyd and Warshall: every pair through every middle point.
			const far = new Map<string, number>();
			const at = (a: string, b: string) =>
				a === b ? 0 : (far.get(a + b) ?? Number.POSITIVE_INFINITY);
			for (const a of c.ids)
				for (const b of neighbours(c, a)) far.set(a + b, 1);
			for (const m of c.ids)
				for (const a of c.ids)
					for (const b of c.ids)
						if (at(a, m) + at(m, b) < at(a, b))
							far.set(a + b, at(a, m) + at(m, b));
			for (const a of c.ids)
				for (const b of c.ids) {
					const path = shortestPath(c, a, b);
					expect(path ? path.length - 1 : Number.POSITIVE_INFINITY).toBe(
						at(a, b),
					);
					path?.slice(1).forEach((id, i) => {
						expect(neighbours(c, path[i] as string)).toContain(id);
					});
				}
		}
	});

	it("finds exactly the points whose removal splits their group", () => {
		for (const c of graphs) {
			const slow = c.ids.flatMap((id) => {
				const group = components(c).find((g) => g.includes(id)) ?? [];
				const rest = group.filter((other) => other !== id);
				const links = rest.flatMap((a) =>
					(c.out.get(a) ?? []).map((b): [string, string] => [a, b]),
				);
				const left = components(core(rest, ...links));
				if (left.length < 2) return [];
				const cutsOff = rest.length - (left[0]?.length ?? 0);
				return [{ id, cutsOff, pieces: left.length }];
			});
			const byId = <T extends { id: string }>(list: T[]) =>
				[...list].sort((a, b) => (a.id < b.id ? -1 : 1));
			expect(byId(cutPoints(c))).toEqual(byId(slow));
		}
	});
});

const doc = (id: string, type: "essay" | "note" | "chapter", body: string) => ({
	id,
	type,
	title: id,
	url: `https://saagarpatel.dev/${id}`,
	body_markdown: body,
});

describe("findReadingPath over made-up documents", () => {
	const g = buildReadingGraph(
		[
			doc(
				"writing/one",
				"essay",
				"See [two](/writing/two/) and [the note](../notes/n.html).",
			),
			doc(
				"writing/two",
				"essay",
				"Back to [one](one). And [Ch. 2](/book/2-the-second).",
			),
			doc("notes/n", "note", "Nothing here."),
			doc("book/2-the-second", "chapter", "Chapter."),
		],
		"https://saagarpatel.dev",
	);

	it("finds a path with the sentence behind each step and its direction", () => {
		const r = findReadingPath(g.links, g.core, "notes/n", "book/2-the-second");
		expect(r.found).toBe(true);
		if (!r.found) return;
		expect(r.steps.map((s) => [s.from, s.to, s.direction])).toEqual([
			["notes/n", "writing/one", "backward"],
			["writing/one", "writing/two", "forward"],
			["writing/two", "book/2-the-second", "forward"],
		]);
		expect(r.steps[0]?.sentenceIn).toBe("writing/one");
		expect(r.steps[1]?.sentence).toBe("See two and the note.");
		expect(r.steps[2]?.sentence).toBe("And Ch. 2.");
		expect(findReadingPath(g.links, g.core, "notes/n", "nope")).toEqual({
			found: false,
			from: "notes/n",
			to: "nope",
		});
	});
});
