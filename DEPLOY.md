# Rilascio su VPS Aruba con Caddy esistente

Questa procedura è destinata all’operatore. Nessun comando richiede di ricreare lo stack di Caddy. Eseguire i comandi Compose solo dalla radice di spicci. Usare Docker Engine con BuildKit, Compose v2 recente e un’unica replica. Il servizio non pubblica porte. Il volume nominato è `spicci_db` con il nome progetto predefinito.

## 1. Verifiche preliminari

Copiare i sorgenti ad esempio in `/opt/sourlemon/sources/spicci`. Preservare i file nascosti. Verificare spazio per immagini, cache e backup, RAM disponibile durante la build e sincronizzazione dell’orologio. Se il VPS è già carico, costruire l’immagine su una macchina con la stessa architettura e trasferirla con docker save/load. Non aumentare il numero di repliche.

```sh
docker compose version
docker ps --format 'table {{.Names}}\t{{.Networks}}\t{{.Ports}}'
docker system df
df -h
free -h
timedatectl status
read -r -p "Container Caddy esistente: " CADDY
docker inspect "$CADDY" --format '{{json .NetworkSettings.Networks}} {{json .Mounts}} {{json .Config.Cmd}}'
```

Individuare una rete bridge condivisibile di Caddy, controllarne isolamento, accesso in uscita verso i servizi push e assenza di conflitti con l’alias spicci-app. Non collegare l’app a una rete non fidata. Verificare che il nome progetto e il volume non appartengano ad altri servizi. Con Cloudflare creare o verificare A e, solo se funzionante, AAAA per il dominio scelto. Usare DNS only per il primo collaudo oppure TLS Full (strict) con cache disabilitata per API e service worker. Verificare che il dominio sia libero e il certificato gestibile da Caddy.

## 2. Segreti e prima build

Generare il file una volta da una macchina fidata con Node 24, anche in locale prima del trasferimento sicuro. Il comando non sovrascrive un file esistente.

```sh
npm ci
node scripts/init.ts
chmod 600 .env
```

In alternativa, senza Node sul VPS, usare lo stesso script via container da una directory contenente i sorgenti e priva di node_modules.

```sh
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/src" -w /tmp node:24-bookworm-slim sh -ec 'mkdir /tmp/init && cd /tmp/init && cp /src/package*.json /src/.env.example /src/scripts/init.ts . && npm ci --omit=dev && node init.ts && cp -n .env /src/.env'
```

Completare `.env` in un editor protetto.

| Variabile | Valore |
|---|---|
| ORIGIN | Origine HTTPS esatta, senza slash finale, proposta https://spicci.sourlemon.cloud |
| CADDY_NETWORK | Nome reale della rete Docker esterna verificata |
| VAPID_SUBJECT | URI mailto con indirizzo di contatto gestito |
| VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY | Coppia generata da conservare anche nei successivi rilasci |
| SESSION_SECRET | Segreto generato, almeno 32 caratteri. Ruotarlo invalida le sessioni |
| INITIAL_PASSWORD | Password iniziale generata. Salvarla in un password manager prima dell’avvio |
| COEFFICIENT | 0.80 di default, strettamente tra 0 e 1, con punto decimale |

Non salvare il file in Git o in log. Proteggere anche il socket Docker. Tenere una copia cifrata separata delle chiavi. Dopo l’inizializzazione svuotare INITIAL_PASSWORD e ricreare solo app. Così un volume mancante causa un errore invece di inizializzare dati nuovi.

```sh
docker compose config -q
docker compose build app
docker compose up -d --no-build --wait app
docker compose ps
docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>r.text()).then(console.log)"
```

Per una rete aziendale con CA privata, BuildKit accetta il secret facoltativo npm_ca con un bundle PEM attendibile durante la build. Non disabilitare la verifica TLS. Evitare build simultanee sul VPS da 2 vCPU e 4 GB. La prima estrazione nasce già all’avvio se l’ora locale è trascorsa.

## 3. Caddy e collaudo HTTPS

Salvare una copia della configurazione esistente. Aggiungere solo il blocco seguente adattando il dominio.

```caddy
spicci.sourlemon.cloud {
    reverse_proxy spicci-app:3000
}
```

Controllare il percorso interno dal mount e il metodo di gestione in uso. Per Caddyfile montato e reload via CLI, nella stessa shell del passo 1, eseguire

```sh
read -r -p "Percorso Caddyfile nel container: " CFG
docker exec "$CADDY" caddy validate --config "$CFG" --adapter caddyfile &&
docker exec "$CADDY" caddy reload --config "$CFG" --adapter caddyfile
curl -fsS https://spicci.sourlemon.cloud/healthz
curl -si https://spicci.sourlemon.cloud/api/today
```

