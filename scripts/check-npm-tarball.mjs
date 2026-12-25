// Refuse an npm tarball whose layout is not the one `npm pack` writes for this package.
//
// npm reads publishConfig (registry, proxy) from the tarball before it asks for the publish
// credential, so the publish job runs this first. Another reader can understand an unusual
// archive differently from npm and miss what npm finds. So this does not interpret the
// archive: gzip header, tar headers, padding and end have to be exactly npm's.
// Usage: node check-npm-tarball.mjs TARBALL TAG
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { crc32, inflateRawSync } from "node:zlib";

export const NAME = "saagar-portfolio-mcp";
export const MODES = {
	LICENSE: 0o644,
	"README.md": 0o644,
	"dist/stdio.js": 0o755,
	"package.json": 0o644,
};
const BLOCK = 512;
const MAX_BYTES = 50_000_000;

const octal = (value, width) => value.toString(8).padStart(width, "0");

/** The 512 bytes `npm pack` puts before a file: fixed date, no owner, no extras. */
export function header(name, size) {
	const fields = [
		[100, `package/${name}`],
		[24, `${octal(MODES[name], 6)} `], // mode, then no user and no group
		[12, `${octal(size, 10)} `],
		[12, "3560116604 "], // npm's date for every file: Oct 26, 1985
		[8, " ".repeat(8)], // the checksum counts as spaces while it is computed
		[101, "0"], // a plain file, no link name
		[72, "ustar\x0000"],
		[8, "000000 "],
		[175, "000000 "],
	];
	const block = Buffer.concat(
		fields.map(([width, text]) => {
			const field = Buffer.alloc(width);
			field.write(text, "latin1");
			return field;
		}),
	);
	const sum = block.reduce((total, byte) => total + byte, 0);
	block.write(`${octal(sum, 6)} \0`, 148, "latin1");
	return block;
}

/** The content of exactly one gzip stream with npm's plain ten-byte header, or null. */
function unzip(raw) {
	// Magic, deflate, no flags, no date. The last two bytes name the level and the system.
	if (
		raw.length < 18 ||
		raw.subarray(0, 8).toString("hex") !== "1f8b080000000000"
	)
		return null;
	try {
		const { buffer, engine } = inflateRawSync(raw.subarray(10), {
			info: true,
			maxOutputLength: MAX_BYTES,
		});
		const end = 10 + engine.bytesWritten;
		const whole =
			end + 8 === raw.length && raw.readUInt32LE(end) === crc32(buffer);
		return whole && raw.readUInt32LE(end + 4) === buffer.length ? buffer : null;
	} catch {
		return null;
	}
}

/** Say what is wrong with the tarball, or null. */
export function problem(raw, tag) {
	const data = unzip(raw);
	if (!data) return "not exactly one gzip stream as npm writes it";
	const files = new Map();
	let position = 0;
	const isEmpty = (start, stop) =>
		data.subarray(start, stop).every((byte) => byte === 0);
	while (position < data.length && !isEmpty(position, position + BLOCK)) {
		const head = data.subarray(position, position + BLOCK);
		const name = Object.keys(MODES).find((known) =>
			head.toString("latin1").startsWith(`package/${known}\0`),
		);
		if (!name || files.has(name)) return "an unexpected or repeated file";
		const digits = head.toString("latin1", 124, 134);
		if (!/^[0-7]{10}$/.test(digits))
			return `not the header npm writes for ${name}`;
		const size = Number.parseInt(digits, 8);
		if (!head.equals(header(name, size)))
			return `not the header npm writes for ${name}`;
		const start = position + BLOCK;
		position = start + Math.ceil(size / BLOCK) * BLOCK;
		if (position > data.length || !isEmpty(start + size, position))
			return `cut off or badly padded: ${name}`;
		files.set(name, data.subarray(start, start + size));
	}
	if (data.length !== position + 2 * BLOCK || !isEmpty(position, data.length))
		return "not the end npm writes";
	const missing = Object.keys(MODES).filter((name) => !files.has(name));
	if (missing.length > 0) return `missing files: ${missing.join(", ")}`;
	let manifest;
	try {
		manifest = JSON.parse(files.get("package.json").toString("utf8"));
	} catch {
		return "unreadable package.json";
	}
	if (manifest?.name !== NAME) return "another package name";
	if (typeof manifest.version !== "string" || `v${manifest.version}` !== tag)
		return "the version is not the tag's";
	return Object.hasOwn(manifest, "publishConfig")
		? "publishConfig is not allowed"
		: null;
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
	const found = problem(readFileSync(process.argv[2]), process.argv[3]);
	if (found) {
		console.error(`::error::${found}`);
		process.exitCode = 1;
	}
}
