export async function api<T>(
	path: string,
	method = "GET",
	data?: unknown,
): Promise<T> {
	const res = await fetch(`/api/${path}`, {
		method,
		headers: {
			"X-Spicci": "1",
			...(data ? { "Content-Type": "application/json" } : {}),
		},
		body: data ? JSON.stringify(data) : undefined,
		cache: "no-store",
		signal: AbortSignal.timeout(15000),
	});
	if (!res.ok) {
		if (res.status === 401 && path !== "auth/login")
			window.dispatchEvent(new Event("expired"));
		throw Error(
			(
				{
					401: "Password errata o sessione scaduta.",
					409: path.endsWith("/undo")
						? "Il tempo per annullare è scaduto."
						: /\/(report|answer|ask)$/.test(path)
							? "Non è più possibile."
						: "Estrazione già scaduta.",
					422: "Controlla i valori inseriti.",
					429: "Troppi tentativi. Attendi un minuto.",
				} as Record<number, string>
			)[res.status] ?? "Il server non risponde. Riprova.",
		);
	}
	return res.json();
}
export function message(e: unknown) {
	return !navigator.onLine
		? "Sei offline. Riconnettiti per continuare."
		: e instanceof TypeError
			? "Connessione non disponibile. Riprova."
			: String(e).replace(/^Error: /, "");
}
