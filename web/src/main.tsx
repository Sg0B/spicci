import { Push, syncSub } from "./Push.tsx";
import { useEffect, useState, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import {
	Settings,
	ChartNoAxesCombined,
	History,
	House,
	Check,
	LockKeyhole,
	Clock3,
	Flame,
	CalendarDays,
	BellOff,
	Download,
	ArrowRight,
	Undo2,
	Flag,
	Lightbulb,
	ShieldCheck,
	RotateCw,
	ChevronLeft,
	ChevronRight,
	LogOut,
} from "lucide-react";
import "@fontsource-variable/manrope/index.css";
import "./style.css";
import { api, message } from "./api";
import type { DrawView, Quiz, Settings as Prefs } from "../../server/core.ts";
import type { stats } from "../../server/app.ts";
import type { jar } from "../../server/jar.ts";
type Today = Prefs & {
	date: string;
	draw?: DrawView;
	undo_until: number | null;
	now: number;
	due: number;
	total: number;
	month: number;
	jar: Jar;
};
type Jar = ReturnType<typeof jar>;
const money = (n: number) => `${(n / 100).toLocaleString("it-IT")} €`;
const rarity = (n: number) =>
	["Comune", "Non comune", "Raro", "Epico", "Leggendario", "Mitico"][
		Math.ceil(n / 500) - 1
	];
const state = {
	CONFIRMED: "Confermato",
	EXPIRED: "Scaduto",
	PENDING: "In attesa",
};
const date = (s: string) =>
	new Date(`${s}T12:00:00Z`).toLocaleDateString("it-IT", {
		timeZone: "UTC",
		weekday: "long",
		day: "numeric",
		month: "long",
	});
function Brand() {
	return (
		<span className="brand">
			<img width="40" height="40" src="/192.png" alt="" />
			spicci<span>.</span>
		</span>
	);
}
function Login({ done }: { done: () => void }) {
	const [err, set] = useState(""),
		[busy, wait] = useState(false);
	return (
		<form
			className="login"
			onSubmit={async (e) => {
				e.preventDefault();
				wait(true);
				try {
					await api("auth/login", "POST", {
						password: new FormData(e.currentTarget).get("password"),
					});
					done();
				} catch (e) {
					set(message(e));
				} finally {
					wait(false);
				}
			}}
		>
			<Brand />
			<p>Il caso decide. Tu risparmi.</p>
			<div className="box">
				<h1>Bentornato</h1>
				<label>
					Password
					<input
						type="password"
						autoComplete="current-password"
						name="password"
						required
					/>
				</label>
				{err && <p role="alert">{err}</p>}
				<button type="submit" disabled={busy} className="primary">
					Accedi <ArrowRight />
				</button>
			</div>
			<small>
				<LockKeyhole size={15} /> Accesso personale
			</small>
		</form>
	);
}
const metals = ["#c98a54", "#cfd8d8", "#dfbd79", "#9fe3ee"];
function JarIcon({ jar: j }: { jar: Jar }) {
	const color = metals[j.level];
	const height = 4 + 26 * j.progress;
	return (
		<svg viewBox="0 0 44 52" width="44" height="52" aria-hidden="true">
			<rect
				x="8"
				y={45 - height}
				width="28"
				height={height}
				rx="4"
				fill={color}
				opacity="0.85"
			/>
			<path
				d="M12 11C12 15 5 15 5 21V43Q5 49 11 49H33Q39 49 39 43V21C39 15 32 15 32 11Z"
				fill="none"
				stroke={color}
				strokeWidth="2.5"
			/>
			<rect x="10" y="3" width="24" height="8" rx="2.5" fill={color} />
			{j.event === "cracked" && (
				<path
					d="M27 15L22 22L28 27L21 34L25 40"
					fill="none"
					stroke="#ffcfb8"
					strokeWidth="2.5"
					strokeLinejoin="round"
				/>
			)}
		</svg>
	);
}
function JarCard({ jar: j, total }: { jar: Jar; total: number }) {
	return (
		<div className="total">
			<JarIcon jar={j} />
			<div>
				<b style={{ color: metals[j.level] }}>Barattolo {j.name}</b>
				<span>
					{j.next
						? `${j.next.name} tra ${j.next.missing} ${j.next.missing === 1 ? "conferma" : "conferme"}`
						: "Livello massimo"}
				</span>
			</div>
			<strong>{money(total)}</strong>
		</div>
	);
}
function news(j: Jar) {
	switch (j.event) {
		case "level":
			return `Il barattolo è diventato ${j.name}!`;
		case "jolly":
			return "Hai guadagnato un jolly!";
		case "saved":
			return "Giorno saltato: un jolly ha salvato la serie.";
		case "cracked":
			return `Giorno saltato senza jolly: il barattolo si è crepato. Ora è ${j.name}.`;
	}
}
const SPIN = 4200;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function Wheel({
	cents,
	spun,
	spinning,
	ready,
	range: [min, max],
}: {
	range: number[];
	cents: number | null;
	spun: boolean;
	spinning: boolean;
	ready: boolean;
}) {
	const target = cents ? cents / 100 : 0;
	const n = spinning ? 0 : target;
	// Extra turns stay in the angle after landing, so the wheel never jumps back.
	const slices = max - min + 1;
	const arc = 360 / slices;
	const angle = (target ? -arc * (target - min) : 0) - (spun ? 2160 : 0);
	const edge = (r: number, side: number) => {
		const a = ((side * arc) / 2) * (Math.PI / 180);
		return `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
	};
	const slice = `M${edge(138, -1)} A138 138 0 0 1 ${edge(138, 1)} L${edge(99, 1)} L${edge(99, -1)}Z`;
	return (
		<div className="wheel">
			<svg viewBox="-160 -160 320 320" aria-hidden="true">
				<circle r="149" fill="#204a3a" stroke="#dfbd79" strokeWidth="2" />
				<circle
					r="143"
					fill="none"
					stroke="#dfbd79"
					strokeDasharray="1 9"
					strokeWidth="2"
				/>
				<g
					style={{
						transform: `rotate(${angle}deg)`,
						transition: spinning
							? `transform ${SPIN}ms cubic-bezier(0.12, 0.75, 0.12, 1)`
							: undefined,
					}}
				>
					{Array.from({ length: slices }, (_, i) => (
						<g key={i + min} transform={`rotate(${i * arc})`}>
							<path
								d={slice}
								fill={i + min === n ? "#dfbd79" : i % 2 ? "#376450" : "#284f40"}
								stroke="#102f26"
							/>
							<text
								y="-114"
								fill={i + min === n ? "#102f26" : "#f0ebd8"}
								fontSize="12"
								fontWeight="800"
								textAnchor="middle"
							>
								{i + min}
							</text>
						</g>
					))}
				</g>
				<circle r="95" fill="#f0ebd8" />
				<circle r="88" fill="none" stroke="#c7b991" />
				<path
					d="M-12 -155H12L0 -133Z"
					fill="#dfbd79"
					stroke="#102f26"
					strokeWidth="2"
				/>
			</svg>
			<div aria-live="polite">
				<small>
					{spinning
						? "GIRA…"
						: n
							? "ESTRAZIONE"
							: ready
								? "DA SCOPRIRE"
								: "IN ATTESA"}
				</small>
				<strong>{n ? money(n * 100) : ready ? "?" : "—"}</strong>
				{n > 0 && <b>✦ {rarity(n * 100)} ✦</b>}
			</div>
		</div>
	);
}
function QuizCard({
	quiz,
	left,
	busy,
	answer,
}: {
	quiz: Quiz;
	left: number;
	busy: boolean;
	answer: (choice: number | null) => void;
}) {
	const title = useRef<HTMLHeadingElement>(null);
	useEffect(() => title.current?.focus(), []);
	const over = left === 0;
	const late = useRef(false);
	useEffect(() => {
		if (!over || late.current) return;
		late.current = true;
		answer(null);
	}, [over, answer]);
	return (
		<div className="quiz">
			<p className={left <= 10 ? "hurry" : undefined}>
				<Clock3 size={17} /> <b>{left}</b> secondi
			</p>
			<div className="fuse" aria-hidden="true">
				<span style={{ width: `${(100 * left) / 30}%` }} />
			</div>
			<h2 ref={title} tabIndex={-1} lang="en">
				{quiz.question}
			</h2>
			{quiz.options.map((text, i) => (
				<button
					type="button"
					key={text}
					lang="en"
					disabled={busy || over}
					onClick={() => answer(i)}
				>
					{text}
				</button>
			))}
		</div>
	);
}
function QuizResult({ quiz }: { quiz: Quiz }) {
	const good = quiz.correct || quiz.reported;
	return (
		<div className={`result ${good ? "good" : "bad"}`} role="status">
			<b>
				{quiz.reported
					? "Domanda segnalata: ruota da 1 a 15 €"
					: quiz.correct
						? "Esatto! Ruota da 1 a 15 €"
						: `${quiz.choice === null ? "Tempo scaduto" : "Sbagliato"}. Ruota da 10 a 30 €`}
			</b>
			{!quiz.correct && (
				<span>
					Risposta giusta:{" "}
					<span lang="en">{quiz.options[quiz.solution ?? 0]}</span>
				</span>
			)}
		</div>
	);
}
function Home({ t, refresh }: { t: Today; refresh: () => Promise<void> }) {
	const [busy, wait] = useState(false),
		[err, set] = useState("");
	const [subscribed, sub] = useState(false);
	useEffect(() => {
		syncSub()
			.then((s) => sub(Boolean(s)))
			.catch(() => sub(false));
	}, []);
	const [elapsed, time] = useState(0);
	useEffect(() => {
		const start = Date.now() - t.now;
		time(t.now);
		const timer = setInterval(() => time(Date.now() - start), 1000);
		return () => clearInterval(timer);
	}, [t.now]);
	const d = t.draw;
	const active = d?.status === "PENDING";
	const [landed, land] = useState<number | null>(null),
		[spinning, spin] = useState(false);
	const cents = d?.amount_cents ?? landed;
	useEffect(() => {
		if (!spinning) return;
		const timer = setTimeout(() => spin(false), SPIN);
		return () => clearTimeout(timer);
	}, [spinning]);
	const quiz = active ? d.quiz : null;
	const asking = quiz?.state === "asked";
	const waiting = active && cents === null;
	async function act(
		kind: "ask" | "answer" | "report" | "reveal" | "confirm" | "undo",
		body?: object,
	) {
		if (!d) return;
		wait(true);
		set("");
		try {
			const result = await api<DrawView>(`draws/${d.id}/${kind}`, "POST", body);
			if (kind === "reveal") {
				land(result.amount_cents);
				spin(!calm());
			}
		} catch (e) {
			set(message(e));
		} finally {
			await refresh();
			wait(false);
		}
	}
	const undo = Math.max(
		0,
		Math.ceil(((t.undo_until ?? 0) - Math.max(t.now, elapsed)) / 1000),
	);
	const left = Math.max(
		0,
		Math.ceil(
			((active ? d.expires_at : t.due) - Math.max(t.now, elapsed)) / 1000,
		),
	);
	const remaining = [
		Math.floor(left / 3600),
		Math.floor(left / 60) % 60,
		left % 60,
	]
		.map((n) => String(n).padStart(2, "0"))
		.join(":");
	const fmt = (n: number) =>
		new Date(n).toLocaleString("it-IT", {
			timeZone: t.timezone,
			day: "numeric",
			month: "short",
			hour: "2-digit",
			minute: "2-digit",
		});
	useEffect(() => {
		if (left === 0) void refresh();
	}, [left, refresh]);
	return (
		<div className="today">
			<JarCard jar={t.jar} total={t.total} />
			{t.jar.event && (
				<p className={`news ${t.jar.event}`} role="status">
					{news(t.jar)}
				</p>
			)}
			<h1>{date(d?.local_date ?? t.date)}</h1>
			{asking ? (
				<QuizCard
					quiz={quiz}
					left={Math.min(
						30,
						Math.max(
							0,
							Math.ceil(
								((quiz.ends_at ?? 0) - Math.max(t.now, elapsed)) / 1000,
							),
						),
					)}
					busy={busy}
					answer={(choice) => void act("answer", { choice })}
				/>
			) : (
				<>
					{quiz?.state === "done" && (waiting || spinning) && (
						<QuizResult quiz={quiz} />
					)}
					<Wheel
						range={d?.wheel ?? [1, 30]}
						cents={cents}
						spun={landed !== null}
						spinning={spinning}
						ready={active}
					/>
				</>
			)}
			<div className="pill">
				<Flame size={15} /> Serie {t.jar.streak} · <ShieldCheck size={15} />{" "}
				Jolly {t.jar.jolly}/2
			</div>
			{!asking && (
				<small>
					Da {(d?.wheel ?? [1, 30]).join(" a ")} € · ruota simbolica,
					probabilità decrescenti
				</small>
			)}
			{asking ? (
				<small>
					Risposta giusta: 1–15 €. Sbagliata o fuori tempo: 10–30 €.
				</small>
			) : active ? (
				<>
					<p>
						<Clock3 size={17} /> Scade tra <b>{remaining}</b>
					</p>
					<button
						type="button"
						className="primary"
						disabled={busy || spinning || !left || !navigator.onLine}
						onClick={() =>
							act(
								quiz?.state === "ready"
									? "ask"
									: cents === null
										? "reveal"
										: "confirm",
							)
						}
					>
						{quiz?.state === "ready" ? (
							<Lightbulb />
						) : cents === null || spinning ? (
							<RotateCw />
						) : (
							<Check />
						)}
						{spinning
							? "La ruota gira…"
							: busy
								? "Verifica in corso…"
								: quiz?.state === "ready"
									? "Rispondi alla domanda"
									: cents === null
										? "Gira la ruota"
										: `Conferma giroconto di ${money(cents)}`}
					</button>
					<small>
						{quiz?.state === "ready"
							? "Hai 30 secondi, in inglese. Risposta giusta: ruota da 1 a 15 €. Sbagliata: da 10 a 30 €."
							: cents === null || spinning
								? "Scopri quanto mettere da parte oggi."
								: "Registra solo un giroconto già fatto. L’app non sposta denaro. Hai 10 minuti per annullare."}
					</small>
					{waiting &&
						quiz?.state === "done" &&
						quiz.choice !== null &&
						!quiz.correct &&
						!quiz.reported && (
							<button
								type="button"
								className="undo"
								disabled={busy || spinning || !navigator.onLine}
								onClick={() => act("report")}
							>
								<Flag size={18} /> Domanda sbagliata? Segnala
							</button>
						)}
				</>
			) : (
				<>
					<h2>{d ? state[d.status] : "Ancora nessuna estrazione"}</h2>
					{undo > 0 && (
						<button
							type="button"
							className="undo"
							disabled={busy || !navigator.onLine}
							onClick={() => act("undo")}
						>
							<Undo2 size={18} /> Annulla conferma · {Math.floor(undo / 60)}:
							{String(undo % 60).padStart(2, "0")}
						</button>
					)}
				</>
			)}
			{err && <p role="alert">{err}</p>}
			<p>Prossima estrazione · {fmt(t.due)}</p>
			<div className="grid">
				<div>
					<CalendarDays />
					Questo mese<strong>{money(t.month)}</strong>
				</div>
				<div>
					<ShieldCheck />
					Prossimo jolly
					<strong>
						{t.jar.jollyIn === null ? "Al completo" : `Tra ${t.jar.jollyIn}`}
					</strong>
				</div>
			</div>
			<small>
				Totali basati sulle conferme manuali, per data di estrazione.
			</small>
			{!subscribed && (
				<a href="#Impostazioni">
					<BellOff size={17} /> Notifiche disattivate
				</a>
			)}
		</div>
	);
}
function Statistics() {
	const [s, set] = useState<ReturnType<typeof stats>>(),
		[err, error] = useState("");
	useEffect(() => {
		api<ReturnType<typeof stats>>("stats")
			.then(set)
			.catch((e) => error(message(e)));
	}, []);
	if (!s) return <p>{err || "Caricamento…"}</p>;
	return (
		<>
			<p>I versamenti sono attribuiti alla data locale di estrazione.</p>
			<div className="grid">
				{Object.entries({
					"Totale storico": money(s.total),
					Oggi: money(s.today),
					Mese: money(s.month),
					Anno: money(s.year),
					"Conferme sugli esiti": `${s.confirmed} su ${s.confirmed + s.expired}`,
					"Serie corrente": s.jar.streak,
					"Serie record": s.jar.record,
					"Risposte esatte": `${s.answers.right} su ${s.answers.total}`,
					"Domande segnalate": s.answers.reported,
					"Jolly usati": s.jar.saved,
					"Barattoli crepati": s.jar.cracks,
					"Max confermato": money(s.best),
				}).map(([k, v]) => (
					<div key={k}>
						{k}
						<strong>{v}</strong>
					</div>
				))}
			</div>
			<section>
				<h2>Totale nel tempo</h2>
				{s.series.length ? (
					<>
						<svg
							viewBox="0 0 310 120"
							role="img"
							aria-label={`Conferme cumulative fino a ${money(s.total)}`}
						>
							<polyline
								fill="none"
								stroke="#dfbd79"
								strokeWidth="3"
								points={
									"2,116 " +
									s.series
										.map(({ value }, i) =>
											[
												((i + 1) * 306) / s.series.length + 2,
												116 - (110 * value) / s.total,
											].join(","),
										)
										.join(" ")
								}
							/>
						</svg>
						<small>
							{s.series[0].date} → {s.series.at(-1)?.date} · {money(s.total)}
						</small>
					</>
				) : (
					"Nessuna conferma"
				)}
			</section>
			<section>
				<h2>Frequenza degli importi</h2>
				{s.distribution.map(
					(v, i) =>
						v > 0 && (
							<div className="bar" key={i + 1}>
								{i + 1} €{" "}
								<span
									style={{
										width: `${(68 * v) / Math.max(...s.distribution)}%`,
									}}
								/>{" "}
								{v}
							</div>
						),
				)}
				{!s.max && "Nessuna estrazione"}
			</section>
		</>
	);
}
function Archive({ timezone }: { timezone: string }) {
	const [query, filter] = useState(""),
		[page, move] = useState(1),
		[err, error] = useState("");
	type List = { rows: DrawView[]; more: boolean };
	const [data, set] = useState<List>();
	useEffect(() => {
		let alive = true;
		set(undefined);
		error("");
		api<List>(`history?page=${page}&${query}`)
			.then((v) => {
				if (alive) set(v);
			})
			.catch((e) => {
				if (alive) error(message(e));
			});
		return () => {
			alive = false;
		};
	}, [page, query]);
	return (
		<>
			<form
				className="filters"
				onChange={(e) => {
					const params = new URLSearchParams();
					new FormData(e.currentTarget).forEach((v, k) => {
						if (v) params.set(k, String(v));
					});
					filter(params.toString());
					move(1);
				}}
			>
				<select aria-label="Mese" name="month">
					<option value="">Mese</option>
					{Array.from({ length: 12 }, (_, i) => (
						<option key={i + 1}>{String(i + 1).padStart(2, "0")}</option>
					))}
				</select>
				<select aria-label="Anno" name="year">
					<option value="">Anno</option>
					{Array.from(
						{ length: Math.max(1, new Date().getFullYear() - 2024) },
						(_, i) => (
							<option key={2025 + i}>{2025 + i}</option>
						),
					)}
				</select>
				<select aria-label="Stato" name="status">
					<option value="">Stato</option>
					{Object.entries(state).map(([k, v]) => (
						<option key={k} value={k}>
							{v}
						</option>
					))}
				</select>
			</form>
			{err ||
				(!data
					? "Caricamento…"
					: !data.rows.length
						? "Nessuna estrazione trovata."
						: data.rows.map((d) => (
								<section key={d.id}>
									<div className="row">
										<b>{d.local_date.split("-").reverse().join("/")}</b>
										<strong>
											{d.amount_cents === null ? "?" : money(d.amount_cents)}
										</strong>
									</div>
									{d.amount_cents === null
										? "Da scoprire"
										: rarity(d.amount_cents)}
									{d.quiz?.state === "done" &&
										` · ${d.quiz.reported ? "Segnalata" : d.quiz.correct ? "Risposta esatta" : "Risposta sbagliata"}`}
									{d.malus_level > 0 && ` · Malus ${d.malus_level}`}
									<small>
										{state[d.status]}{" "}
										{d.confirmed_at &&
											new Date(d.confirmed_at).toLocaleString("it-IT", {
												timeZone: timezone,
											})}
									</small>
								</section>
							)))}
			<div className="row">
				<button
					type="button"
					aria-label="Indietro"
					disabled={page === 1}
					onClick={() => move(page - 1)}
				>
					<ChevronLeft />
				</button>
				{page}
				<button
					type="button"
					aria-label="Avanti"
					disabled={!data?.more}
					onClick={() => move(page + 1)}
				>
					<ChevronRight />
				</button>
			</div>
			<a href={`/api/history?format=csv&${query}`}>
				<Download /> Esporta CSV
			</a>
		</>
	);
}
function Preferences({
	t,
	refresh,
}: {
	t: Today;
	refresh: () => Promise<void>;
}) {
	const [info, set] = useState("");
	return (
		<>
			<form
				className="box"
				onSubmit={async (e) => {
					e.preventDefault();
					try {
						await api(
							"settings",
							"PATCH",
							Object.fromEntries(new FormData(e.currentTarget)),
						);
						await refresh();
						set(
							"Orario salvato. L’estrazione in corso mantiene la sua scadenza.",
						);
					} catch (e) {
						set(message(e));
					}
				}}
			>
				<label>
					Orario di estrazione
					<input
						type="time"
						required
						name="draw_time_local"
						defaultValue={t.draw_time_local}
					/>
				</label>
				<label>
					Promemoria se non hai confermato (vuoto per disattivarlo)
					<input
						type="time"
						name="reminder_time_local"
						defaultValue={t.reminder_time_local}
					/>
				</label>
				<label>
					Fuso orario IANA
					<input
						required
						list="zones"
						name="timezone"
						defaultValue={t.timezone}
					/>
				</label>
				<datalist id="zones">
					{Intl.supportedValuesOf("timeZone").map((z) => (
						<option key={z}>{z}</option>
					))}
				</datalist>
				<button type="submit" className="primary">
					Salva impostazioni
				</button>
				<div role="status">{info}</div>
			</form>
			<Push />
			<section>
				<h2>Domanda del giorno</h2>
				<p>
					Una domanda in inglese, 30 secondi. Se rispondi bene la ruota va da 1
					a 15 €, altrimenti da 10 a 30 €. Il tempo parte quando la apri.
				</p>
				<p>
					Se la risposta indicata è sbagliata, segnalala prima di girare: hai
					comunque la ruota da 1 a 15 €. La domanda non tocca serie, jolly e
					barattolo.
				</p>
				<small>
					Domande da Open Trivia Database, licenza CC BY-SA 4.0, selezionate e
					corrette.
				</small>
			</section>
			<section>
				<h2>Serie, jolly e barattolo</h2>
				<p>
					Il barattolo parte da Bronzo e diventa Argento a 10 conferme, Oro a 25
					e Diamante a 50.
				</p>
				<p>
					Ogni 7 conferme di fila guadagni un jolly, fino a 2. Se salti un
					giorno se ne usa uno da solo e la serie resta salva.
				</p>
				<p>
					Senza jolly il barattolo si crepa: scende di un livello e la serie
					riparte da zero. L’importo del giorno dopo non aumenta.
				</p>
			</section>
			<section>
				<h2>Installa spicci.</h2>Su iPhone apri il sito in Safari, tocca
				Condividi e scegli “Aggiungi alla schermata Home”. Su Android scegli
				“Installa app” dal menu di Chrome.
			</section>
			<button
				type="button"
				onClick={async () => {
					try {
						await api("auth/logout", "POST");
						location.replace("/");
					} catch (e) {
						set(message(e));
					}
				}}
			>
				<LogOut /> Esci
			</button>
		</>
	);
}
const tabs = [
	["Oggi", House],
	["Statistiche", ChartNoAxesCombined],
	["Storico", History],
] as const;
function App() {
	const [t, set] = useState<Today>(),
		[page, go] = useState(location.hash.slice(1) || "Oggi"),
		[err, error] = useState(""),
		[auth, login] = useState(true);
	const version = useRef(0);
	const refresh = useCallback(async () => {
		const n = ++version.current;
		try {
			const data = await api<Today>("today");
			if (n === version.current) {
				set(data);
				error("");
				login(true);
			}
		} catch (e) {
			if (n === version.current) error(message(e));
		}
	}, []);
	useEffect(() => {
		function route() {
			go(location.hash.slice(1) || "Oggi");
			window.scrollTo(0, 0);
			void refresh();
		}
		function expire() {
			version.current++;
			set(undefined);
			login(false);
			error("");
		}
		function offline() {
			error("Sei offline. Le conferme richiedono una connessione.");
		}
		const events = {
			hashchange: route,
			expired: expire,
			online: refresh,
			focus: refresh,
			offline,
		};
		for (const [k, f] of Object.entries(events)) window.addEventListener(k, f);
		void refresh();
		const timer = setInterval(() => {
			if (!document.hidden && auth) void refresh();
		}, 30000);
		return () => {
			clearInterval(timer);
			for (const [k, f] of Object.entries(events))
				window.removeEventListener(k, f);
		};
	}, [refresh, auth]);
	if (!auth) return <Login done={() => void refresh()} />;
	return (
		<main>
			<header>
				<Brand />
				<a href="#Impostazioni" aria-label="Impostazioni">
					<Settings />
				</a>
			</header>
			{err && (
				<button type="button" onClick={refresh}>
					{err} Riprova
				</button>
			)}
			{!t ? (
				""
			) : page === "Oggi" ? (
				<Home key={t.draw?.id} t={t} refresh={refresh} />
			) : (
				<>
					<h1>{page}</h1>
					{page === "Statistiche" ? (
						<Statistics />
					) : page === "Storico" ? (
						<Archive timezone={t.timezone} />
					) : (
						<Preferences t={t} refresh={refresh} />
					)}
				</>
			)}
			<nav>
				{tabs.map(([name, Icon]) => (
					<a
						key={name}
						href={`#${name}`}
						aria-current={page === name ? "page" : undefined}
					>
						<Icon />
						{name}
					</a>
				))}
			</nav>
		</main>
	);
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
