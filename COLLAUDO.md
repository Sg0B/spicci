# Collaudo locale di spicci. v1.1

Ambiente Linux isolato, Node 24, Chromium headless, Docker rootless e Compose v2. Nessun accesso al VPS. I dati di prova non fanno parte del pacchetto.

| Controllo | Risultato |
|---|---|
| Biome, TypeScript, Vite, npm audit | Superati, zero vulnerabilità note al momento del controllo |
| Test Node | 8 superati, 0 saltati |
| Pesi | Verificati entrambi gli estremi di ciascun intervallo di campionamento per tutti i livelli |
| Domanda del giorno | Esatta, sbagliata, fuori tempo, segnalata, mai aperta, passi saltati e domande esaurite |
| Serie, jolly e barattolo | Soglie, massimo di jolly, salto coperto e scoperto, discesa di livello, annullamento e riavvio |
| Scadenze | Conferma a −1 ms, rifiuto a 0 ms, cambio ora legale e solare, cambio orario e downtime |
| Integrità | Due scheduler su connessioni indipendenti, refresh, conferme duplicate, totale, sessione e CSRF |
| Web Push | Firma VAPID e cifratura reali, trasporto simulato, errore 503 intenzionale, retry, 404/410, TTL e deduplica. Eventi push e click simulati |
| Playwright | Login, viste a 320/375/390/430 px, impostazioni, conferma, reload, offline, controllo cache e logout |
| Docker | Build multi-stage con CA locale montata temporaneamente, avvio senza privilegi, healthcheck, ricreazione con volume, backup e apertura della copia ripristinata con integrity_check ok |
| Demo | Avvio e login sul loopback |

La simulazione indicativa di 100.000 estrazioni ordinarie ha dato 4,94938 € di media. Frequenze nelle sei fasce di cinque euro in ordine crescente di importo: 67,433%, 22,095%, 7,050%, 2,379%, 0,788% e 0,255%. I valori cambiano a ogni esecuzione.

## Controlli da completare al rilascio

- Verificare rete Caddy, DNS e TLS reali, risorse del VPS, gestione cron e destinazione cifrata dei backup.
- Verificare installazione su iPhone, autorizzazione, consegna reale dal provider push con PWA chiusa, apertura da notifica e accessibilità con VoiceOver. Chromium non certifica il comportamento di Safari.
- La CI è predisposta. Le verifiche sono state eseguite localmente, senza avviare workflow remoti.
