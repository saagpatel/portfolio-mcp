import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { header, MODES, NAME, problem } from "../scripts/check-npm-tarball.mjs";

const TAG = "v1.2.3";
const MANIFEST = { name: NAME, version: "1.2.3" };
const END = Buffer.alloc(1024);
const ORDER = ["LICENSE", "dist/stdio.js", "package.json", "README.md"]; // as npm pack writes them

const file = (name, body) =>
	Buffer.concat([
		header(name, body.length),
		body,
		Buffer.alloc(-body.length & 511),
	]);

function files(manifest = MANIFEST, readme = Buffer.alloc(700, "x")) {
	const bodies = {
		"package.json": Buffer.from(JSON.stringify(manifest)),
		"README.md": readme,
	};
	return new Map(
		ORDER.map((name) => [
			name,
			file(name, bodies[name] ?? Buffer.alloc(700, "x")),
		]),
	);
}

const pack = (...parts) => gzipSync(Buffer.concat(parts));
const all = (map) => Buffer.concat([...map.values()]);

/** The header with other bytes at one place and a checksum that fits again. */
function changed(head, at, text) {
	const copy = Buffer.from(head);
	copy.write(text, at, "latin1");
	copy.write(" ".repeat(8), 148, "latin1");
	const sum = copy.reduce((total, byte) => total + byte, 0);
	copy.write(`${sum.toString(8).padStart(6, "0")} \0`, 148, "latin1");
	return copy;
}

describe("check-npm-tarball", () => {
	it("knows the header npm pack wrote for a LICENSE of 1069 bytes", () => {
		const text = (value, width) =>
			Buffer.concat([
				Buffer.from(value, "latin1"),
				Buffer.alloc(width - value.length),
			]);
		const written = Buffer.concat([
			text("package/LICENSE", 100),
			text("000644 \0", 24),
			text("0000002055 \x003560116604 \x00010267 \x000", 33),
			text("", 100),
			text("ustar\x0000", 72),
			text("000000 \x00000000 \0", 183),
		]);
		expect(header("LICENSE", 1069).equals(written)).toBe(true);
	});

	it("also checks when it is started through a linked folder", () => {
		const folder = mkdtempSync(join(tmpdir(), "check-npm-tarball-"));
		try {
			symlinkSync(
				fileURLToPath(new URL("../scripts", import.meta.url)),
				join(folder, "linked"),
			);
			const tarball = join(folder, "package.tgz");
			const run = () =>
				spawnSync(process.execPath, [
					join(folder, "linked/check-npm-tarball.mjs"),
					tarball,
					TAG,
				]).status;
			writeFileSync(tarball, "text");
			expect(run()).toBe(1);
			writeFileSync(tarball, pack(all(files()), END));
			expect(run()).toBe(0);
		} finally {
			rmSync(folder, { recursive: true });
		}
	});

	it("passes the expected package", () => {
		expect(problem(pack(all(files()), END), TAG)).toBeNull();
	});

	it.each([
		[{ ...MANIFEST, publishConfig: {} }, "publishConfig"],
		[{ ...MANIFEST, name: "other" }, "name"],
		[{ ...MANIFEST, version: "9.9.9" }, "version"],
		[{ ...MANIFEST, version: ["1.2.3"] }, "version"],
		[null, "name"],
	])("refuses the manifest %j", (manifest, message) => {
		expect(problem(pack(all(files(manifest)), END), TAG)).toContain(message);
	});

	it("refuses another tag, and missing, repeated or extra files", () => {
		const good = files();
		expect(problem(pack(all(good), END), "v1.2.4")).toContain("version");
		for (const name of Object.keys(MODES)) {
			const rest = new Map([...good].filter(([other]) => other !== name));
			expect(problem(pack(all(rest), END), TAG)).toContain("missing files");
			expect(problem(pack(all(good), good.get(name), END), TAG)).toContain(
				"repeated",
			);
		}
		const extra = Buffer.from(good.get("LICENSE"));
		extra.write("package/.npmrc\0", 0, "latin1");
		expect(problem(pack(all(good), extra, END), TAG)).toContain("unexpected");
	});

	it("refuses headers that two readers understand differently", () => {
		// npm skips or misreads each of these and then takes README.md's text for files.
		const hidden = all(files({ ...MANIFEST, publishConfig: {} }));
		const good = files(MANIFEST, hidden);
		const readme = good.get("README.md");
		good.delete("README.md");
		const [front, head, body] = [
			all(good),
			readme.subarray(0, 512),
			readme.subarray(512),
		];
		expect(problem(pack(front, head, body, END), TAG)).toBeNull();
		const size = hidden.length.toString(8);
		const odd = [
			changed(head, 157, "x"), // link name
			changed(head, 156, "2"), // link
			changed(head, 156, "x"), // extension header
			changed(head, 124, `0o${size}\0`.padEnd(12, "\0")),
			changed(head, 124, `0_${size}\0`.padEnd(12, "\0")),
			changed(head, 124, "0000000009 "),
			changed(head, 257, "\0".repeat(8)), // no magic
			changed(head, 345, "package"), // prefix
			changed(head, 265, "\xe9"), // owner
			Buffer.concat([
				head.subarray(0, 148),
				Buffer.from("000001 \0"),
				head.subarray(156),
			]),
		];
		for (const other of odd) {
			expect(problem(pack(front, other, body, END), TAG)).toContain(
				"not the header npm writes",
			);
		}
	});

	it("leaves no byte unexplained", () => {
		const everything = all(files());
		for (const rest of [
			[],
			[Buffer.alloc(512)],
			[END, Buffer.from("more")],
			[END, everything, END],
			[Buffer.alloc(512), everything, END],
		]) {
			expect(problem(pack(everything, ...rest), TAG)).toContain("not the end");
		}
		const padded = files();
		padded.get("LICENSE").write("!", padded.get("LICENSE").length - 1);
		expect(problem(pack(all(padded), END), TAG)).toContain("badly padded");
		expect(problem(pack(everything.subarray(0, -600)), TAG)).toContain(
			"cut off",
		);
	});

	it("takes one whole gzip stream only", () => {
		const everything = Buffer.concat([all(files()), END]);
		const raw = gzipSync(everything);
		const flagged = Buffer.concat([
			raw.subarray(0, 3),
			Buffer.from([8]),
			raw.subarray(4, 10),
			Buffer.from("name\0"),
			raw.subarray(10),
		]);
		const wrongSum = Buffer.from(raw);
		wrongSum[raw.length - 8] ^= 1;
		const two = Buffer.concat([
			gzipSync(everything.subarray(0, 1024)),
			gzipSync(everything.subarray(1024)),
		]);
		const bad = [
			raw.subarray(0, -20),
			Buffer.concat([raw, Buffer.from("tail")]),
			Buffer.concat([raw, Buffer.alloc(9)]),
			two,
			flagged,
			wrongSum,
			Buffer.alloc(0),
			Buffer.from("text"),
		];
		for (const other of bad) expect(problem(other, TAG)).toContain("gzip");
	});
});
