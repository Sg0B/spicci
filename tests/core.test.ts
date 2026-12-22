import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { backup, DatabaseSync } from "node:sqlite";
import {
	engine,
	open,
	weights,
	sample,
	DAY,
	UNDO_WINDOW,
} from "../server/core.ts";
import { jar } from "../server/jar.ts";
import { makeApp, stats } from "../server/app.ts";
const password = "test-only-password";
const day = Date.parse("2026-01-01T08:00Z");
test("Pesi, normalizzazione e confini inclusivi", () => {
	for (const q of [0, 1, -1, NaN]) assert.throws(() => weights(q));
	const w = weights(0.8);
	const sum = w.reduce((a, b) => a + b);
	let start = 0n;
	for (const [i, n] of w.entries()) {
		assert(n > 0n && (!i || n * 5n === w[i - 1] * 4n));
		for (const ticket of [start, start + n - 1n])
			assert.equal(
				sample(0.8, () => ticket),
				1 + i,
			);
		start += n;
	}
	assert.equal(start, sum);
	assert.equal(w.length, 30);
});
test("Serie, jolly, livelli e crepe", () => {
	const play = (s: string) =>
		jar([...s].map((c) => (c === "x" ? "EXPIRED" : "CONFIRMED")));
	const pick = (s: string) => {
		const { name, streak, jolly, event } = play(s);
		return [name, streak, jolly, event];
	};
	const ok = (n: number) => "o".repeat(n);
	assert.deepEqual(pick(""), ["Bronzo", 0, 0, null]);
	assert.deepEqual(pick("x"), ["Bronzo", 0, 0, "cracked"]);
	assert.deepEqual(pick(ok(6)), ["Bronzo", 6, 0, null]);
	assert.deepEqual(pick(ok(7)), ["Bronzo", 7, 1, "jolly"]);
	// Il jolly conserva la serie senza allungarla né assegnarne un altro.
	assert.deepEqual(pick(`${ok(7)}x`), ["Bronzo", 7, 0, "saved"]);
	assert.deepEqual(pick(`${ok(7)}xo`), ["Bronzo", 8, 0, null]);
	assert.deepEqual(pick(`${ok(10)}`), ["Argento", 10, 1, "level"]);
	assert.deepEqual(pick(`${ok(10)}x`), ["Argento", 10, 0, "saved"]);
	assert.deepEqual(pick(`${ok(10)}xx`), ["Bronzo", 0, 0, "cracked"]);
	assert.deepEqual(pick(ok(25)), ["Oro", 25, 2, "level"]);
	assert.deepEqual(pick(ok(50)), ["Diamante", 50, 2, "level"]);
	assert.equal(play(ok(80)).next, null);
	// Da Diamante si torna a Oro, dall'inizio del livello.
	const fallen = play(`${ok(80)}xxx`);
	assert.deepEqual(
		[fallen.name, fallen.next?.missing, fallen.record, fallen.saved],
		["Oro", 25, 80, 2],
	);
	assert.deepEqual(jar(["CONFIRMED", "PENDING"]).streak, 1);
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
			assert.equal(d.malus_level, 0);
			assert.equal(draw()?.id, d.id);
			now += DAY;
			if (i < misses) {
				assert.equal(c.confirm(d.id).code, 409);
			} else {
				now = d.expires_at - 1;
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
	// 09:00 locali prima e dopo il cambio: 23 e 25 ore.
	const db = open(":memory:", password);
	for (const [start, hours] of [
		["2026-03-28T08:00Z", 23],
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
test("I ritardi non spostano le estrazioni successive", () => {
	const local = (s: string) => Date.parse(`${s}+01:00`);
	for (const [start, time, first, second] of [
		["2027-01-10T17:30", "09:00", "2027-01-10T17:30", "2027-01-11T09:00"],
		// Meno di quattro ore residue: si attende l'orario seguente.
		["2027-01-10T07:00", "09:00", "2027-01-10T09:00", "2027-01-11T09:00"],
		["2027-01-10T22:00", "00:00", "2027-01-11T00:00", "2027-01-12T00:00"],
	]) {
		const db = open(":memory:", password);
		db.prepare("UPDATE settings SET draw_time_local=?").run(time);
		let now = local(start);
		const c = engine(db, 0.8, () => now);
		assert.equal(Math.max(now, c.schedule(now).due), local(first));
		now = local(first);
		assert.equal(c.reconcile(c.last)?.expires_at, local(second));
		assert.equal(c.schedule(now).due, local(second));
		db.close();
	}
	const db = open(":memory:", password);
	let now = local("2027-01-10T09:00");
	const c = engine(db, 0.8, () => now);
	c.reconcile(c.last);
	db.exec("UPDATE settings SET draw_time_local='07:30'");
	now = local("2027-01-11T09:00");
	assert.equal(c.reconcile(c.last)?.id, 2);
	assert.equal(c.schedule(now).due, local("2027-01-12T07:30"));
	db.close();
});
test("Migrazione da v1 conserva storico, coda e vincoli", (t) => {
	const dir = mkdtempSync(`${tmpdir()}/spicci-migra-`);
	t.after(() => rmSync(dir, { recursive: true }));
	const old = new DatabaseSync(`${dir}/db`);
	old.exec(readFileSync("migrations/001.sql", "utf8"));
	old.exec(`INSERT INTO users VALUES(1,'a:b',1);
 INSERT INTO settings VALUES(1,'08:15','Europe/Rome',1);
 INSERT INTO push_subscriptions VALUES(1,1,'https://x','p','a',1,NULL);
 INSERT INTO draws VALUES(1,1,'2026-01-01',700,.8,0,'CONFIRMED',1000,86401000,2000);
 INSERT INTO draws VALUES(2,1,'2026-01-02',900,.8,0,'PENDING',86401000,172801000,NULL);
 INSERT INTO push_outbox(draw_id,subscription_id,status) VALUES(1,1,'SENT'),(2,1,'READY')`);
	old.close();
	for (let i = 0; i < 2; i++) {
		const db = open(`${dir}/db`);
		assert.equal(stats(db, "").total, 700);
		assert.equal(stats(db, "").max, 900);
		assert.equal(
			db.prepare("SELECT count(*) n FROM push_outbox WHERE kind='DRAW'").get()
				?.n,
			2,
		);
		assert.deepEqual(
			{ ...engine(db, 0.8).settings() },
			{
				draw_time_local: "08:15",
				timezone: "Europe/Rome",
				reminder_time_local: "20:00",
			},
		);
		assert.throws(
			() => db.exec("UPDATE draws SET amount_cents=100 WHERE id=1"),
			/immutable/,
		);
		assert.throws(() =>
			db.exec("INSERT INTO push_outbox(draw_id,subscription_id) VALUES(99,1)"),
		);
		db.close();
	}
});
test("Importo nascosto, ruota e annullamento", async (t) => {
	const db = open(":memory:", password);
	let now = day;
	const origin = "https://example.test";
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
	const headers = { origin, "x-spicci": "1", cookie: "" };
	const call = (url: string, payload?: object) =>
		app.inject({
			url: `/api/${url}`,
			method: payload ? "POST" : "GET",
			headers,
			payload,
		});
	const login = await call("auth/login", { password });
	headers.cookie = `sid=${login.cookies[0].value}`;
	assert.equal((await call("today")).json().draw.amount_cents, null);
	assert.equal((await call("history")).json().rows[0].amount_cents, null);
	assert.equal((await call("stats")).json().max, 0);
	assert.match((await call("history?format=csv")).body, /2026-01-01,,0/);
	const amount = (await call("draws/1/reveal", {})).json().amount_cents;
	assert.equal(amount, core.last()?.amount_cents);
	assert.equal((await call("draws/1/reveal", {})).json().amount_cents, amount);
	assert.equal((await call("today")).json().draw.amount_cents, amount);
	await call("draws/1/confirm", {});
	now += UNDO_WINDOW - 1;
	assert.equal((await call("today")).json().undo_until, now + 1);
	for (let i = 0; i < 2; i++)
		assert.equal((await call("draws/1/undo", {})).json().status, "PENDING");
	assert.equal((await call("today")).json().total, 0);
	await call("draws/1/confirm", {});
	now += UNDO_WINDOW;
	assert.equal((await call("draws/1/undo", {})).statusCode, 409);
	assert.equal((await call("today")).json().total, amount);
	assert.equal((await call("draws/9/undo", {})).statusCode, 404);
	now += DAY;
	await call("today");
	const d = core.last();
	assert(d);
	now = d.expires_at - 1;
	await call(`draws/${d.id}/confirm`, {});
	now++;
	assert.equal((await call(`draws/${d.id}/undo`, {})).statusCode, 409);
	assert.equal((await call("today")).json().jar.streak, 2);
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
		assert.equal(e.reconcile(e.last)?.malus_level, 0);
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
	const total = results[0].json().amount_cents;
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
