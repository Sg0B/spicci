import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	sendNotification,
	setVapidDetails,
	type PushSubscription,
} from "web-push";
import { jar } from "./jar.ts";
import { ECDH } from "node:crypto";

const endpoint = z
	.string()
	.url()
	.max(2048)
	.refine((raw) => {
		const u = new URL(raw);
		return (
			u.protocol === "https:" &&
			!u.port &&
			!u.username &&
			!u.password &&
			!u.hash &&
			/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/.test(
				u.hostname,
			)
		);
	});
const subscription = z.object({
	endpoint,
	keys: z.object({
		auth: z.string().regex(/^[\w-]{22}$/),
		p256dh: z
			.string()
			.regex(/^[\w-]{87}$/)
			.refine((s) => {
				try {
					return (
						ECDH.convertKey(Buffer.from(s, "base64url"), "prime256v1")
							.length === 65
					);
				} catch {
					return false;
				}
			}),
	}),
});
type Sub = { id: number; endpoint: string; p256dh: string; auth: string };
type Job = Sub & {
	job: number;
	draw_id: number;
	attempts: number;
	kind: string;
	revealed_at: number | null;
	question_id: string | null;
	answered_at: number | null;
	expires_at: number;
	status: string;
};
export type Send = (
	sub: PushSubscription,
	payload: string,
	ttl: number,
) => Promise<unknown>;
const deliver: Send = (sub, payload, ttl) =>
	sendNotification(sub, payload, { TTL: ttl, timeout: 10000 });
export function push(
	app: FastifyInstance,
	db: DatabaseSync,
	keys: { subject: string; publicKey: string; privateKey: string },
	clock = Date.now,
	send = deliver,
) {
	setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
	async function notify(s: Sub, data: object, ttl: number) {
		try {
			await send(
				{ endpoint: s.endpoint, keys: { auth: s.auth, p256dh: s.p256dh } },
				JSON.stringify(data),
				ttl,
			);
			db.prepare(
				"UPDATE push_subscriptions SET last_success_at=? WHERE id=? AND endpoint=?",
			).run(clock(), s.id, s.endpoint);
			return true;
		} catch (e) {
			const status = (e as { statusCode?: number }).statusCode;
			if (status === 404 || status === 410)
				db.prepare(
					"DELETE FROM push_subscriptions WHERE id=? AND endpoint=?",
				).run(s.id, s.endpoint);
			else console.warn("Invio push fallito", status ?? "rete");
			return false;
		}
	}
	app.get("/api/push/public-key", async () => ({ publicKey: keys.publicKey }));
	app.post("/api/push/subscribe", async (req) => {
		const s = subscription.parse(req.body);
		db.prepare(
			"INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth,created_at) VALUES(1,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth",
		).run(s.endpoint, s.keys.p256dh, s.keys.auth, clock());
		return { ok: true };
	});
	app.delete("/api/push/subscribe", async (req) => {
		const data = z.object({ endpoint }).parse(req.body);
		db.prepare("DELETE FROM push_subscriptions WHERE endpoint=?").run(
			data.endpoint,
		);
		return { ok: true };
	});
	app.post(
		"/api/push/test",
		{ config: { rateLimit: { max: 5, timeWindow: 60000 } } },
		async (req, rep) => {
			const data = z.object({ endpoint }).parse(req.body);
			const s = db
				.prepare("SELECT * FROM push_subscriptions WHERE endpoint=?")
				.get(data.endpoint) as Sub | undefined;
			if (!s) return rep.code(404).send();
			const ok = await notify(
				s,
				{
					title: "spicci. · Prova",
					body: "Le notifiche sono attive su questo dispositivo.",
				},
				120,
			);
			return rep.code(ok ? 200 : 502).send({ ok });
		},
	);
	let busy = false;
	return async function flush() {
		if (busy) return;
		busy = true;
		try {
			const jobs = db
				.prepare(`SELECT s.*,o.id job,o.draw_id,o.attempts,o.kind,d.revealed_at,d.question_id,d.answered_at,d.expires_at,d.status
 FROM push_outbox o JOIN draws d ON d.id=o.draw_id JOIN push_subscriptions s ON s.id=o.subscription_id
 WHERE o.status='READY' AND o.next_attempt_at<=? ORDER BY o.id`)
				.all(clock()) as Job[];
			for (const job of jobs) {
				const ttl = Math.floor((job.expires_at - clock()) / 1000);
				if (
					ttl <= 0 ||
					db.prepare("SELECT status FROM draws WHERE id=?").get(job.draw_id)
						?.status !== "PENDING"
				) {
					db.prepare("UPDATE push_outbox SET status='SKIPPED' WHERE id=?").run(
						job.job,
					);
					continue;
				}
				const { event, name, jolly } = jar(
					db
						.prepare("SELECT status FROM draws ORDER BY id")
						.all()
						.map((d) => String(d.status)),
				);
				const question = job.question_id && !job.answered_at;
				const ok = await notify(
					job,
					// The amount is never sent: it is discovered by spinning the wheel.
					job.kind === "REMINDER"
						? {
								id: `${job.draw_id}-promemoria`,
								title: `Scade tra ${ttl < 5400 ? "circa un’ora" : `${Math.round(ttl / 3600)} ore`}`,
								body: `${
									job.revealed_at
										? "Non hai ancora confermato il giroconto di oggi."
										: question
											? "Non hai ancora risposto alla domanda."
											: "Non hai ancora girato la ruota."
								} ${jolly ? "Se salti usi un jolly." : "Senza jolly il barattolo si crepa."}`,
							}
						: {
								id: job.draw_id,
								title: question
									? "La domanda di oggi ti aspetta"
									: "La ruota ti aspetta",
								body: `${event === "saved" ? "Un jolly ti ha salvato la serie. " : event === "cracked" ? `Il barattolo si è crepato: ora è ${name}. ` : ""}${question ? "Se rispondi bene la ruota non supera i 15 €." : "Apri spicci. e scopri quanto mettere da parte."}`,
							},
					ttl,
				);
				const now = clock();
				db.prepare(
					"UPDATE push_outbox SET status=?,attempts=attempts+1,next_attempt_at=?,sent_at=? WHERE id=? AND draw_id=?",
				).run(
					ok ? "SENT" : "READY",
					Math.min(
						job.expires_at,
						now + 60000 * 2 ** Math.min(job.attempts, 6),
					),
					ok ? now : null,
					job.job,
					job.draw_id,
				);
			}
		} finally {
			busy = false;
		}
	};
}
