-- Care records always point to the original consultation or prescription.
CREATE TABLE care_staff(
 user_id INTEGER PRIMARY KEY REFERENCES users, specialty TEXT NOT NULL CHECK(specialty IN ('pharmacist','laboratory')),
 verifier INTEGER NOT NULL DEFAULT 0 CHECK(verifier=0 OR (specialty='laboratory' AND verifier=1))
);
CREATE TABLE care_events(
 id INTEGER PRIMARY KEY, hospital INTEGER REFERENCES hospitals, actor INTEGER REFERENCES users,
 action TEXT NOT NULL, resource INTEGER, reason TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX care_activity ON care_events(hospital,id);
CREATE TABLE care_requests(
 actor INTEGER REFERENCES users, request_key TEXT, fingerprint TEXT NOT NULL, receipt TEXT NOT NULL,
 PRIMARY KEY(actor,request_key)
);
CREATE TABLE care_catalog(
 id INTEGER PRIMARY KEY, hospital INTEGER NOT NULL REFERENCES hospitals,
 kind TEXT NOT NULL CHECK(kind IN ('medicine','test')), name TEXT NOT NULL COLLATE NOCASE,
 generic TEXT, strength TEXT, form TEXT, unit TEXT, category TEXT, sample TEXT,
 minutes INTEGER, fee INTEGER, threshold INTEGER NOT NULL DEFAULT 10, warning INTEGER NOT NULL DEFAULT 30,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), UNIQUE(hospital,kind,name,strength,form)
);
CREATE UNIQUE INDEX test_name ON care_catalog(hospital,name) WHERE kind='test';
CREATE TABLE batches(
 id INTEGER PRIMARY KEY, medicine INTEGER NOT NULL REFERENCES care_catalog, lot TEXT NOT NULL,
 expires TEXT NOT NULL, received INTEGER NOT NULL CHECK(received>0), stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0),
 status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','quarantine','recalled','expired')),
 operator INTEGER NOT NULL REFERENCES users, at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(medicine,lot)
);
CREATE INDEX batch_fefo ON batches(medicine,status,expires,id) WHERE stock>0;
CREATE TABLE rx_items(
 id INTEGER PRIMARY KEY, rx INTEGER NOT NULL REFERENCES prescriptions, medicine INTEGER NOT NULL REFERENCES care_catalog,
 quantity INTEGER NOT NULL CHECK(quantity>0), instructions TEXT NOT NULL,
 filled INTEGER NOT NULL DEFAULT 0 CHECK(filled BETWEEN 0 AND quantity),
 cancelled INTEGER NOT NULL DEFAULT 0, UNIQUE(rx,medicine)
);
CREATE TABLE fills(
 id INTEGER PRIMARY KEY, item INTEGER NOT NULL REFERENCES rx_items, quantity INTEGER NOT NULL CHECK(quantity>0),
 operator INTEGER NOT NULL REFERENCES users, at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE transfers(
 id INTEGER PRIMARY KEY, batch INTEGER NOT NULL REFERENCES batches, destination INTEGER NOT NULL REFERENCES hospitals,
 quantity INTEGER NOT NULL CHECK(quantity>0), status TEXT NOT NULL DEFAULT 'requested'
 CHECK(status IN ('requested','approved','dispatched','received','cancelled','rejected')), at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX transfer_in ON transfers(destination,status);
CREATE TABLE movements(
 id INTEGER PRIMARY KEY, batch INTEGER NOT NULL REFERENCES batches, delta INTEGER NOT NULL, reason TEXT NOT NULL,
 operator INTEGER NOT NULL REFERENCES users, fill INTEGER REFERENCES fills, transfer INTEGER REFERENCES transfers,
 at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(batch,fill), UNIQUE(batch,transfer)
);
CREATE INDEX stock_history ON movements(batch,id);
CREATE TRIGGER apply_movement AFTER INSERT ON movements BEGIN
 UPDATE batches SET stock=stock+NEW.delta WHERE id=NEW.batch;
END;
CREATE TABLE lab_items(
 id INTEGER PRIMARY KEY, appointment INTEGER NOT NULL REFERENCES appointments, group_id TEXT NOT NULL,
 test INTEGER NOT NULL REFERENCES care_catalog, notes TEXT, scheduled TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP,
 status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','scheduled','collected','processing','rejected','submitted','verified','released','cancelled')),
 UNIQUE(group_id,test)
);
CREATE INDEX lab_visit ON lab_items(appointment,status);
CREATE INDEX lab_work ON lab_items(test,status,id);
CREATE TABLE samples(
 id TEXT PRIMARY KEY, item INTEGER NOT NULL REFERENCES lab_items, collector INTEGER NOT NULL REFERENCES users,
 at TEXT DEFAULT CURRENT_TIMESTAMP, rejection TEXT
);
CREATE UNIQUE INDEX single_sample ON samples(item) WHERE rejection IS NULL;
CREATE TABLE reports(
 id INTEGER PRIMARY KEY, item INTEGER NOT NULL REFERENCES lab_items, version INTEGER NOT NULL,
 result TEXT NOT NULL, reference TEXT, notes TEXT, reason TEXT, author INTEGER NOT NULL REFERENCES users,
 at TEXT DEFAULT CURRENT_TIMESTAMP, verified_by INTEGER REFERENCES users, verified_at TEXT, released TEXT,
 rejection TEXT, UNIQUE(item,version), CHECK(released IS NULL OR verified_by IS NOT NULL)
);
CREATE TABLE grants(
 id INTEGER PRIMARY KEY, patient INTEGER NOT NULL REFERENCES users, doctor INTEGER NOT NULL REFERENCES doctor_profiles,
 hospital INTEGER NOT NULL REFERENCES hospitals, category TEXT NOT NULL, purpose TEXT NOT NULL,
 at TEXT DEFAULT CURRENT_TIMESTAMP, expires TEXT NOT NULL, revoked TEXT
);
CREATE INDEX recipient ON grants(doctor,patient,expires);
CREATE TABLE plans(
 id INTEGER PRIMARY KEY, source INTEGER NOT NULL REFERENCES appointments, visit INTEGER UNIQUE REFERENCES appointments,
 start TEXT NOT NULL, end TEXT NOT NULL CHECK(end>=start), instructions TEXT NOT NULL,
 review INTEGER REFERENCES lab_items, remind INTEGER NOT NULL DEFAULT 1, at TEXT DEFAULT CURRENT_TIMESTAMP,
 status TEXT NOT NULL DEFAULT 'awaiting' CHECK(status IN ('awaiting','booked','completed','missed','cancelled','closed')),
 completed TEXT, replaces_id INTEGER UNIQUE REFERENCES plans
);
CREATE UNIQUE INDEX active_plan ON plans(source) WHERE status IN ('awaiting','booked');
CREATE INDEX plans_source ON plans(source);
CREATE INDEX visits_timeline ON appointments(patient_id,hospital_id,appointment_date,id);
CREATE TRIGGER follow_outcome AFTER UPDATE OF status ON appointments
 WHEN NEW.status IN ('completed','cancelled','no_show') BEGIN
 UPDATE plans SET status=CASE NEW.status WHEN 'no_show' THEN 'missed' WHEN 'completed' THEN 'completed'
 WHEN date('now','+330 minutes')>end THEN 'missed' ELSE 'awaiting' END,
 completed=CASE WHEN NEW.status='completed' THEN CURRENT_TIMESTAMP END,
 visit=CASE WHEN NEW.status='cancelled' THEN NULL ELSE NEW.id END
 WHERE visit=NEW.id AND status='booked';
END;
CREATE TRIGGER plan_history AFTER UPDATE OF status,visit ON plans BEGIN
 INSERT INTO care_events(hospital,action,resource,reason)
 SELECT hospital_id,'plan:'||OLD.status||'>'||NEW.status,NEW.id,coalesce(NEW.visit,OLD.visit) FROM appointments WHERE id=NEW.source;
END;
CREATE TRIGGER movements_UPDATE BEFORE UPDATE ON movements BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
CREATE TRIGGER movements_DELETE BEFORE DELETE ON movements BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
CREATE TRIGGER care_events_UPDATE BEFORE UPDATE ON care_events BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
CREATE TRIGGER care_events_DELETE BEFORE DELETE ON care_events BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
