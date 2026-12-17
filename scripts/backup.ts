import { DatabaseSync, backup } from "node:sqlite";
import {
	mkdirSync,
	renameSync,
	readdirSync,
	unlinkSync,
	statSync,
} from "node:fs";
const root = process.env.DATA_DIR ?? "data";
const dir = `${root}/backup`;
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = `${dir}/${new Date().toISOString().slice(0, 10)}.sqlite`;
const db = new DatabaseSync(`${root}/spicci.sqlite`, { readOnly: true });
await backup(db, `${file}.tmp`);
db.close();
const copy = new DatabaseSync(`${file}.tmp`, { readOnly: true });
if (copy.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
	throw Error("Backup non integro");
copy.close();
renameSync(`${file}.tmp`, file);
for (const f of readdirSync(dir)) {
	if (
		/^\d{4}-\d\d-\d\d\.sqlite$/.test(f) &&
		statSync(`${dir}/${f}`).mtimeMs < Date.now() - 14 * 86400000
	)
		unlinkSync(`${dir}/${f}`);
}
console.log(file);
