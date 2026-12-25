import { describe, expect, it } from "vitest";
import { corpus } from "../src/corpus";
import { createReading, READING_NOTE } from "../src/reading";
import { buildReadingGraph, standsAlone } from "./helpers";

const reading = createReading(corpus);
const graph = buildReadingGraph(
	Object.values(corpus.documents),
	corpus.index.site,
);

/** Shortest distances by Floyd-Warshall over links found by a plain regex,
 * with no code shared with src/graph.ts: a cross-check on the real corpus. */
function independentDistances(): Map<string, number> {
	const ids = graph.points.map((p) => p.id);
	const byPath = new Map(
		graph.points.map((p) => [new URL(p.url).pathname.toLowerCase(), p.id]),
	);
	const INF = 1e9;
	const index = new Map(ids.map((id, i) => [id, i]));
	const n = ids.length;
	const d = Array.from({ length: n }, (_, i) =>
		Array.from({ length: n }, (_, j) => (i === j ? 0 : INF)),
	);
	for (const id of ids) {
		const body = corpus.documents[id]?.body_markdown ?? "";
		for (const m of body.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)/g)) {
			const href = (m[1] ?? "")
				.replace(/^https:\/\/saagarpatel\.dev/, "")
				.replace(/[#?].*$/, "")
				.replace(/\.html$/, "")
				.replace(/\/$/, "")
				.toLowerCase();
			const to = byPath.get(href);
			if (to === undefined || to === id) continue;
			const a = index.get(id) as number;
			const b = index.get(to) as number;
			(d[a] as number[])[b] = 1;
			(d[b] as number[])[a] = 1; // either direction
		}
	}
	for (let k = 0; k < n; k += 1)
		for (let i = 0; i < n; i += 1)
			for (let j = 0; j < n; j += 1) {
				const through = (d[i]?.[k] as number) + (d[k]?.[j] as number);
				if (through < (d[i]?.[j] as number)) (d[i] as number[])[j] = through;
			}
	const out = new Map<string, number>();
	for (const a of ids)
		for (const b of ids) {
			const v = d[index.get(a) as number]?.[index.get(b) as number] as number;
			if (v < INF) out.set(`${a}\n${b}`, v);
		}
	return out;
}

