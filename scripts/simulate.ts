import { sample } from "../server/core.ts";
const n = 100000;
let sum = 0;
const buckets = [0, 0, 0, 0, 0, 0];
for (let i = 0; i < n; i++) {
	const amount = sample(0.8, 0);
	sum += amount;
	buckets[Math.floor((amount - 1) / 5)]++;
}
console.log({
	n,
	media: sum / n,
	fascePercentuali: buckets.map((b) => (b * 100) / n),
});
