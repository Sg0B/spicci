import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rate from "@fastify/rate-limit";
import serve from "@fastify/static";
import { createHmac, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { IANAZone } from "luxon";
import { z } from "zod";
import {
	DAY,
	engine,
	hidden,
	undoUntil,
	verify,
	type Draw,
	type Question,
} from "./core.ts";

import { jar } from "./jar.ts";

export function stats(db: DatabaseSync, date: string) {
	const rows = db.prepare("SELECT * FROM draws ORDER BY id").all() as Draw[];
	const total = Number(
		db
			.prepare(
				"SELECT coalesce(sum(amount_cents),0) AS total FROM draws WHERE status='CONFIRMED'",
			)
			.get()?.total,
	);
	const s = {
		total,
		today: 0,
		month: 0,
		year: 0,
		confirmed: 0,
		expired: 0,
		rate: 0,
		jar: jar(rows.map((d) => d.status)),
		max: 0,
		answers: { right: 0, total: 0, reported: 0 },
		best: 0,
		distribution: Array<number>(30).fill(0),
		series: [] as { date: string; value: number }[],
	};
	let sum = 0;
	for (const d of rows) {
		if (d.answered_at) {
			s.answers.total++;
			s.answers.right += d.correct ?? 0;
			s.answers.reported += d.reported;
		}
		if (d.status === "EXPIRED") s.expired++;
		if (hidden(d)) continue;
		const a = d.amount_cents;
		s.distribution[a / 100 - 1]++;
		s.max = Math.max(a, s.max);
		if (d.status !== "CONFIRMED") continue;
		s.best = Math.max(s.best, a);
		s.confirmed++;
		if (d.local_date === date) s.today += a;
		if (d.local_date.startsWith(date.slice(0, 7))) s.month += a;
		if (d.local_date.startsWith(date.slice(0, 4))) s.year += a;
		sum += a;
		s.series.push({ date: d.local_date, value: sum });
	}
	s.rate = Math.round(
		(100 * s.confirmed) / Math.max(1, s.confirmed + s.expired),
	);
	return s;
}
const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const setting = z.strictObject({
	draw_time_local: z.string().regex(time),
	reminder_time_local: z
		.union([z.literal(""), z.string().regex(time)])
		.optional(),
	timezone: z
		.string()
		.max(80)
		.refine((v) => IANAZone.isValidZone(v)),
});
const positive = z.coerce
	.number()
	.int()
	.positive()
	.max(Number.MAX_SAFE_INTEGER);
const filters = z.strictObject({
	page: positive.max(1000000).default(1),
	year: z
		.string()
		.regex(/^\d{4}$/)
		.optional(),
	month: z
		.string()
		.regex(/^(0[1-9]|1[012])$/)
		.optional(),
	status: z.enum(["PENDING", "CONFIRMED", "EXPIRED"]).optional(),
	format: z.literal("csv").optional(),
});

export async function makeApp(
	db: DatabaseSync,
	origin: string,
	secret: string,
	q = 0.8,
	clock = Date.now,
	questions: Question[] = [],
) {
	if (secret.length < 32 || new URL(origin).origin !== origin)
		throw Error("Configurazione origine/sessione non valida");
	const app = Fastify({
		bodyLimit: 8192,
		trustProxy: (_address, hop) => hop === 0,
	});
	const core = engine(db, q, clock, questions);
	await app.register(cookie);
	await app.register(rate, { max: 180, timeWindow: 60000 });
	const hash = (s: string) =>
		createHmac("sha256", secret).update(s).digest("hex");
	const secure = origin.startsWith("https://");
	const options = {
		path: "/",
		httpOnly: true,
		secure,
		sameSite: "strict" as const,
	};
	app.addHook("onRequest", async (req, rep) => {
		rep
			.header("X-Content-Type-Options", "nosniff")
			.header(
				"Content-Security-Policy",
				"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
			);
		if (
			!req.routeOptions.url?.startsWith("/api/") &&
			!req.url.startsWith("/api/")
		)
			return;
		rep.header("Cache-Control", "private, no-store");
		if (
			req.method !== "GET" &&
			(req.headers.origin !== origin || req.headers["x-spicci"] !== "1")
		)
			return rep.code(403).send();
		if (req.routeOptions.url === "/api/auth/login") return;
		if (
			!db
				.prepare("SELECT 1 FROM sessions WHERE id_hash=? AND expires_at>?")
				.get(hash(req.cookies.sid ?? ""), clock())
		)
			return rep.code(401).send();
	});
	app.setErrorHandler((err, _, rep) => {
		const status =
			err instanceof z.ZodError
				? 422
				: ((err as { statusCode?: number }).statusCode ?? 500);
		if (status >= 500) console.error("Errore interno API");
		rep.code(status === 400 ? 422 : status).send({ error: status });
	});
	app.post(
		"/api/auth/login",
		{ config: { rateLimit: { max: 6, timeWindow: 60000 } } },
		async (req, rep) => {
			const { password } = z
				.strictObject({ password: z.string().min(1).max(1024) })
				.parse(req.body);
			if (
				!verify(
					password,
					String(
						db.prepare("SELECT password_hash FROM users").get()?.password_hash,
					),
				)
			)
				return rep.code(401).send();
			const sid = randomBytes(32).toString("hex");
			db.prepare("INSERT INTO sessions VALUES(?,1,?)").run(
				hash(sid),
				clock() + 30 * DAY,
			);
			return rep
				.setCookie("sid", sid, { ...options, maxAge: 30 * 86400 })
				.send({ ok: true });
		},
	);
	app.post("/api/auth/logout", async (req, rep) => {
		db.prepare("DELETE FROM sessions WHERE id_hash=?").run(
			hash(req.cookies.sid ?? ""),
		);
		return rep.clearCookie("sid", options).send({ ok: true });
	});
	app.get("/api/today", async () =>
		core.reconcile((now) => {
			const { date, due } = core.schedule(now);
			const { total, month, jar } = stats(db, date);
			const draw = core.last();
			return {
				now,
				date,
				due,
				draw: draw && core.view(draw),
				undo_until: draw ? undoUntil(draw) : null,
				...core.settings(),
				total,
				month,
				jar,
			};
		}),
	);
	app.get("/api/settings", async () => core.settings());
	app.patch("/api/settings", async (req) => {
		const data = setting.parse(req.body);
		return core.reconcile((now) => {
			db.prepare(
				"UPDATE settings SET draw_time_local=?,timezone=?,reminder_time_local=coalesce(?,reminder_time_local),updated_at=?",
			).run(
				data.draw_time_local,
				data.timezone,
				data.reminder_time_local ?? null,
				now,
			);
			return core.settings();
		}, false);
	});
	app.get("/api/stats", async () =>
		core.reconcile((now) => stats(db, core.schedule(now).date)),
	);
	for (const action of ["ask", "report", "reveal", "confirm", "undo"] as const)
		app.post(`/api/draws/:id/${action}`, async (req, rep) => {
			const { code, draw } = core[action](
				z.object({ id: positive }).parse(req.params).id,
			);
			return rep.code(code).send(draw && core.view(draw));
		});
	app.post("/api/draws/:id/answer", async (req, rep) => {
		const { id } = z.object({ id: positive }).parse(req.params);
		const { choice } = z
			.strictObject({ choice: z.number().int().min(0).max(3).nullable() })
			.parse(req.body);
		const { code, draw } = core.answer(id, choice);
		return rep.code(code).send(draw && core.view(draw));
	});
	app.get("/api/history", async (req, rep) => {
		const f = filters.parse(req.query);
		const list = core.reconcile(
			() =>
				db
					.prepare(
						`SELECT * FROM draws WHERE local_date LIKE ? AND status LIKE ? ORDER BY id DESC LIMIT ? OFFSET ?`,
					)
					.all(
						`${f.year ?? "____"}-${f.month ?? "__"}-%`,
						f.status ?? "%",
						f.format ? -1 : 16,
						f.format ? 0 : (f.page - 1) * 15,
					) as Draw[],
		);
		if (f.format)
			return rep
				.type("text/csv")
				.header("Content-Disposition", "attachment; filename=spicci.csv")
				.send(
					[
						"data,euro,malus,stato,conferma_utc,domanda,risposta",
						...list.map((d) =>
							[
								d.local_date,
								hidden(d) ? "" : d.amount_cents / 100,
								d.malus_level,
								d.status,
								d.confirmed_at ? new Date(d.confirmed_at).toISOString() : "",
								d.question_id ?? "",
								!d.answered_at
									? ""
									: d.reported
										? "SEGNALATA"
										: d.correct
											? "ESATTA"
											: "SBAGLIATA",
							].join(","),
						),
					].join("\r\n"),
				);
		return { rows: list.slice(0, 15).map(core.view), more: list.length > 15 };
	});
	app.get("/healthz", async () => ({
		ok: !!db.prepare("SELECT 1 FROM settings").get(),
	}));
	await app.register(serve, { root: resolve("web/dist") });
	return { app, core };
}
