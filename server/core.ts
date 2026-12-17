import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { DateTime } from "luxon";

export const DAY = 86400000;
export const floors = [1, 6, 11, 20];
export type Draw = {
	id: number;
	local_date: string;
	amount_cents: number;
	malus_level: number;
	coefficient: number;
	status: "PENDING" | "CONFIRMED" | "EXPIRED";
	created_at: number;
	expires_at: number;
	confirmed_at: number | null;
};
export type Settings = { draw_time_local: string; timezone: string };
export function weights(q: number, level: number) {
	if (!(q > 0 && q < 1)) throw Error("Coefficiente non valido");
	// Convert the shortest decimal representation into a rational.
	const [mantissa, exp] = String(q).split("e");
	const n = BigInt(mantissa.replace(".", ""));
	const d =
		10n ** BigInt((mantissa.split(".")[1]?.length ?? 0) - Number(exp ?? 0));
	const width = 30 - floors[level];
	return Array.from(
		{ length: width + 1 },
		(_, i) => n ** BigInt(i) * d ** BigInt(width - i),
	);
}
function uniform(max: bigint) {
	const bits = max.toString(2).length;
	for (;;) {
		const value =
			BigInt(`0x${randomBytes(Math.ceil(bits / 8)).toString("hex")}`) &
			((1n << BigInt(bits)) - 1n);
		if (value < max) return value;
	}
}
export function sample(q: number, level: number, rng = uniform) {
	const w = weights(q, level);
	let ticket = rng(w.reduce((a, b) => a + b));
	for (const [i, v] of w.entries()) {
		if (ticket < v) return floors[level] + i;
		ticket -= v;
	}
	throw Error("Campione non valido");
}
function derive(password: string, salt: string) {
	return scryptSync(password, salt, 64, {
		N: 131072,
		r: 8,
		p: 1,
		maxmem: 256 * 1024 ** 2,
	});
}
export function verify(password: string, hash: string) {
	const [salt, value] = hash.split(":");
	return timingSafeEqual(derive(password, salt), Buffer.from(value, "hex"));
}
export function open(file: string, password?: string) {
	const db = new DatabaseSync(file);
	db.exec(
		"PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON",
	);
	tx(db, () => {
		if (!db.prepare("PRAGMA user_version").get()?.user_version)
			db.exec(readFileSync("migrations/001.sql", "utf8"));
		if (!db.prepare("SELECT id FROM users").get()) {
			if (!password || password.length < 14)
				throw Error("Impostare INITIAL_PASSWORD di almeno 14 caratteri");
			const salt = randomBytes(16).toString("hex");
			db.prepare("INSERT INTO users VALUES(1,?,?)").run(
				`${salt}:${derive(password, salt).toString("hex")}`,
				Date.now(),
			);
			db.prepare("INSERT INTO settings VALUES(1,'09:00','Europe/Rome',?)").run(
				Date.now(),
			);
		}
	});
	return db;
}
export function tx<T>(db: DatabaseSync, fn: () => T) {
	db.exec("BEGIN IMMEDIATE");
	try {
		const result = fn();
		db.exec("COMMIT");
		return result;
	} catch (e) {
		db.exec("ROLLBACK");
		throw e;
	}
}
export function engine(db: DatabaseSync, q: number, clock = Date.now) {
	weights(q, 0);
	const settings = () =>
		db
			.prepare("SELECT draw_time_local,timezone FROM settings")
			.get() as Settings;
	const last = () =>
		db.prepare("SELECT * FROM draws ORDER BY id DESC LIMIT 1").get() as
			| Draw
			| undefined;
	function schedule(now: number) {
		const s = settings(),
			prev = last();
		const local = DateTime.fromMillis(now, { zone: s.timezone });
		const date = local.toISODate();
		if (!date) throw Error("Fuso orario o data non validi");
		let day = local.startOf("day");
		// A civil day may be shorter than the previous draw's lifetime.
		for (; ; day = day.plus({ days: 1 }).startOf("day")) {
			const key = day.toISODate();
			if (!key) throw Error("Data non valida");
			if (db.prepare("SELECT id FROM draws WHERE local_date=?").get(key))
				continue;
			const target = DateTime.fromISO(`${key}T${s.draw_time_local}`, {
				zone: s.timezone,
			});
			const due = Math.max(
				Math.min(...target.getPossibleOffsets().map((t) => t.toMillis())),
				prev?.expires_at ?? 0,
			);
			if (due < day.plus({ days: 1 }).startOf("day").toMillis())
				return { date, due };
		}
	}
	function reconcile<T>(fn: (now: number) => T, create = true) {
		return tx(db, () => {
			const now = clock();
			db.prepare(
				"UPDATE draws SET status='EXPIRED' WHERE status='PENDING' AND expires_at<=?",
			).run(now);
			db.prepare("DELETE FROM sessions WHERE expires_at<=?").run(now);
			if (create) {
				const { date, due } = schedule(now);
				if (now >= due) {
					const recent = db
						.prepare("SELECT status FROM draws ORDER BY id DESC LIMIT 3")
						.all();
					const reset = recent.findIndex((r) => r.status !== "EXPIRED");
					const level = reset < 0 ? recent.length : reset;
					const id = db
						.prepare(
							"INSERT INTO draws(user_id,local_date,amount_cents,coefficient,malus_level,status,created_at,expires_at) VALUES(1,?,?,?,?,'PENDING',?,?)",
						)
						.run(
							date,
							sample(q, level) * 100,
							q,
							level,
							now,
							now + DAY,
						).lastInsertRowid;
					db.prepare(
						"INSERT INTO push_outbox(draw_id,subscription_id,next_attempt_at) SELECT ?,id,? FROM push_subscriptions",
					).run(id, now);
				}
			}
			return fn(now);
		});
	}
	function confirm(id: number) {
		return reconcile((now) => {
			db.prepare(
				"UPDATE draws SET status='CONFIRMED',confirmed_at=? WHERE id=? AND user_id=1 AND status='PENDING' AND expires_at>?",
			).run(now, id, now);
			const draw = db
				.prepare("SELECT * FROM draws WHERE user_id=1 AND id=?")
				.get(id) as Draw | undefined;
			return {
				code: !draw ? 404 : draw.status === "EXPIRED" ? 409 : 200,
				draw,
			};
		});
	}
	return { reconcile, schedule, last, settings, confirm };
}
