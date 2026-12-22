CREATE TABLE draws_new(
 id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users,local_date TEXT NOT NULL,
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 100 AND 3000 AND amount_cents%100=0),
 coefficient REAL NOT NULL CHECK(coefficient>0 AND coefficient<1),
 malus_level INTEGER NOT NULL CHECK(malus_level BETWEEN 0 AND 3),
 status TEXT NOT NULL CHECK(status IN ('PENDING','CONFIRMED','EXPIRED')),
 created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 confirmed_at INTEGER CHECK(confirmed_at>=created_at AND confirmed_at<expires_at),
 revealed_at INTEGER CHECK(revealed_at>=created_at),
 CHECK((status='CONFIRMED')=(confirmed_at IS NOT NULL)),
 UNIQUE(user_id,local_date)
) STRICT;
INSERT INTO draws_new SELECT id,user_id,local_date,amount_cents,coefficient,malus_level,status,created_at,expires_at,confirmed_at,created_at FROM draws;
DROP TABLE draws;
ALTER TABLE draws_new RENAME TO draws;
CREATE INDEX status_idx ON draws(status,id);
CREATE TRIGGER immutable BEFORE UPDATE ON draws WHEN OLD.status='EXPIRED' OR (OLD.status='CONFIRMED' AND NOT(
 NEW.status='PENDING' AND NEW.id=OLD.id AND NEW.user_id=OLD.user_id AND NEW.local_date=OLD.local_date
 AND NEW.amount_cents=OLD.amount_cents AND NEW.coefficient=OLD.coefficient AND NEW.malus_level=OLD.malus_level
 AND NEW.created_at=OLD.created_at AND NEW.expires_at=OLD.expires_at))
BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TABLE outbox_new(id INTEGER PRIMARY KEY,draw_id INTEGER REFERENCES draws,subscription_id INTEGER REFERENCES push_subscriptions ON DELETE CASCADE,kind TEXT NOT NULL DEFAULT 'DRAW' CHECK(kind IN ('DRAW','REMINDER')),status TEXT DEFAULT 'READY',attempts INTEGER DEFAULT 0,next_attempt_at INTEGER,sent_at INTEGER,UNIQUE(draw_id,subscription_id,kind));
INSERT INTO outbox_new(id,draw_id,subscription_id,status,attempts,next_attempt_at,sent_at) SELECT id,draw_id,subscription_id,status,attempts,next_attempt_at,sent_at FROM push_outbox;
DROP TABLE push_outbox;
ALTER TABLE outbox_new RENAME TO push_outbox;
ALTER TABLE settings ADD COLUMN reminder_time_local TEXT NOT NULL DEFAULT '20:00';
PRAGMA user_version=2;
