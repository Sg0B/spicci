export const LEVELS = [
	{ name: "Bronzo", from: 0 },
	{ name: "Argento", from: 10 },
	{ name: "Oro", from: 25 },
	{ name: "Diamante", from: 50 },
];
export const JOLLY_EVERY = 7;
export const JOLLY_MAX = 2;
export type JarEvent = "level" | "jolly" | "saved" | "cracked" | null;
/**
 * Replays the whole history, oldest first. Nothing is stored, so undoing a
 * confirmation also takes back whatever it had earned.
 */
export function jar(statuses: Iterable<string>) {
	let points = 0,
		level = 0,
		streak = 0,
		record = 0,
		jolly = 0,
		saved = 0,
		cracks = 0,
		event: JarEvent = null;
	for (const status of statuses) {
		if (status === "CONFIRMED") {
			event = null;
			points++;
			record = Math.max(record, ++streak);
			if (streak % JOLLY_EVERY === 0 && jolly < JOLLY_MAX) {
				jolly++;
				event = "jolly";
			}
			if (points >= (LEVELS[level + 1]?.from ?? Infinity)) {
				level++;
				event = "level";
			}
		} else if (status === "EXPIRED") {
			if (jolly) {
				// The streak is kept, not extended.
				jolly--;
				saved++;
				event = "saved";
			} else {
				cracks++;
				streak = 0;
				level = Math.max(0, level - 1);
				points = LEVELS[level].from;
				event = "cracked";
			}
		}
	}
	const next = LEVELS[level + 1];
	return {
		level,
		name: LEVELS[level].name,
		progress: next
			? (points - LEVELS[level].from) / (next.from - LEVELS[level].from)
			: 1,
		next: next ? { name: next.name, missing: next.from - points } : null,
		streak,
		record,
		jolly,
		jollyIn: jolly < JOLLY_MAX ? JOLLY_EVERY - (streak % JOLLY_EVERY) : null,
		saved,
		cracks,
		event,
	};
}
