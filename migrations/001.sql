CREATE TABLE users(id INTEGER PRIMARY KEY CHECK(id=1),password_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE settings(user_id INTEGER PRIMARY KEY REFERENCES users,draw_time_local TEXT NOT NULL,timezone TEXT NOT NULL,updated_at INTEGER NOT NULL);
CREATE TABLE sessions(id_hash TEXT PRIMARY KEY,user_id INTEGER REFERENCES users,expires_at INTEGER NOT NULL);
CREATE TABLE draws(
 id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users,local_date TEXT NOT NULL,
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 100 AND 3000 AND amount_cents%100=0),
 coefficient REAL NOT NULL CHECK(coefficient>0 AND coefficient<1),
 malus_level INTEGER NOT NULL CHECK(malus_level BETWEEN 0 AND 3),
 status TEXT NOT NULL CHECK(status IN ('PENDING','CONFIRMED','EXPIRED')),
 created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL CHECK(expires_at=created_at+86400000),
 confirmed_at INTEGER CHECK(confirmed_at>=created_at AND confirmed_at<expires_at),
 CHECK((status='CONFIRMED')=(confirmed_at IS NOT NULL)),
 UNIQUE(user_id,local_date)
) STRICT;
CREATE INDEX status_idx ON draws(status,id);
CREATE TRIGGER immutable BEFORE UPDATE ON draws WHEN OLD.status!='PENDING'
BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TABLE push_subscriptions(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users,endpoint TEXT NOT NULL UNIQUE,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created_at INTEGER,last_success_at INTEGER);
CREATE TABLE push_outbox(id INTEGER PRIMARY KEY,draw_id INTEGER REFERENCES draws,subscription_id INTEGER REFERENCES push_subscriptions ON DELETE CASCADE,status TEXT DEFAULT 'READY', attempts INTEGER DEFAULT 0,next_attempt_at INTEGER,sent_at INTEGER,UNIQUE(draw_id,subscription_id));
PRAGMA user_version=1;
