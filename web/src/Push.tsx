import { useEffect, useState } from "react";
import { api, message } from "./api";
const supported =
	"serviceWorker" in navigator &&
	"PushManager" in window &&
	"Notification" in window;
async function getSub() {
	return (await navigator.serviceWorker.ready).pushManager.getSubscription();
}
export async function syncSub() {
	if (!supported || Notification.permission !== "granted") return null;
	const s = await getSub();
	if (s) await api("push/subscribe", "POST", s);
	return s;
}
export function Push() {
	const [active, set] = useState(false),
		[info, say] = useState(""),
		[busy, wait] = useState(false);
	useEffect(() => {
		syncSub()
			.then((s) => set(!!s))
			.catch((e) => say(message(e)));
	}, []);
	async function action(kind: string) {
		wait(true);
		try {
			if (kind === "enable") {
				if ((await Notification.requestPermission()) !== "granted")
					throw Error(
						"Permesso negato. Controlla le autorizzazioni del dispositivo.",
					);
				const { publicKey } = await api<{ publicKey: string }>(
					"push/public-key",
				);
				const reg = await navigator.serviceWorker.ready;
				const s =
					(await getSub()) ??
					(await reg.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: publicKey,
					}));
				await api("push/subscribe", "POST", s);
				set(true);
				say("Notifiche attivate.");
			} else {
				const s = await getSub();
				if (!s) {
					set(false);
					throw Error("Riattiva le notifiche su questo dispositivo.");
				}
				if (kind === "test") {
					await api("push/test", "POST", { endpoint: s.endpoint });
					say(
						"Prova inviata al servizio push. La consegna può subire ritardi.",
					);
				} else {
					await api("push/subscribe", "DELETE", { endpoint: s.endpoint });
					await s.unsubscribe();
					set(false);
					say("Notifiche disattivate.");
				}
			}
		} catch (e) {
			say(message(e));
		} finally {
			wait(false);
		}
	}
	return (
		<section>
			<h2>Notifiche</h2>
			<p>
				Su iOS 16.4 o successivo apri spicci. dalla schermata Home. Il sistema
				può ritardare o bloccare la consegna.
			</p>
			{supported ? (
				<>
					<button
						type="button"
						className="primary"
						disabled={busy}
						onClick={() => action(active ? "disable" : "enable")}
					>
						{active ? "Disattiva notifiche" : "Attiva notifiche"}
					</button>
					{active && (
						<button
							type="button"
							disabled={busy}
							onClick={() => action("test")}
						>
							Invia notifica di prova
						</button>
					)}
				</>
			) : (
				"Web Push non disponibile in questo browser."
			)}
			<div role="status">{info}</div>
		</section>
	);
}
