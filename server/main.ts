import { mkdirSync } from "node:fs";
import { open } from "./core.ts";
import { makeApp } from "./app.ts";
const env = process.env;
const dir = env.DATA_DIR ?? "data";
mkdirSync(dir, { recursive: true });
const db = open(`${dir}/spicci.sqlite`, env.INITIAL_PASSWORD);
const { app, core } = await makeApp(
	db,
	env.ORIGIN ?? "http://localhost:3000",
	env.SESSION_SECRET ?? "",
	Number(env.COEFFICIENT ?? 0.8),
);
function tick() {
	core.reconcile(() => null);
}
tick();
setInterval(tick, 60000);
await app.listen({ host: "0.0.0.0", port: 3000 });
