import { describe, expect, it } from "vitest";
import { makeCore, neighbours } from "../src/graph";

describe("makeCore", () => {
	it("ignores self links, repeats and unknown ids", () => {
		const c = makeCore(
			["a", "b"],
			[
				["a", "a"],
				["a", "b"],
				["a", "b"],
				["a", "zzz"],
			],
		);
		expect(c.out.get("a")).toEqual(["b"]);
		expect(c.into.get("b")).toEqual(["a"]);
	});

	it("lists neighbours in either direction, forward links first, then by id", () => {
		const c = makeCore(
			["a", "b", "c", "d"],
			[
				["a", "d"],
				["a", "c"],
				["b", "a"],
				["c", "a"],
			],
		);
		expect(neighbours(c, "a")).toEqual(["c", "d", "b"]);
		expect(neighbours(c, "zzz")).toEqual([]);
	});
});
