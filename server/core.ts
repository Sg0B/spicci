import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {
	randomBytes,
	randomInt,
	scryptSync,
	timingSafeEqual,
} from "node:crypto";
import { DateTime } from "luxon";

export const DAY = 86400000;
const HOUR = 3600000;
// Late starts with less time than this wait for the next configured time.
export const MIN_WINDOW = 4 * HOUR;
export const UNDO_WINDOW = 10 * 60000;
export const ANSWER_TIME = 30000;
// Tolerates a slow network on an answer given at the last second.
const GRACE = 3000;
export const WHEELS = { right: [1, 15], wrong: [10, 30], plain: [1, 30] };
export type Question = {
	id: string;
	category: string;
	difficulty: string;
	question: string;
	answer: string;
	wrong: string[];
};
export type Draw = {
	id: number;
	local_date: string;
	amount_cents: number;
	/** Legacy: always 0 since missed days stopped raising the amount. */
	malus_level: number;
	coefficient: number;
	status: "PENDING" | "CONFIRMED" | "EXPIRED";
	created_at: number;
	expires_at: number;
	confirmed_at: number | null;
	revealed_at: number | null;
	/** Null for draws without a question. */
	question_id: string | null;
	option_order: string | null;
	asked_at: number | null;
	answered_at: number | null;
	choice: number | null;
	correct: number | null;
	reported: number;
};
export type Settings = {
	draw_time_local: string;
	timezone: string;
	reminder_time_local: string;
};
export type Quiz = {
	state: "ready" | "asked" | "done";
	/** Shown only once the countdown has started. */
	question: string | null;
	options: string[];
	ends_at: number | null;
	choice: number | null;
	/** Shown only after the answer. */
	solution: number | null;
	correct: boolean;
	reported: boolean;
};
/** The amount stays on the server until the wheel has been spun. */
export type DrawView = Pick<
	Draw,
	| "id"
	| "local_date"
	| "malus_level"
	| "status"
	| "created_at"
	| "expires_at"
	| "confirmed_at"
> & {
	amount_cents: number | null;
	wheel: number[];
	quiz: Quiz | null;
};
const unanswered = (d: Draw) => !!d.question_id && !d.answered_at;
export const hidden = (d: Draw) =>
	unanswered(d) || (d.status === "PENDING" && !d.revealed_at);
const wheel = (d: Draw) =>
	!d.question_id || !d.answered_at
		? WHEELS.plain
		: d.correct || d.reported
			? WHEELS.right
			: WHEELS.wrong;
export const undoUntil = (d: Draw) =>
	d.confirmed_at === null
		? null
		: Math.min(d.confirmed_at + UNDO_WINDOW, d.expires_at);
