const cacheName = "spicci-v1";
const iconAssets = [
	"/192.png", // Logo in-app
	"/manifest.webmanifest?v=jar2",
	"/apple-touch-icon.png?v=jar2",
	"/favicon-32.png?v=jar2",
	"/192.png?v=jar2",
	"/512.png?v=jar2",
	"/maskable.png?v=jar2",
];
self.addEventListener("install", (event) =>
	event.waitUntil(
		(async () => {
			const cache = await caches.open(cacheName);
			const html = await fetch("/", { cache: "reload" });
			const assets = Array.from(
				(await html.clone().text()).matchAll(/"(\/assets\/[^"]+)"/g),
				(m) => m[1],
			);
			await cache.addAll([...assets, ...iconAssets]);
			await cache.put("/", html);
		})(),
	),
);
self.addEventListener("activate", (event) =>
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys())
				if (key.startsWith("spicci-") && key !== cacheName)
					await caches.delete(key);
			await self.clients.claim();
		})(),
	),
);
self.addEventListener("fetch", (event) => {
	const url = new URL(event.request.url);
	if (
		event.request.method !== "GET" ||
		url.origin !== location.origin ||
		url.pathname.startsWith("/api")
	)
		return;
	if (url.pathname === "/")
		event.respondWith(fetch(event.request).catch(() => caches.match("/")));
	else if (
		url.pathname.startsWith("/assets/") ||
		iconAssets.includes(url.pathname + url.search)
	)
		event.respondWith(
			(async () => {
				const hit = await caches.match(event.request);
				if (hit) return hit;
				const response = await fetch(event.request);
				if (response.ok)
					await (await caches.open(cacheName)).put(
						event.request,
						response.clone(),
					);
				return response;
			})(),
		);
});
self.addEventListener("push", (event) => {
	const data = event.data.json();
	event.waitUntil(
		self.registration.showNotification(data.title, {
			body: data.body,
			icon: "/192.png?v=jar2",
			tag: "spicci-" + (data.id ?? "test"),
			data: { id: data.id },
		}),
	);
});
self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	event.waitUntil(
		(async () => {
			const url = new URL("/#Oggi", location.origin).href;
			for (const client of await self.clients.matchAll({
				type: "window",
				includeUncontrolled: true,
			})) {
				if (new URL(client.url).origin === location.origin) {
					await client.navigate(url);
					return client.focus();
				}
			}
			return self.clients.openWindow(url);
		})(),
	);
});
