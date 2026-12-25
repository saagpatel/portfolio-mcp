// A seeded force layout for the reading map. Pure and deterministic: the same
// graph always gives the same positions, so the picture never jumps between
// calls, hosts or re-renders. Points that link to nothing are not part of the
// force pass; they sit in rows below the connected part.

import { components, type GraphCore, neighbours } from "./graph";

export const MAP_WIDTH = 1000;
/** Height of the connected part; the lone points sit in rows below it. */
export const MAP_MAIN_HEIGHT = 520;
const MARGIN = 36;
const ISLAND_TOP = 584;
const ISLAND_ROW = 40;
const ISLANDS_PER_ROW = 13;

export const SEED = 0x2f6e2b1;

/** A small seeded generator (mulberry32). */
function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export type Position = { x: number; y: number };

/** Fruchterman-Reingold on one connected group: every pair repels, linked
 * pairs attract. Returns raw (unfitted) coordinates in the order of `ids`. */
function forces(
	core: GraphCore,
	ids: string[],
	rand: () => number,
	k: number,
	spread: number,
	iterations: number,
): { x: number[]; y: number[] } {
	const n = ids.length;
	const index = new Map(ids.map((id, i) => [id, i]));
	const px = ids.map(() => (rand() - 0.5) * spread);
	const py = ids.map(() => (rand() - 0.5) * spread);
	const edges: [number, number][] = [];
	for (const id of ids) {
		for (const m of neighbours(core, id)) {
			const a = index.get(id) as number;
			const b = index.get(m) as number;
			if (a < b) edges.push([a, b]);
		}
	}
	let temperature = spread / 4;
	for (let step = 0; step < iterations; step += 1) {
		const dx = new Array<number>(n).fill(0);
		const dy = new Array<number>(n).fill(0);
		for (let i = 0; i < n; i += 1) {
			for (let j = i + 1; j < n; j += 1) {
				let ex = (px[i] as number) - (px[j] as number);
				let ey = (py[i] as number) - (py[j] as number);
				let d2 = ex * ex + ey * ey;
				if (d2 < 0.01) {
					ex = rand() - 0.5;
					ey = rand() - 0.5;
					d2 = ex * ex + ey * ey + 0.01;
				}
				const push = (k * k) / d2;
				dx[i] = (dx[i] as number) + ex * push;
				dy[i] = (dy[i] as number) + ey * push;
				dx[j] = (dx[j] as number) - ex * push;
				dy[j] = (dy[j] as number) - ey * push;
			}
		}
		for (const [a, b] of edges) {
			const ex = (px[a] as number) - (px[b] as number);
			const ey = (py[a] as number) - (py[b] as number);
			const d = Math.sqrt(ex * ex + ey * ey) || 0.01;
			const pull = d / k;
			dx[a] = (dx[a] as number) - ex * pull;
			dy[a] = (dy[a] as number) - ey * pull;
			dx[b] = (dx[b] as number) + ex * pull;
			dy[b] = (dy[b] as number) + ey * pull;
		}
		for (let i = 0; i < n; i += 1) {
			const len = Math.sqrt((dx[i] as number) ** 2 + (dy[i] as number) ** 2);
			const move = Math.min(len, temperature) / (len || 1);
			px[i] = (px[i] as number) + (dx[i] as number) * move;
			py[i] = (py[i] as number) + (dy[i] as number) * move;
		}
		temperature *= 0.985;
	}
	return { x: px, y: py };
}

/** Positions for every id: whole numbers in a 1000 wide frame. The biggest
 * connected group fills the left; smaller groups stack in a column at the
 * right; points with no links sit in rows below. */
export function layoutPoints(
	core: GraphCore,
	iterations = 400,
): Map<string, Position> {
	const rand = seeded(SEED);
	const groups = components(core);
	const linked = groups.filter((g) => g.length > 1);
	const lone = core.ids.filter((id) => neighbours(core, id).length === 0);
	const out = new Map<string, Position>();

	const main = linked[0];
	const small = linked.slice(1);
	const mainWidth = small.length ? 740 : MAP_WIDTH;

	if (main) {
		const area = (mainWidth - 2 * MARGIN) * (MAP_MAIN_HEIGHT - 2 * MARGIN);
		const { x, y } = forces(
			core,
			main,
			rand,
			Math.sqrt(area / main.length) * 0.8,
			Math.sqrt(area),
			iterations,
		);
		const minX = Math.min(...x);
		const maxX = Math.max(...x);
		const minY = Math.min(...y);
		const maxY = Math.max(...y);
		main.forEach((id, i) => {
			out.set(id, {
				x: Math.round(
					MARGIN +
						(((x[i] as number) - minX) / (maxX - minX || 1)) *
							(mainWidth - 2 * MARGIN),
				),
				y: Math.round(
					MARGIN +
						(((y[i] as number) - minY) / (maxY - minY || 1)) *
							(MAP_MAIN_HEIGHT - 2 * MARGIN),
				),
			});
		});
	}

	// Small groups: natural size, centred in boxes down the right-hand column.
	const boxes = small.map((g) => 70 + 46 * g.length);
	const gap = 18;
	const total = boxes.reduce((a, b) => a + b, 0) + gap * (small.length - 1);
	const squeeze = Math.min(1, (MAP_MAIN_HEIGHT - 2 * MARGIN) / (total || 1));
	let top = MARGIN + Math.max(0, (MAP_MAIN_HEIGHT - 2 * MARGIN - total) / 2);
	const columnX = (mainWidth + MAP_WIDTH) / 2;
	const columnWidth = MAP_WIDTH - mainWidth - 2 * MARGIN;
	small.forEach((g, gi) => {
		const height = (boxes[gi] as number) * squeeze;
		const { x, y } = forces(core, g, rand, 62, 60, 200);
		const [minX, maxX] = [Math.min(...x), Math.max(...x)];
		const [minY, maxY] = [Math.min(...y), Math.max(...y)];
		// Shrink a long chain to its box and to the column, never stretch.
		const fitX = Math.min(1, columnWidth / (maxX - minX || 1));
		const fitY = Math.min(1, height / (maxY - minY || 1));
		g.forEach((id, i) => {
			out.set(id, {
				x: Math.round(columnX + ((x[i] as number) - (minX + maxX) / 2) * fitX),
				y: Math.round(
					top + height / 2 + ((y[i] as number) - (minY + maxY) / 2) * fitY,
				),
			});
		});
		top += height + gap * squeeze;
	});

	// The lone points: tidy rows, in id order.
	lone.forEach((id, i) => {
		const row = Math.floor(i / ISLANDS_PER_ROW);
		const inRow = lone.length - row * ISLANDS_PER_ROW;
		const count = Math.min(ISLANDS_PER_ROW, inRow);
		const col = i % ISLANDS_PER_ROW;
		const step = (MAP_WIDTH - 2 * MARGIN) / (ISLANDS_PER_ROW - 1);
		const left = (MAP_WIDTH - step * (count - 1)) / 2;
		out.set(id, {
			x: Math.round(left + col * step),
			y: ISLAND_TOP + row * ISLAND_ROW,
		});
	});
	return out;
}

/** Height of the whole frame for a given number of lone points. */
export function mapHeight(loneCount: number): number {
	if (loneCount === 0) return MAP_MAIN_HEIGHT;
	const rows = Math.ceil(loneCount / ISLANDS_PER_ROW);
	return ISLAND_TOP + (rows - 1) * ISLAND_ROW + 36;
}
