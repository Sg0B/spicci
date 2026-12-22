# Domande

`questions.json` contiene 1.000 domande in inglese a quattro risposte: `answer` è quella giusta, `wrong` le tre sbagliate.

## Fonte e licenza

Domande tratte da [Open Trivia Database](https://opentdb.com), licenza [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), tramite la copia [kickturn/opentdb-scraper](https://github.com/kickturn/opentdb-scraper), commit `40221ac` del 28 luglio 2026. `questions.json` resta sotto la stessa licenza.

Modifiche rispetto all'originale: selezione, decodifica dei caratteri HTML, nuovi identificativi, nomi di categoria abbreviati e correzione di refusi. Nessuna risposta giusta è stata cambiata nel significato: le domande con una risposta errata riconosciuta sono state escluse.

## Criteri

- Escluse: vero/falso, doppioni, risposte legate alla data di oggi, politica, geografia e sport locali USA, videogiochi, anime, fumetti e TV.
- Escluse perché errate, contestabili o ambigue, tra le altre: area della sfera (formula del volume), membri dell'ONU (195 invece di 193), cromosomi in una cellula (23 invece di 46), incendio della Casa Bianca (1812 invece di 1814), stemma del re di Spagna (Navarra e Granada entrambe corrette), elemento con il punto di fusione più alto, ultime parole di Cesare in Shakespeare.
- La revisione è stata fatta a lettura, non verificando ogni risposta su una fonte: possono restare errori.
