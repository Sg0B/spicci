import { generateVAPIDKeys } from "web-push";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const pair = generateVAPIDKeys();
const file = readFileSync(".env.example", "utf8")
	.replace(
		"INITIAL_PASSWORD=",
		`INITIAL_PASSWORD=${randomBytes(20).toString("base64url")}`,
	)
	.replace(
		"SESSION_SECRET=",
		`SESSION_SECRET=${randomBytes(48).toString("base64url")}`,
	)
	.replace("VAPID_PUBLIC_KEY=", `VAPID_PUBLIC_KEY=${pair.publicKey}`)
	.replace("VAPID_PRIVATE_KEY=", `VAPID_PRIVATE_KEY=${pair.privateKey}`);
writeFileSync(".env", file, { flag: "wx", mode: 0o600 });
