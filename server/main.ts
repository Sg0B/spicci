import { push } from "./push.ts";
import { mkdirSync, readFileSync } from "node:fs";
import { open } from "./core.ts";
import { makeApp } from "./app.ts";
const env = process.env;
if (env.NODE_ENV === "production" && !env.ORIGIN?.startsWith("https://"))
	throw Error("ORIGIN HTTPS obbligatorio");
const dir = env.DATA_DIR ?? "data";
mkdirSync(dir, { recursive: true });
const db = open(`${dir}/spicci.sqlite`, env.INITIAL_PASSWORD);
const { app, core } = await makeApp(
	db,
	env.ORIGIN ?? "http://localhost:3000",
	env.SESSION_SECRET ?? "",
	Number(env.COEFFICIENT ?? 0.8),
	Date.now,
	JSON.parse(readFileSync("trivia/questions.json", "utf8")),
);
const flush = push(app, db, {
	subject: env.VAPID_SUBJECT ?? "",
	publicKey: env.VAPID_PUBLIC_KEY ?? "",
	privateKey: env.VAPID_PRIVATE_KEY ?? "",
});
function tick() {
	core.reconcile(() => null);
	void flush().catch(() => console.error("Errore outbox"));
}
tick();
setInterval(tick, 60000);
await app.listen({
	host: env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1",
	port: 3000,
});