function iso(day: DateTime) {
	const key = day.toISODate();
	if (!key) throw Error("Data non valida");
	return key;
}
function at(day: DateTime, time: string) {
	const target = DateTime.fromISO(`${iso(day)}T${time}`, { zone: day.zone });
	return Math.min(...target.getPossibleOffsets().map((t) => t.toMillis()));
}
export function weights(q: number, size = 30) {
	if (!(q > 0 && q < 1)) throw Error("Coefficiente non valido");
	// Convert the shortest decimal representation into a rational.
	const [mantissa, exp] = String(q).split("e");
	const n = BigInt(mantissa.replace(".", ""));
	const d =
		10n ** BigInt((mantissa.split(".")[1]?.length ?? 0) - Number(exp ?? 0));
	const width = size - 1;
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
export function sample(q: number, rng = uniform, [min, max] = WHEELS.plain) {
	const w = weights(q, max - min + 1);
	let ticket = rng(w.reduce((a, b) => a + b));
	for (const [i, v] of w.entries()) {
		if (ticket < v) return min + i;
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
		// Foreign keys stay off while migrations rebuild tables.
		"PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;PRAGMA foreign_keys=OFF",
	);
	tx(db, () => {
		const version = Number(
			db.prepare("PRAGMA user_version").get()?.user_version,
		);
		for (const file of ["001", "002", "003"].slice(version))
			db.exec(readFileSync(`migrations/${file}.sql`, "utf8"));
		if (db.prepare("PRAGMA foreign_key_check").get())
			throw Error("Migrazione non coerente");
		if (!db.prepare("SELECT id FROM users").get()) {
			if (!password || password.length < 14)
				throw Error("Impostare INITIAL_PASSWORD di almeno 14 caratteri");
			const salt = randomBytes(16).toString("hex");
			db.prepare("INSERT INTO users VALUES(1,?,?)").run(
				`${salt}:${derive(password, salt).toString("hex")}`,
				Date.now(),
			);
			db.prepare(
				"INSERT INTO settings(user_id,draw_time_local,timezone,updated_at) VALUES(1,'09:00','Europe/Rome',?)",
			).run(Date.now());
		}
	});
	db.exec("PRAGMA foreign_keys=ON");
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
export function engine(
	db: DatabaseSync,
	q: number,
	clock = Date.now,
	questions: Question[] = [],
) {
	weights(q);
	const book = new Map(questions.map((x) => [x.id, x]));
	const lookup = (d: Draw) => book.get(d.question_id ?? "");
	// Option 0 is the right one before shuffling.
	const order = (d: Draw) => [...(d.option_order ?? "")].map(Number);
	function pick() {
		if (!questions.length) return;
		const used = new Set(
			db
				.prepare("SELECT question_id FROM draws")
				.all()
				.map((r) => r.question_id),
		);
		const fresh = questions.filter((x) => !used.has(x.id));
		const pool = fresh.length ? fresh : questions;
		const mix = [0, 1, 2, 3];
		for (let i = 3; i > 0; i--) {
			const j = randomInt(i + 1);
			[mix[i], mix[j]] = [mix[j], mix[i]];
		}
		return { id: pool[randomInt(pool.length)].id, order: mix.join("") };
	}
	function quiz(d: Draw): Quiz | null {
		const x = lookup(d);
		if (!x) return null;
		const state = d.answered_at ? "done" : d.asked_at ? "asked" : "ready";
		const texts = [x.answer, ...x.wrong];
		return {
			state,
			question: state === "ready" ? null : x.question,
			options: state === "ready" ? [] : order(d).map((i) => texts[i]),
			ends_at: d.asked_at && d.asked_at + ANSWER_TIME,
			choice: d.choice,
			solution: state === "done" ? order(d).indexOf(0) : null,
			correct: !!d.correct,
			reported: !!d.reported,
		};
	}
	const view = (d: Draw): DrawView => ({
		id: d.id,
		local_date: d.local_date,
		malus_level: d.malus_level,
		status: d.status,
		created_at: d.created_at,
		expires_at: d.expires_at,
		confirmed_at: d.confirmed_at,
		amount_cents: hidden(d) ? null : d.amount_cents,
		wheel: wheel(d),
		quiz: quiz(d),
	});
	/** Fixes the outcome of the question and draws from the wheel it earned. */
	function settle(d: Draw, now: number, choice: number | null) {
		const correct = choice !== null && order(d)[choice] === 0;
		const range = correct ? WHEELS.right : WHEELS.wrong;
		db.prepare(
			"UPDATE draws SET answered_at=?,choice=?,correct=?,amount_cents=? WHERE id=?",
		).run(now, choice, Number(correct), sample(q, uniform, range) * 100, d.id);
	}
	const settings = () =>
		db
			.prepare(
				"SELECT draw_time_local,timezone,reminder_time_local FROM settings",
			)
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
		for (; ; day = day.plus({ days: 1 }).startOf("day")) {
			const next = day.plus({ days: 1 }).startOf("day");
			if (db.prepare("SELECT id FROM draws WHERE local_date=?").get(iso(day)))
				continue;
			const due = Math.max(at(day, s.draw_time_local), prev?.expires_at ?? 0);
			// An outcome lasts until the next configured time, so delays never accumulate.
			const expires = at(next, s.draw_time_local);
			if (due < next.toMillis() && expires - Math.max(due, now) >= MIN_WINDOW)
				return { date, due, expires };
		}
	}
	function reminder(now: number, expires: number) {
		const s = settings();
		if (!s.reminder_time_local) return;
		const day = DateTime.fromMillis(now, { zone: s.timezone }).startOf("day");
		return [day, day.plus({ days: 1 }).startOf("day")]
			.map((d) => at(d, s.reminder_time_local))
			.find((t) => t >= now + HOUR && t <= expires - HOUR / 2);
	}
	function reconcile<T>(fn: (now: number) => T, create = true) {
		return tx(db, () => {
			const now = clock();
			db.prepare(
				"UPDATE draws SET status='EXPIRED' WHERE status='PENDING' AND expires_at<=?",
			).run(now);
			db.prepare("DELETE FROM sessions WHERE expires_at<=?").run(now);
			const open = last();
			if (open?.status === "PENDING" && unanswered(open)) {
				if (!lookup(open))
					// The question was removed from the file: back to the plain wheel.
					db.prepare("UPDATE draws SET question_id=NULL WHERE id=?").run(
						open.id,
					);
				else if (open.asked_at && now >= open.asked_at + ANSWER_TIME + GRACE)
					settle(open, now, null);
			}
			if (create) {
				const { date, due, expires } = schedule(now);
				if (now >= due) {
					const question = pick();
					const id = db
						.prepare(
							"INSERT INTO draws(user_id,local_date,amount_cents,coefficient,malus_level,status,created_at,expires_at,question_id,option_order) VALUES(1,?,?,?,0,'PENDING',?,?,?,?)",
						)
						.run(
							date,
							sample(q) * 100,
							q,
							now,
							expires,
							question?.id ?? null,
							question?.order ?? null,
						).lastInsertRowid;
					db.prepare(
						"INSERT INTO push_outbox(draw_id,subscription_id,next_attempt_at) SELECT ?,id,? FROM push_subscriptions",
					).run(id, now);
					const remind = reminder(now, expires);
					if (remind)
						db.prepare(
							"INSERT INTO push_outbox(draw_id,subscription_id,kind,next_attempt_at) SELECT ?,id,'REMINDER',? FROM push_subscriptions",
						).run(id, remind);
				}
			}
			return fn(now);
		});
	}
	const find = (id: number) =>
		db.prepare("SELECT * FROM draws WHERE user_id=1 AND id=?").get(id) as
			| Draw
			| undefined;
	/** Runs on the pending draw; code 409 when the step is not allowed. */
	function step(id: number, fn: (d: Draw, now: number) => boolean) {
		return reconcile((now) => {
			const draw = find(id);
			if (!draw) return { code: 404, draw };
			const ok = draw.status === "PENDING" && !!draw.question_id;
			return { code: ok && fn(draw, now) ? 200 : 409, draw: find(id) };
		});
	}
	const ask = (id: number) =>
		step(id, (d, now) => {
			if (!d.asked_at)
				db.prepare("UPDATE draws SET asked_at=? WHERE id=?").run(now, id);
			return true;
		});
	// A late or repeated answer returns the outcome already fixed.
	const answer = (id: number, choice: number | null) =>
		step(id, (d, now) => {
			if (!d.asked_at) return false;
			if (!d.answered_at) settle(d, now, choice);
			return true;
		});
	const report = (id: number) =>
		step(id, (d) => {
			if (d.reported) return true;
			if (!d.answered_at || d.correct || d.choice === null || d.revealed_at)
				return false;
			db.prepare("UPDATE draws SET reported=1,amount_cents=? WHERE id=?").run(
				sample(q, uniform, WHEELS.right) * 100,
				id,
			);
			return true;
		});
	function reveal(id: number) {
		return reconcile((now) => {
			const before = find(id);
			if (before && unanswered(before)) return { code: 409, draw: before };
			db.prepare(
				"UPDATE draws SET revealed_at=? WHERE id=? AND user_id=1 AND status='PENDING' AND revealed_at IS NULL",
			).run(now, id);
			const draw = find(id);
			return {
				code: !draw ? 404 : draw.status === "EXPIRED" ? 409 : 200,
				draw,
			};
		});
	}
	function undo(id: number) {
		return reconcile((now) => {
			const draw = find(id);
			if (!draw) return { code: 404, draw };
			// Repeating a completed undo is harmless.
			if (draw.status === "PENDING") return { code: 200, draw };
			if (now >= (undoUntil(draw) ?? 0)) return { code: 409, draw };
			db.prepare(
				"UPDATE draws SET status='PENDING',confirmed_at=NULL WHERE id=?",
			).run(id);
			db.prepare(
				"UPDATE push_outbox SET status='READY' WHERE draw_id=? AND kind='REMINDER' AND status='SKIPPED'",
			).run(id);
			return { code: 200, draw: find(id) };
		});
	}
	function confirm(id: number) {
		return reconcile((now) => {
			const before = find(id);
			if (before && unanswered(before)) return { code: 409, draw: before };
			db.prepare(
				"UPDATE draws SET status='CONFIRMED',confirmed_at=?,revealed_at=coalesce(revealed_at,?) WHERE id=? AND user_id=1 AND status='PENDING' AND expires_at>?",
			).run(now, now, id, now);
			const draw = find(id);
			return {
				code: !draw ? 404 : draw.status === "EXPIRED" ? 409 : 200,
				draw,
			};
		});
	}
	return {
		reconcile,
		schedule,
		last,
		settings,
		view,
		ask,
		answer,
		report,
		confirm,
		reveal,
		undo,
	};
}