Adattare i due URL se il dominio cambia. Attesi JSON ok e HTTP 401 con no-store sulla seconda richiesta. Verificare gli altri host prima e dopo. Non riavviare Caddy o servizi estranei. In caso di problemi ripristinare il blocco precedente, validare e ricaricare.

1. Accedere, controllare cookie Secure/HttpOnly/SameSite, orario, fuso e totale. Ricaricare due volte e verificare lo stesso esito. Non confermare dati fittizi in produzione.
2. Su iPhone con iOS 16.4+ usare Safari, Condividi, Aggiungi alla schermata Home. Aprire dall’icona, accedere e attivare le notifiche in Impostazioni. Inviare una prova, mettere in background e toccare la notifica. Verificare ritorno a Oggi e importo invariato.
3. Verificare una vera notifica alla prima estrazione successiva e ripetere con schermo bloccato. La prova non genera estrazioni. Controllare permessi, modalità Full immersion e rete se la consegna ritarda. Dopo un cambio di chiavi occorre disattivare e riattivare la sottoscrizione.
4. Controllare che offline non si possa registrare alcuna conferma. Verificare la prima conferma reale e lo storico dopo riapertura. Controllare i log con `docker compose logs --tail 50 app`.

## 4. Backup e ripristino

Eseguire subito il primo backup. L’API SQLite include i dati WAL e verifica l’integrità. Un file per giorno UTC, retention 14 giorni. Pianificare da crontab dell’operatore con permessi Docker, adattando percorso, PATH e destinazione dei log. Verificare l’esito ogni giorno.

```sh
docker compose exec -T app node scripts/backup.ts
docker compose exec -T app ls -l /data/backup
```

```cron
PATH=/usr/local/bin:/usr/bin:/bin
15 3 * * * cd /opt/sourlemon/sources/spicci && docker compose exec -T app node scripts/backup.ts
```

Il volume da solo non protegge dalla perdita del VPS. Esportare giornalmente il file completo con `docker compose cp app:/data/backup/AAAA-MM-GG.sqlite ./` sostituendo la data. Cifrarlo e trasferirlo su storage separato protetto. Include sessioni e subscription. Custodire separatamente i segreti. Non copiare il solo database live.

Per il ripristino verificare prima il backup in ambiente isolato. Fermare solo spicci, conservare il vecchio database e i file WAL/SHM insieme. Il seguente esempio usa una copia già presente nella directory backup del volume. Per una copia esterna, prima dello stop copiarla in quella directory e verificare che sia leggibile dall’utente node.

```sh
read -r -p "Data UTC del backup (AAAA-MM-GG): " DAY
docker compose stop app
docker compose run --rm --no-deps -e DAY="$DAY" app node --input-type=module - <<'JS'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
const day=process.env.DAY
if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('Data non valida')
const target='/data/spicci.sqlite'
const temp='/data/check-'+Date.now()
fs.copyFileSync('/data/backup/'+day+'.sqlite',temp)
const db=new DatabaseSync(temp)
if(db.prepare('pragma integrity_check').get().integrity_check!=='ok')throw Error('Backup non integro')
console.log(db.prepare('select count(*) as estrazioni from draws').get())
db.exec('delete from sessions; pragma wal_checkpoint(truncate)')
db.close()
const old='/data/precedente-'+Date.now()
fs.mkdirSync(old,{mode:0o700})
for(const suffix of ['','-wal','-shm']){
 if(fs.existsSync(target+suffix))fs.renameSync(target+suffix,old+'/spicci.sqlite'+suffix)
}
fs.renameSync(temp,target)
JS
```

Solo dopo esito positivo avviare con `docker compose up -d --no-build --wait app`. Riconciliare con lo storico atteso tenendo conto dei dati successivi al backup che saranno persi. Le sessioni vengono invalidate. Al riavvio il server riconcilia la data corrente, senza recuperare giorni mancanti.

## 5. Aggiornamento e rollback

Prima di ogni rilascio eseguire un backup, conservare il sorgente e il Compose precedenti e identificare l’immagine funzionante.

```sh
docker compose exec -T app node scripts/backup.ts
docker image tag "$(docker compose images -q app)" spicci:precedente
```

Aggiornare i sorgenti preservando .env e il nome progetto. Eseguire build e up del solo servizio app come al passo 2. In caso di regressione ripristinare i file di configurazione precedenti e usare un override locale.

```sh
printf 'services:\n  app:\n    image: spicci:precedente\n' > rollback.yaml
docker compose -f compose.yaml -f rollback.yaml up -d --no-build --wait app
```

Se lo schema è incompatibile, fermare prima app e ripristinare il backup pre-rilascio con un’immagine compatibile. Controllare healthcheck, login, saldo, storico e notifiche. Non eseguire down con rimozione dei volumi.
