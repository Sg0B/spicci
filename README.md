# spicci.

Il caso decide. Tu risparmi.

PWA italiana per una sola persona. Il totale somma esclusivamente giroconti confermati a mano. Nessun accesso alla banca. Il server crea un’estrazione per giorno locale quando dovuta. La ruota mostra un esito già deciso dal server e ha settori simbolici.

## Avvio rapido

Servono Node.js 24 LTS e npm. Dalla radice del progetto eseguire

```sh
npm ci
npm run demo
```

Aprire http://localhost:3000 e usare la password di sola demo `solo-demo-locale`. La demo ascolta sul loopback, utilizza `data/demo`, un orario di mezzanotte e uno storico iniziale separato. Per la demo vengono rigenerate le chiavi push e di sessione a ogni avvio. Per provare notifiche persistenti usare la configurazione reale descritta in [DEPLOY.md](DEPLOY.md). La demo non va pubblicata.

## Verifiche

```sh
npm run lint
npm run typecheck
npm run build
npm test
npm run simulate
npx playwright install --with-deps chromium
npm run e2e
```

Se Chromium è già installato, saltare il download e usare ad esempio `CHROMIUM=/usr/bin/chromium npm run e2e`. Il test apre un server temporaneo sulla porta locale 3791 e usa SQLite in memoria. La simulazione da 100.000 campioni è descrittiva e non determina l’esito della CI. Il test push genera vere chiavi, firma e cifra la richiesta, poi simula il trasporto. Gli eventi del service worker sono riprodotti in un ambiente isolato. I test sul dispositivo fisico restano separati.

## Struttura e scelte

- `server/core.ts` gestisce migrazione, scrypt, campionamento e riconciliazione. Si converte q in una frazione n/d e si usano pesi interi n^i × d^(N−1−i) per importi da 1 a 30 €. Il fattore comune eliminato non cambia la distribuzione. Il campionamento usa randomBytes con rigetto.
- `migrations/001.sql` impone unicità per giorno, importi in centesimi e immutabilità degli esiti conclusi. Timestamp in millisecondi UTC. Le operazioni usano BEGIN IMMEDIATE e un orologio iniettabile.
- `server/app.ts` offre API Fastify, sessioni di 30 giorni, cookie HttpOnly SameSite Strict e Secure in produzione, verifica Origin e header X-Spicci sulle mutazioni. Il proxy atteso è Caddy, un solo hop fidato. Non esporre direttamente il backend.
- `server/main.ts` riconcilia all’avvio e ogni minuto. Anche le letture pertinenti riconciliano gli esiti. Ogni esito scade al successivo orario impostato, indipendentemente dalla conferma e dalla consegna push. Se resterebbero meno di quattro ore si attende l’orario seguente. All’ora ripetuta si sceglie la prima occorrenza. Se l’ora manca, Luxon la sposta in avanti del salto. Un ritardo accorcia solo l’esito del giorno e non sposta i successivi. Un cambio di orario non modifica la scadenza dell’esito in corso. I giorni assenti non contano.
- `server/jar.ts` ricava serie, jolly e livello rileggendo lo storico, senza salvarli. Bronzo, Argento da 10 conferme, Oro da 25, Diamante da 50. Un jolly ogni 7 conferme consecutive, massimo 2, usato da solo quando un esito scade. Senza jolly si scende all’inizio del livello precedente e la serie si azzera. `malus_level` resta nel database per lo storico e vale 0 nei nuovi esiti. Le statistiche usano la data di estrazione e calcolano la percentuale sulle sole estrazioni concluse.
- `server/push.ts` accoda per dispositivo al momento della creazione. Gli invii falliti ripartono dopo 1, 2, 4 minuti fino a un massimo di 64 minuti tra tentativi. I destinatari 404/410 sono rimossi. Gli esiti conclusi vengono ignorati. In caso di arresto tra invio e registrazione il provider può ricevere due richieste. Il tag della notifica è stabile per estrazione.
- Ogni nuova estrazione ha una domanda di `trivia/questions.json`, mai ripetuta finché non finiscono. I 30 secondi partono quando viene aperta e li misura il server, con 3 secondi di tolleranza per la rete. Risposta esatta: ruota da 1 a 15 €. Sbagliata o fuori tempo: da 10 a 30 €. L’importo viene estratto solo dopo la risposta. Segnalare una domanda sbagliata prima di girare dà la ruota da 1 a 15 €. Il CSV riporta l’identificativo delle domande segnalate.
- L’importo resta sul server finché non si gira la ruota (`revealed_at`). Le notifiche non lo contengono mai. La conferma si può annullare per 10 minuti, entro la scadenza. Alle 20:00, orario modificabile, parte un promemoria se manca la conferma.
- `migrations/002.sql` e `003.sql` vengono applicate all’avvio in transazione. Fare un backup prima dell’aggiornamento.
- `web/` contiene React, manifest e service worker. La cache è limitata a risorse statiche. Offline non sono accodate conferme. Il click sulla notifica apre Oggi.
- `scripts/`, `tests/` e `.github/workflows/ci.yml` contengono strumenti locali, test e CI senza pubblicazione automatica.

## Limiti operativi

Un’unica replica, un utente, un volume locale. Il cambio di password nel file di ambiente dopo la prima inizializzazione non altera l’hash registrato. Le notifiche sono associate al dispositivo e restano attive dopo il logout. Prima di lasciare un dispositivo condiviso, disattivarle nelle impostazioni. Il contenuto può essere visibile sulla schermata di blocco.
