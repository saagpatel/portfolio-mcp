import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import { islands, makeCore } from "../src/graph";
import { layoutPoints, mapHeight } from "../src/layout";
import { buildReadingGraph } from "./helpers";

const core = (ids: string[], ...pairs: [string, string][]) =>
	makeCore(ids, pairs);

describe("layout", () => {
	const g = buildReadingGraph(
		Object.values(corpus.documents),
		corpus.index.site,
	);

	it("is the same on every run, whole numbers, inside the frame, and apart", () => {
		const a = layoutPoints(g.core);
		const b = layoutPoints(g.core);
		expect([...a]).toEqual([...b]);
		expect(a.size).toBe(g.points.length);
		const seen = [...a.values()];
		for (const p of seen) {
			expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
			expect(p.x).toBeGreaterThanOrEqual(0);
			expect(p.x).toBeLessThanOrEqual(1000);
			expect(p.y).toBeGreaterThanOrEqual(0);
			expect(p.y).toBeLessThanOrEqual(mapHeight(islands(g.core).length));
		}
		let closest = Number.POSITIVE_INFINITY;
		for (let i = 0; i < seen.length; i += 1) {
			for (let j = i + 1; j < seen.length; j += 1) {
				const p = seen[i] as { x: number; y: number };
				const q = seen[j] as { x: number; y: number };
				closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y));
			}
		}
		expect(closest).toBeGreaterThan(6);
	});

	it("puts points with no links in rows below the rest", () => {
		const pos = layoutPoints(g.core);
		const lone = islands(g.core);
		const linked = g.core.ids.filter((id) => !lone.includes(id));
		const lowestLinked = Math.max(...linked.map((id) => pos.get(id)?.y ?? 0));
		for (const id of lone) {
			expect(pos.get(id)?.y ?? 0).toBeGreaterThan(lowestLinked);
		}
	});

	it("keeps groups of any size and number inside the frame", () => {
		const chain = (name: string, n: number) => {
			const ids = Array.from({ length: n }, (_, i) => `${name}${i}`);
			return {
				ids,
				pairs: ids
					.slice(1)
					.map((id, i): [string, string] => [`${name}${i}`, id]),
			};
		};
		for (const sizes of [
			[6, 5],
			[9, 8, 7],
			[12, 11],
			[5, 4, 4, 4, 3, 3, 2, 2],
			[40, 30],
			[3, 2, 2, 2, 2, 2, 2, 2, 2, 2],
		]) {
			const groups = sizes.map((n, i) => chain(`g${i}-`, n));
			const c = core(
				groups.flatMap((g) => g.ids),
				...groups.flatMap((g) => g.pairs),
			);
			const spots = [...layoutPoints(c).values()];
			for (const p of spots) {
				expect(p.x, `${sizes}`).toBeGreaterThanOrEqual(20);
				expect(p.x, `${sizes}`).toBeLessThanOrEqual(980);
				expect(p.y, `${sizes}`).toBeGreaterThanOrEqual(20);
				expect(p.y, `${sizes}`).toBeLessThanOrEqual(mapHeight(0) - 20);
			}
		}
	});

	it("copes with an empty graph and a graph with no links", () => {
		expect(layoutPoints(core([])).size).toBe(0);
		expect(layoutPoints(core(["a", "b"])).size).toBe(2);
		expect(layoutPoints(core(["a", "b"], ["a", "b"])).size).toBe(2);
	});
});
