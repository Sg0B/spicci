import { generateVAPIDKeys } from "web-push";
const keys = generateVAPIDKeys();
process.env.VAPID_PRIVATE_KEY = keys.privateKey;
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_SUBJECT = "mailto:demo@example.test";
import { open, engine, DAY } from "../server/core.ts";
import { mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { DateTime } from "luxon";
const dir = "data/demo";
mkdirSync(dir, { recursive: true });
const db = open(`${dir}/spicci.sqlite`, "solo-demo-locale");
if (!db.prepare("SELECT id FROM draws").get()) {
	let now = DateTime.now()
		.setZone("Europe/Rome")
		.startOf("day")
		.minus({ days: 22 })
		.toMillis();
	db.exec("UPDATE settings SET draw_time_local='00:00'");
	const c = engine(db, 0.8, () => now);
	for (let i = 0; i < 22; i++) {
		const draw = c.reconcile(c.last);
		if (draw && ![3, 12].includes(i)) c.confirm(draw.id);
		now += DAY;
	}
}
db.close();
process.env.DATA_DIR = dir;
process.env.ORIGIN = "http://localhost:3000";
process.env.SESSION_SECRET = randomBytes(32).toString("hex");
await import("../server/main.ts");