/** A body with links reduced to their words and the emphasis markers dropped. */
const plainText = (body: string): string =>
	body
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*`]/g, "")
		.replace(/(^|\W)_+|_+(?=\W|$)/g, "$1")
		.replace(/\\([^\w\s])/g, "$1")
		.replace(/\s+/g, " ");

describe("find_reading_path over the real corpus", () => {
	it("gives a shortest path for every pair, matching an independent computation", () => {
		const dist = independentDistances();
		let checked = 0;
		for (const a of graph.points) {
			for (const b of graph.points) {
				if (a.id === b.id) continue;
				const out = reading.findPath(a.id, b.id);
				const expected = dist.get(`${a.id}\n${b.id}`);
				if (expected === undefined) {
					expect(out, `${a.id} ${b.id}`).toMatchObject({ found: false });
				} else {
					expect(out, `${a.id} ${b.id}`).toMatchObject({
						found: true,
						length: expected,
					});
					checked += 1;
				}
			}
		}
		expect(checked).toBeGreaterThan(0);
	});

	it("makes every step a real link present in the text, with its sentence from that text", () => {
		let steps = 0;
		for (const a of graph.points) {
			for (const b of graph.points) {
				if (a.id >= b.id) continue;
				const out = reading.findPath(a.id, b.id);
				if (!("steps" in out)) continue;
				// Consecutive steps join up, from the start to the end.
				expect(out.steps[0]?.from.id).toBe(a.id);
				expect(out.steps.at(-1)?.to.id).toBe(b.id);
				out.steps.forEach((s, i) => {
					if (i > 0) expect(s.from.id).toBe(out.steps[i - 1]?.to.id);
					const holder = s.direction === "forward" ? s.from : s.to;
					const target = s.direction === "forward" ? s.to : s.from;
					expect(s.sentence_in.id).toBe(holder.id);
					expect(s.relation).toContain(
						s.direction === "forward" ? "links to" : "is linked from",
					);
					const body = corpus.documents[holder.id]?.body_markdown ?? "";
					const slug = target.id.split("/")[1] ?? "";
					expect(body).toContain(slug);
					expect(plainText(body)).toContain(s.sentence);
					steps += 1;
				});
			}
		}
		expect(steps).toBeGreaterThan(0);
	});

	it("is deterministic: the same pair gives the same steps", () => {
		const a = reading.findPath("writing/the-handoff", "notes/operator-os");
		const b = createReading(corpus).findPath(
			"writing/the-handoff",
			"notes/operator-os",
		);
		expect(b).toEqual(a);
	});

	it("says plainly there is no path, and why", () => {
		// New links between pieces must not break this: ask for one that stands alone.
		const out = reading.findPath(standsAlone(reading), "writing/the-handoff");
		expect(out).toMatchObject({ found: false });
		if ("message" in out) {
			expect(out.message).toMatch(/^No path/);
			expect(out.note).toBe(READING_NOTE);
		}
	});

	it("gives helpful errors for unknown, excluded and repeated ids", () => {
		const unknown = reading.findPath(
			"writing/the-handof",
			"writing/the-handoff",
		);
		expect(unknown).toHaveProperty("error");
		const close = reading.findPath("handoff", "writing/the-handoff");
		expect(JSON.stringify(close)).toContain("Did you mean writing/the-handoff");
		for (const address of [
			"/writing/the-handoff",
			"https://saagarpatel.dev/writing/the-handoff",
		]) {
			expect(JSON.stringify(reading.mapView(address))).toContain(
				"Did you mean writing/the-handoff",
			);
		}
		const long = reading.findPath("x".repeat(200_000), "writing/the-handoff");
		expect(JSON.stringify(long).length).toBeLessThan(400);
		const excluded = reading.findPath("book/colophon", "writing/the-handoff");
		expect(JSON.stringify(excluded)).toContain("not part of the reading map");
		const same = reading.findPath("writing/the-handoff", "writing/the-handoff");
		expect(same).toHaveProperty("error");
		for (const odd of ["__proto__", "toString"]) {
			expect(
				JSON.stringify(reading.findPath(odd, "writing/the-handoff")),
			).toContain("No document with id");
		}
	});
});

describe("the reading map view data", () => {
	const steps = (a: string, b: string): number => {
		const out = reading.findPath(a, b);
		return "steps" in out ? out.steps.length : 0;
	};
	const farthest = (a: string): number =>
		Math.max(...graph.points.map((p) => (p.id === a ? 0 : steps(a, p.id))));

	it("says it shows only links Saagar wrote, and names the Adjacent reading block", () => {
		const view = reading.mapView();
		if ("error" in view) throw new Error(view.error);
		expect(view.note).toContain("only the links Saagar wrote");
		expect(view.note).toContain("Adjacent reading");
		expect(view.counts.points).toBe(view.points.length);
		expect(view.counts.links).toBe(view.links.length);
		expect(view.counts.islands).toBe(view.islands.length);
		expect(
			view.points
				.filter((p) => p.island)
				.map((p) => p.id)
				.sort(),
		).toEqual([...view.islands].sort());
	});

	it("starts on the pair farthest apart in the biggest group, and honours given ids", () => {
		const view = reading.mapView();
		if ("error" in view) throw new Error(view.error);
		const out = reading.findPath(view.from, view.to);
		expect(out).toMatchObject({ found: true });
		const given = reading.mapView("writing/the-handoff", "notes/operator-os");
		expect(given).toMatchObject({
			from: "writing/the-handoff",
			to: "notes/operator-os",
		});
		const half = reading.mapView("writing/the-handoff");
		if ("error" in half) throw new Error(half.error);
		expect(half.from).toBe("writing/the-handoff");
		expect(steps(half.from, half.to)).toBe(farthest(half.from));
		const other = reading.mapView(undefined, "writing/the-handoff");
		if ("error" in other) throw new Error(other.error);
		expect(other.to).toBe("writing/the-handoff");
		expect(steps(other.to, other.from)).toBe(farthest(other.to));
		// A piece that stands alone still gets a partner, so the view can say "no path".
		const alone = reading.mapView(view.islands[0]);
		if ("error" in alone) throw new Error(alone.error);
		expect(graph.points.map((p) => p.id)).toContain(alone.to);
	});

	it("gives each point its place and its number of linked pieces", () => {
		const view = reading.mapView();
		if ("error" in view) throw new Error(view.error);
		for (const p of view.points) {
			const linked = new Set(
				view.links.flatMap((l) =>
					l.from === p.id ? [l.to] : l.to === p.id ? [l.from] : [],
				),
			);
			expect(p.links, p.id).toBe(linked.size);
			expect(p.island, p.id).toBe(linked.size === 0);
		}
		const spots = new Set(view.points.map((p) => `${p.x} ${p.y}`));
		expect(spots.size).toBe(view.points.length);
		expect(new Set(view.points.map((p) => p.x)).size).toBeGreaterThan(20);
	});

	it("is byte-identical on every call, so the picture never jumps", () => {
		expect(JSON.stringify(reading.mapView())).toBe(
			JSON.stringify(createReading(corpus).mapView()),
		);
	});

	it("rejects unknown ids and a repeated id", () => {
		expect(reading.mapView("nope")).toHaveProperty("error");
		expect(reading.mapView("writing/the-handoff", "nope")).toHaveProperty(
			"error",
		);
		expect(
			reading.mapView("writing/the-handoff", "writing/the-handoff"),
		).toHaveProperty("error");
	});

	it("names the most load-bearing essay from the links", () => {
		const view = reading.mapView();
		if ("error" in view) throw new Error(view.error);
		expect(view.hub?.id).toMatch(/^writing\//);
		expect(view.hub?.cuts_off).toBeGreaterThan(0);
	});
});
