import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const sw = "web/dist/sw.js";
const version = createHash("sha256")
	.update(readFileSync("web/dist/index.html"))
	.update(readFileSync(sw))
	.digest("hex")
	.slice(0, 16);
writeFileSync(
	sw,
	readFileSync(sw, "utf8").replace("spicci-v1", `spicci-${version}`),
);
