// Where each sentence of a plain text starts and ends. Written for the essays
// and notes on the site: English, one paragraph, heading or table cell at a time.
//
// The rules, one line each (test/sentences.test.ts holds each line):
// - A sentence ends at . ! ? or an ellipsis, with any closing quote or bracket,
//   when a space follows.
// - After a closing quote or an ellipsis, a lowercase word carries on. After a
//   plain full stop it starts a new sentence, with a name like iOS.
// - Capital letters with periods are initials, so a name is never cut. "Plan B.
//   Then" stays whole too: a sentence too long beats a name cut in two.
// - An abbreviation is not an end. One that often closes a sentence (etc., Inc.)
//   is an end when a capital letter follows.
// - A list number, or a number after "No." or "Fig.", is not an end.

/** Words that end in a period without ending a sentence. */
const ABBREVIATIONS = new Set(
	"e.g i.e vs cf approx est mr mrs ms dr st jr sr".split(" "),
);

/** Abbreviations that end a sentence when a capital letter follows. */
const OFTEN_LAST = new Set("etc al inc ltd co a.m p.m".split(" "));

/** Abbreviations that only count when a number follows: "No. 5", "Ch. 2". */
const NUMBERED = new Set("no nos fig figs vol ch sec eq".split(" "));

/** The [start, end) range of each sentence in plain text. */
export function sentenceRanges(text: string): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	let start = 0;
	const stop = /([.!?…]+)(["'”’)\]]*)(\s+)/g;
	for (let m = stop.exec(text); m; m = stop.exec(text)) {
		const end = m.index + m[1].length + m[2].length;
		const after = text.slice(end + m[3].length).replace(/^[("“‘'[]+/, "");
		if (!after) continue;
		const lowercase = /^\p{Ll}/u.test(after);
		const ellipsis = m[1].includes("…") || m[1].includes("..");
		if (lowercase && (ellipsis || /["'”’]/.test(m[2]))) continue;
		if (m[1] === ".") {
			const before = text.slice(start, m.index);
			const raw = before.match(/[\p{L}\p{M}\p{N}.]+$/u)?.[0] ?? "";
			const word = raw.toLowerCase();
			if (/^(?:\p{Lu}\p{M}*\.)*\p{Lu}\p{M}*$/u.test(raw)) continue;
			if (ABBREVIATIONS.has(word)) continue;
			if (OFTEN_LAST.has(word) && !/^\p{Lu}/u.test(after)) continue;
			if (NUMBERED.has(word) && /^\d/.test(after)) continue;
			// "3. Next" at the start, or after a colon.
			if (/^\d+$/.test(raw) && before.trim() === raw) continue;
			if (/^\d{1,2}$/.test(raw) && /:\s*$/.test(before.slice(0, -raw.length))) {
				continue;
			}
		}
		out.push([start, end]);
		start = end + m[3].length;
	}
	if (start < text.length) out.push([start, text.length]);
	return out;
}
