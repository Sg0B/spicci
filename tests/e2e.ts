import { chromium } from "playwright";
import { open } from "../server/core.ts";
import { makeApp } from "../server/app.ts";
import { generateVAPIDKeys } from "web-push";
import { push } from "../server/push.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const db = open(":memory:", "password-di-prova");
const origin = "http://localhost:3791";
const { app } = await makeApp(
	db,
	origin,
	"x".repeat(32),
	0.8,
	() => Date.parse("2026-12-17T10:00Z"),
	JSON.parse(readFileSync("trivia/questions.json", "utf8")),
);
push(app, db, { ...generateVAPIDKeys(), subject: "mailto:test@example.test" });
await app.listen({ host: "127.0.0.1", port: 3791 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
	const page = await browser.newPage({ reducedMotion: "reduce" });
	page.setDefaultTimeout(5000);
	page.on("pageerror", (e) => console.error(e.message));
	await page.goto(origin);
	await page.locator("input").fill("password-di-prova");
	await page.getByText("Accedi").click();
	const confirm = page.getByText("Conferma giroconto");
	const spin = page.getByText("Gira la ruota");
	await page.getByText("Rispondi alla domanda").click();
	await page.locator(".quiz button").nth(3).waitFor();
	await page.reload();
	await page.locator(".quiz button").first().click();
	await page.locator(".result").waitFor();
	await spin.waitFor();
	assert.equal(await page.locator(".wheel strong").innerText(), "?");
	await spin.click();
	await confirm.waitFor();
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	for (const width of [320, 375, 390, 430]) {
		await page.setViewportSize({ width, height: 844 });
		for (const tab of ["Oggi", "Statistiche", "Storico", "Impostazioni"]) {
			await page.getByRole("link", { name: tab, exact: true }).click();
			await page
				.locator(
					tab === "Oggi"
						? ".wheel"
						: tab === "Statistiche"
							? ".grid"
							: tab === "Storico"
								? ".filters"
								: ".box",
				)
				.waitFor();
			assert(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
				`${tab} ${width}`,
			);
			if (tab === "Oggi" && width === 390 && process.env.CAPTURE)
				await page.screenshot({ path: "../home.png", fullPage: true });
		}
	}
	await page.getByText("Salva impostazioni").click();
	await page.getByText(/Orario salvato/).waitFor();
	await page.getByRole("link", { name: "Oggi" }).click();
	await confirm.click();
	await page.getByText("Annulla conferma").click();
	await confirm.click();
	await page.locator("h2").getByText("Confermato").waitFor();
	await page.reload();
	await page.locator("h2").getByText("Confermato").waitFor();
	await page.context().setOffline(true);
	await page.reload();
	await page
		.getByText(/offline/i)
		.first()
		.waitFor();
	assert.equal(
		await page.evaluate(async () => {
			for (const k of await caches.keys())
				if (
					(await (await caches.open(k)).keys()).some((r) =>
						r.url.includes("/api/"),
					)
				)
					return true;
			return false;
		}),
		false,
	);
	await page.context().setOffline(false);
	await page.getByRole("link", { name: "Impostazioni" }).click();
	await page.getByText("Esci", { exact: true }).click();
	await page.getByText("Accedi").waitFor();
	console.log("E2E Chromium OK");
} finally {
	await browser.close();
	await app.close();
	db.close();
}
