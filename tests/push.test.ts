import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { generateVAPIDKeys, generateRequestDetails } from "web-push";
import { open, DAY } from "../server/core.ts";
import { makeApp } from "../server/app.ts";
import { push } from "../server/push.ts";
test("Web Push: firma, prova isolata, deduplica, backoff, 404/410 e scadenza", async (t) => {
	const password = "prova-locale-webpush";
	const db = open(":memory:", password);
	let now = Date.parse("2026-02-01T10:00Z");
	const origin = "https://spicci.test";
	const { app, core } = await makeApp(
		db,
		origin,
		"x".repeat(32),
		0.8,
		() => now,
	);
	t.after(async () => {
		await app.close();
		db.close();
	});
	let fail = 0;
	const sent: string[] = [];
	const flush = push(
		app,
		db,
		{ ...generateVAPIDKeys(), subject: "mailto:test@example.test" },
		() => now,
		async (sub, payload, TTL) => {
			const details = generateRequestDetails(sub, payload, { TTL });
			assert(details.headers.Authorization);
			assert(details.body && !details.body.includes(payload));
			sent.push(payload);
			if (fail) throw { statusCode: fail };
		},
	);
	const headers = { origin, "x-spicci": "1", cookie: "" };
	const post = (path: string, payload: object) =>
		app.inject({ method: "POST", url: `/api/${path}`, headers, payload });
	headers.cookie =
		`sid=${(await post("auth/login", { password })).cookies[0].value}`;
	const sub = {
		endpoint: "https://web.push.apple.com/example",
		keys: {
			auth: randomBytes(16).toString("base64url"),
			p256dh: generateVAPIDKeys().publicKey,
		},
	};
	assert.equal(
		(
			await post("push/subscribe", {
				...sub,
				endpoint: "https://localhost/test",
			})
		).statusCode,
		422,
	);
	for (let i = 0; i < 2; i++)
		assert.equal((await post("push/subscribe", sub)).statusCode, 200);
	assert.equal((await post("push/test", sub)).statusCode, 200);
	assert.equal(core.last(), undefined);
	const tick = () => core.reconcile(core.last);
	tick();
	tick();
	fail = 503;
	await Promise.all([flush(), flush()]);
	await flush();
	assert.equal(sent.length, 2);
	now += 60000;
	fail = 0;
	await flush();
	await flush();
	assert.equal(sent.length, 3);
	assert.equal(tick()?.id, 1);
	now += DAY;
	tick();
	await flush();
	assert.match(sent.at(-1) ?? "", /barattolo si è crepato: ora è Bronzo/);
	for (const payload of sent) assert.doesNotMatch(payload, /metti da parte \d/);
	now += DAY;
	tick();
	now += DAY;
	await flush();
	assert.equal(sent.length, 4);
	// Promemoria: non dopo la conferma, di nuovo dovuto dopo l'annullamento.
	const d = tick();
	assert(d);
	await flush();
	assert.equal(sent.length, 5);
	now = Date.parse("2026-02-04T18:59Z");
	core.confirm(d.id);
	now += 60000;
	await flush();
	assert.equal(sent.length, 5);
	core.undo(d.id);
	await flush();
	await flush();
	assert.equal(sent.length, 6);
	assert.match(sent[5], /Scade tra 13 ore.*non hai ancora confermato/i);
	now = Date.parse("2026-02-05T10:00Z");
	for (const code of [404, 410]) {
		await post("push/subscribe", sub);
		fail = code;
		tick();
		await flush();
		assert.equal(
			db.prepare("SELECT * FROM push_subscriptions").get(),
			undefined,
		);
		now += DAY;
	}
});

test("Service worker mostra il testo, deduplica per ID e apre Oggi", async () => {
	const { runInNewContext } = await import("node:vm");
	const { readFileSync } = await import("node:fs");
	type Event = {
		waitUntil: (p: Promise<unknown>) => void;
		data?: { json: () => object };
		notification?: { close: () => void };
	};
	const handlers: Record<string, (e: Event) => void> = {};
	let tag = "",
		body = "",
		url = "",
		closed = false;
	const origin = "https://spicci.test";
	const self = {
		addEventListener: (name: string, handler: (e: Event) => void) => {
			handlers[name] = handler;
		},
		registration: {
			showNotification: async (
				_title: string,
				opts: { tag: string; body: string },
			) => {
				tag = opts.tag;
				body = opts.body;
			},
		},
		clients: {
			matchAll: async () => [],
			openWindow: async (s: string) => {
				url = s;
			},
		},
	};
	runInNewContext(readFileSync("web/public/sw.js", "utf8"), {
		self,
		location: { origin },
		URL,
	});
	const pending: Promise<unknown>[] = [];
	const waitUntil = (p: Promise<unknown>) => {
		pending.push(p);
	};
	handlers.push({
		waitUntil,
		data: {
			json: () => ({ title: "Estrazione", id: 71, body: "La ruota" }),
		},
	});
	handlers.notificationclick({
		waitUntil,
		notification: {
			close: () => {
				closed = true;
			},
		},
	});
	await Promise.all(pending);
	assert.equal(tag, "spicci-71");
	assert.equal(body, "La ruota");
	assert.equal(url, `${origin}/#Oggi`);
	assert(closed);
});
