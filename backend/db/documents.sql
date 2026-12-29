ALTER TABLE reports ADD COLUMN has_pdf INTEGER NOT NULL DEFAULT 0 CHECK(has_pdf IN (0,1));
CREATE TABLE report_files(
 id TEXT PRIMARY KEY, report INTEGER NOT NULL UNIQUE REFERENCES reports(id),
 bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 61440), digest TEXT NOT NULL
);
CREATE TABLE prescription_amendments(
 id INTEGER PRIMARY KEY, rx INTEGER NOT NULL REFERENCES prescriptions(id),
 version INTEGER NOT NULL CHECK(version>=2), author INTEGER NOT NULL REFERENCES users(id),
 reason TEXT NOT NULL, correction TEXT NOT NULL, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(rx,version)
);
CREATE TRIGGER immutable_report BEFORE UPDATE ON reports WHEN OLD.released IS NOT NULL OR OLD.rejection IS NOT NULL
 OR OLD.result IS NOT NEW.result OR OLD.reference IS NOT NEW.reference OR OLD.notes IS NOT NEW.notes
 OR OLD.author<>NEW.author OR OLD.item<>NEW.item OR OLD.version<>NEW.version OR OLD.has_pdf<>NEW.has_pdf
 BEGIN SELECT RAISE(ABORT,'Immutable report'); END;
CREATE TRIGGER immutable_plan BEFORE UPDATE OF source,start,end,instructions,review,replaces_id ON plans
 BEGIN SELECT RAISE(ABORT,'Replace the plan'); END;
CREATE TRIGGER immutable_rx_item BEFORE UPDATE OF rx,medicine,quantity,instructions ON rx_items
 BEGIN SELECT RAISE(ABORT,'Immutable line'); END;
CREATE TRIGGER cancel_obsolete AFTER UPDATE OF status ON plans WHEN NEW.status IN ('cancelled','completed','closed') BEGIN
 UPDATE background_jobs SET status='COMPLETED',updated_at=CURRENT_TIMESTAMP WHERE status='PENDING'
 AND dedupe_key IN ('care:due:'||NEW.id,'care:missed:'||NEW.id,'care:plan:'||NEW.id);
END;
CREATE TRIGGER protect_report_files_UPDATE BEFORE UPDATE ON report_files BEGIN SELECT RAISE(ABORT,'Immutable version'); END;
CREATE TRIGGER protect_report_files_DELETE BEFORE DELETE ON report_files BEGIN SELECT RAISE(ABORT,'Immutable version'); END;
CREATE TRIGGER protect_prescriptions_UPDATE BEFORE UPDATE ON prescriptions BEGIN SELECT RAISE(ABORT,'Immutable version'); END;
CREATE TRIGGER protect_prescriptions_DELETE BEFORE DELETE ON prescriptions BEGIN SELECT RAISE(ABORT,'Immutable version'); END;
CREATE TRIGGER protect_prescription_amendments_UPDATE BEFORE UPDATE ON prescription_amendments BEGIN SELECT RAISE(ABORT,'Immutable version'); END;
CREATE TRIGGER protect_prescription_amendments_DELETE BEFORE DELETE ON prescription_amendments BEGIN SELECT RAISE(ABORT,'Immutable version'); END;
CREATE TRIGGER protect_reports_DELETE BEFORE DELETE ON reports BEGIN SELECT RAISE(ABORT,'Immutable version'); END;
