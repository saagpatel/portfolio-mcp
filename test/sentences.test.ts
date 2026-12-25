import { describe, expect, it } from "vitest";
import { sentenceRanges } from "../src/sentences";

// Each group holds one line of the rules in sentences.ts, written by hand.
// biome-ignore format: one case to a line
const SPLITS: Array<[string, string[]]> = [
	// Where a sentence ends.
	['He said "Stop." Then left.', ['He said "Stop."', "Then left."]],
	["(See below.) Then more.", ["(See below.)", "Then more."]],
	["Wait... what? Yes.", ["Wait... what?", "Yes."]],
	["End of line.\u00a0Next.", ["End of line.", "Next."]],
	["No stop at all", ["No stop at all"]],
	["Version 2.5 is out. Good.", ["Version 2.5 is out.", "Good."]],
	["See x.dev/a.b now. Good.", ["See x.dev/a.b now.", "Good."]],
	["", []],
	// A lowercase word after a quote, an ellipsis or a full stop.
	["“Really?” she asked. “Yes.”", ["“Really?” she asked.", "“Yes.”"]],
	["He asked “why?” She left.", ["He asked “why?”", "She left."]],
	["'Why?' she asked. Then left.", ["'Why?' she asked.", "Then left."]],
	["‘Why?’ she asked. Then left.", ["‘Why?’ she asked.", "Then left."]],
	["'Why?' She asked.", ["'Why?'", "She asked."]],
	['Who wrote "Why Not?" He did.', ['Who wrote "Why Not?"', "He did."]],
	['Read "Why Not?" and more.', ['Read "Why Not?" and more.']],
	["It was fast... and then slow. End.", ["It was fast... and then slow.", "End."]],
	["Wait… then go on. End.", ["Wait… then go on.", "End."]],
	["Wait… Then went.", ["Wait…", "Then went."]],
	["Wait... Then went.", ["Wait...", "Then went."]],
	["Setup finished. iOS does the rest.", ["Setup finished.", "iOS does the rest."]],
	// Initials.
	["Ask J. R. Smith or J.R.R. Tolkien. Then stop.", ["Ask J. R. Smith or J.R.R. Tolkien.", "Then stop."]],
	["Read I. M. Pei and E\u0301. Smith. Then stop.", ["Read I. M. Pei and E\u0301. Smith.", "Then stop."]],
	["The U.S. Army came. It left.", ["The U.S. Army came.", "It left."]],
	["Take plan B. Then stop.", ["Take plan B. Then stop."]],
	// Abbreviations.
	["Use e.g. Python or i.e. Rust. Done.", ["Use e.g. Python or i.e. Rust.", "Done."]],
	["Ask Dr. Smith vs. Mr. Jones. Done.", ["Ask Dr. Smith vs. Mr. Jones.", "Done."]],
	["Pens, paper, etc. and so on. Done.", ["Pens, paper, etc. and so on.", "Done."]],
	["Pens, paper, etc. Read more.", ["Pens, paper, etc.", "Read more."]],
	["Made by Acme Inc. in May. Done.", ["Made by Acme Inc. in May.", "Done."]],
	// Numbers.
	["Steps: 1. Mix. 2. Bake.", ["Steps: 1. Mix.", "2. Bake."]],
	["See Fig. 3, No. 5 and Ch. 2 (below.) Next.", ["See Fig. 3, No. 5 and Ch. 2 (below.)", "Next."]],
	["I said no. Then left.", ["I said no.", "Then left."]],
	["It took until 2026. Then it ended.", ["It took until 2026.", "Then it ended."]],
];

describe("sentenceRanges", () => {
	it.each(SPLITS)("%s", (text, want) => {
		expect(sentenceRanges(text).map(([a, b]) => text.slice(a, b))).toEqual(
			want,
		);
	});

	it("covers every word of any text, in order and without overlap", () => {
		const parts = [
			"J.",
			"etc.",
			"Wait…",
			"iOS",
			"3.",
			"(a",
			"b.)",
			"“Why?”",
			"She",
			"went.",
			"x",
			"\u00a0",
		];
		let seed = 5;
		for (let n = 0; n < 2000; n += 1) {
			let text = "";
			for (let k = 0; k < 8; k += 1) {
				seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
				text += `${parts[(seed >>> 8) % parts.length]} `;
			}
			let at = 0;
			for (const [start, end] of sentenceRanges(text)) {
				expect(text.slice(at, start).trim()).toBe("");
				expect(end).toBeGreaterThan(start);
				at = end;
			}
			expect(text.slice(at).trim()).toBe("");
		}
	});
});
