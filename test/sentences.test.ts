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
	["Two essays, Who Audits the Auditor? and the handoff, set this up. End.", ["Two essays, Who Audits the Auditor? and the handoff, set this up.", "End."]],
	["Stop! he said. Go.", ["Stop! he said.", "Go."]],
	["The rule (who wrote it?) came from a note. End.", ["The rule (who wrote it?) came from a note.", "End."]],
	["Wait… (then) go on. End.", ["Wait… (then) go on.", "End."]],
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
	["It ran at 2 a.m. Pacific and at 5 p.m. PST. End.", ["It ran at 2 a.m. Pacific and at 5 p.m. PST.", "End."]],
	["It ran until 2 a.m. Then it stopped.", ["It ran until 2 a.m.", "Then it stopped."]],
	["She has a Ph.D. in maths. End.", ["She has a Ph.D. in maths.", "End."]],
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

	it("knows each abbreviation on its lists", () => {
		const cut = (text: string) => sentenceRanges(text).length;
		for (const w of "e.g i.e vs cf approx est incl Mr Mrs Ms Dr Prof Ph.D St Jr Sr Gov Sen".split(
			" ",
		)) {
			expect(cut(`Ask ${w}. Smith now.`), w).toBe(1);
		}
		for (const w of "etc al Inc Ltd Co Corp a.m p.m".split(" ")) {
			expect(cut(`Ask ${w}. and wait.`), w).toBe(1);
			expect(cut(`Ask ${w}. Then wait.`), w).toBe(2);
		}
		for (const w of "No Nos Fig Figs Vol Ch Sec Eq p pp Jan Feb Mar Apr Jun Jul Aug Sep Sept Oct Nov Dec".split(
			" ",
		)) {
			expect(cut(`See ${w}. 24 here.`), w).toBe(1);
			expect(cut(`See ${w}. Then wait.`), w).toBe(2);
		}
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
