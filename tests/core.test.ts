import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { backup } from "node:sqlite";
import { engine, open, weights, sample, DAY, floors } from "../server/core.ts";
import { makeApp, stats } from "../server/app.ts";
const password = "test-only-password";
const day = Date.parse("2026-01-01T08:00Z");
test("Pesi, normalizzazione e confini inclusivi", () => {
	for (const q of [0, 1, -1, NaN]) assert.throws(() => weights(q, 0));
	for (const [l, min] of floors.entries()) {
		const w = weights(0.8, l);
		const sum = w.reduce((a, b) => a + b);
		let start = 0n;
		for (const [i, n] of w.entries()) {
			assert(n > 0n && (!i || n * 5n === w[i - 1] * 4n));
			assert.equal(
				sample(0.8, l, () => start),
				min + i,
			);
			assert.equal(
				sample(0.8, l, () => start + n - 1n),
				min + i,
			);
			start += n;
		}
		assert.equal(start, sum);
		assert.equal(
			sample(0.8, l, (v) => v - 1n),
			30,
		);
	}
});
test("Tutte le transizioni, reset, tetto, giorni vuoti e scadenza esatta", () => {
	const db = open(":memory:", password);
	let now = day;
	const c = engine(db, 0.8, () => now);
	const draw = () => c.reconcile(c.last);
	for (const misses of [0, 1, 2, 3, 4, 5]) {
		for (let i = 0; i <= misses; i++) {
			const d = draw();
			assert(d);
			assert.equal(d.malus_level, Math.min(i, 3));
			assert(d.amount_cents >= 100 * floors[d.malus_level]);
			assert.equal(draw()?.id, d.id);
			now += DAY;
			if (i < misses) {
				assert.equal(c.confirm(d.id).code, 409);
			} else {
				now--;
				assert.equal(c.confirm(d.id).code, 200);
				now += DAY * 4 + 1;
				assert.equal(c.confirm(d.id).draw?.confirmed_at, d.expires_at - 1);
			}
		}
	}
	assert.equal(stats(db, "").confirmed, 6);
	assert.equal(stats(db, "").expired, 15);
	db.close();
});
test("Cambio ora e orario anticipato anche dopo conferma", () => {
	const db = open(":memory:", password);
	for (const [start, hours] of [
		["2026-03-28T08:00Z", 24],
		["2026-10-24T07:00Z", 25],
	] as const) {
		let now = Date.parse(start);
		const c = engine(db, 0.8, () => now);
		const d = c.reconcile(c.last);
		assert(d);
		c.confirm(d.id);
		assert.equal(c.schedule(now).due, now + hours * 3600000);
		now += hours * 3600000;
		assert.equal(c.reconcile(c.last)?.id, d.id + 1);
	}
	db.exec("UPDATE settings SET draw_time_local='01:00'");
	const c = engine(db, 0.8);
	const d = c.last();
	assert(d);
	assert.equal(c.schedule(d.created_at).due, d.expires_at);
	db.close();
});
test("Riavvio, backup WAL, restore e downtime senza arretrati", async (t) => {
	const dir = mkdtempSync(`${tmpdir()}/spicci-`);
	t.after(() => rmSync(dir, { recursive: true }));
	let db = open(`${dir}/main`, password);
	let now = day;
	const c = engine(db, 0.8, () => now);
	c.reconcile(c.last);
	now += 5 * DAY;
	assert.equal(c.reconcile(c.last)?.id, 2);
	await backup(db, `${dir}/copy`);
	db.close();
	for (const path of ["/main", "/copy"]) {
		db = open(dir + path);
		const e = engine(db, 0.7, () => now + DAY);
		assert.equal(e.last()?.coefficient, 0.8);
		assert.equal(e.reconcile(e.last)?.malus_level, 2);
		assert.equal(e.last()?.id, 3);
		db.close();
	}
});
test("API, CSRF, sessione, concorrenza, storico e saldo", async (t) => {
	const db = open(":memory:", password);
	let now = day;
	const origin = "https://example.test";
	const { app } = await makeApp(db, origin, "x".repeat(32), 0.8, () => now);
	t.after(async () => {
		await app.close();
		db.close();
	});
	const headers = { origin, "x-spicci": "1", cookie: "" };
	assert.equal((await app.inject("/api/today")).statusCode, 401);
	const login = await app.inject({
		url: "/api/auth/login",
		method: "POST",
		headers,
		payload: { password },
	});
	assert.equal(login.statusCode, 200);
	assert(login.cookies[0].secure && login.cookies[0].httpOnly);
	headers.cookie = `sid=${login.cookies[0].value}`;
	const get = (url: string) => app.inject({ url: `/api/${url}`, headers });
	const post = (url: string) =>
		app.inject({ url: `/api/${url}`, method: "POST", headers });
	const all = await Promise.all(Array.from({ length: 10 }, () => get("today")));
	for (const r of all) {
		assert.equal(r.json().draw.id, 1);
		assert.match(String(r.headers["cache-control"]), /no-store/);
	}
	assert.equal(
		(
			await app.inject({
				url: "/api/auth/logout",
				method: "POST",
				headers: { cookie: headers.cookie },
			})
		).statusCode,
		403,
	);
	assert.equal((await post("draws/99/confirm")).statusCode, 404);
	assert.equal((await get("history?month=13")).statusCode, 422);
	now += DAY - 1;
	const results = await Promise.all([
		post("draws/1/confirm"),
		post("draws/1/confirm"),
	]);
	for (const r of results) assert.equal(r.statusCode, 200);
	const total = all[0].json().draw.amount_cents;
	assert.equal((await get("stats")).json().total, total);
	now += DAY + 1;
	await get("today");
	now += DAY;
	assert.equal((await post("draws/2/confirm")).statusCode, 409);
	assert.equal(
		(await get("history?year=2026&month=01&status=EXPIRED")).json().rows.length,
		1,
	);
	assert.match((await get("history?format=csv")).body, /CONFIRMED/);
	await post("auth/logout");
	assert.equal((await get("stats")).statusCode, 401);
});

test("Due scheduler concorrenti su connessioni SQLite distinte", async (t) => {
	const { Worker } = await import("node:worker_threads");
	const dir = mkdtempSync(`${tmpdir()}/spicci-worker-`);
	t.after(() => rmSync(dir, { recursive: true }));
	const file = `${dir}/shared.sqlite`;
	const db = open(file, password);
	t.after(() => db.close());
	const url = new URL("../server/core.ts", import.meta.url).href;
	const run = () =>
		new Promise((resolve, reject) => {
			const worker = new Worker(
				`
 const {parentPort,workerData}=require("node:worker_threads")
 import(workerData.url).then(({engine,open})=>{
 const db=open(workerData.file)
 const c=engine(db,.8,()=>workerData.day)
 parentPort.postMessage(c.reconcile(c.last))
 db.close()
 })`,
				{ eval: true, workerData: { url, file, day } },
			);
			worker.once("message", resolve);
			worker.once("error", reject);
		});
	const [a, b] = await Promise.all([run(), run()]);
	assert.deepEqual(a, b);
	assert.equal(db.prepare("SELECT count(*) n FROM draws").get()?.n, 1);
});
