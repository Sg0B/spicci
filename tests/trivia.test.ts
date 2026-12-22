import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("Le domande sono 1000, uniche e con quattro risposte diverse", () => {
	const rows = JSON.parse(readFileSync("trivia/questions.json", "utf8"));
	assert.equal(rows.length, 1000);
	assert.equal(new Set(rows.map((r: { id: string }) => r.id)).size, 1000);
	assert.equal(
		new Set(rows.map((r: { question: string }) => r.question.toLowerCase()))
			.size,
		1000,
	);
	for (const r of rows) {
		assert(r.question && r.category);
		assert.match(r.difficulty, /^(easy|medium|hard)$/);
		const options = [r.answer, ...r.wrong].map((x: string) => x.toLowerCase());
		assert.equal(new Set(options).size, 4, r.question);
		assert(options.every((x) => x && !/&\w+;|\u00ad/.test(x)));
	}
});
