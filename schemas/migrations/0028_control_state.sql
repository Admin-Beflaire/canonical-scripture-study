-- Maintenance Control private state of the isolated target. Study never queries these tables.
-- Initialize a new empty D1 with 0025 onward; no existing task or release record is copied.
-- Control owns the meaning; Data declares the evidence tables these records refer to.

CREATE TABLE control_task (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  requester TEXT NOT NULL CHECK (length(requester) > 0),
  request_key TEXT NOT NULL CHECK (length(request_key) BETWEEN 1 AND 200),
  instruction TEXT NOT NULL CHECK (length(instruction) BETWEEN 1 AND 4000),
  scope_json TEXT NOT NULL CHECK (json_valid(scope_json) AND json_type(scope_json) = 'object'),
  basis_digest TEXT NOT NULL CHECK (length(basis_digest) = 64 AND basis_digest NOT GLOB '*[^0-9a-f]*'),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  state TEXT NOT NULL CHECK (state IN ('queued','running','paused','blocked','checked','completed','cancelled','superseded')),
  quality_ref TEXT CHECK (quality_ref IS NULL OR length(quality_ref) > 0),
  scope_ref TEXT CHECK (scope_ref IS NULL OR length(scope_ref) > 0),
  outcome_json TEXT NOT NULL CHECK (json_valid(outcome_json) AND json_type(outcome_json) = 'object'),
  UNIQUE(requester, request_key)
) STRICT;
CREATE INDEX control_task_state ON control_task(state);

CREATE TRIGGER control_task_identity BEFORE UPDATE OF id, requester, request_key, instruction, scope_json, basis_digest ON control_task
BEGIN SELECT RAISE(ABORT, 'Task identity and scope are immutable'); END;
CREATE TRIGGER control_task_revision BEFORE UPDATE ON control_task
WHEN NEW.revision <> OLD.revision + 1
BEGIN SELECT RAISE(ABORT, 'Task revision must advance by one'); END;
CREATE TRIGGER control_task_terminal BEFORE UPDATE ON control_task
WHEN OLD.state IN ('completed','cancelled','superseded')
BEGIN SELECT RAISE(ABORT, 'Finished task is immutable'); END;
CREATE TRIGGER control_task_keep BEFORE DELETE ON control_task
BEGIN SELECT RAISE(ABORT, 'Task records are retained'); END;

CREATE TABLE control_job (
  task_id TEXT NOT NULL REFERENCES control_task(id),
  task_revision INTEGER NOT NULL CHECK (task_revision >= 1),
  unit_id TEXT NOT NULL CHECK (length(unit_id) BETWEEN 1 AND 200),
  attempt INTEGER NOT NULL CHECK (attempt >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('acquire','prepare','quality','analyse')),
  input_basis TEXT NOT NULL CHECK (length(input_basis) = 64 AND input_basis NOT GLOB '*[^0-9a-f]*'),
  run_id TEXT CHECK (run_id IS NULL OR length(run_id) > 0),
  state TEXT NOT NULL CHECK (state IN ('intended','dispatched','running','succeeded','failed','cancelled')),
  result_ref TEXT CHECK (result_ref IS NULL OR length(result_ref) > 0),
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  PRIMARY KEY(task_id, unit_id, attempt),
  CHECK (state IN ('intended','cancelled') OR run_id IS NOT NULL)
) STRICT;
CREATE TRIGGER control_job_identity BEFORE UPDATE OF task_id, task_revision, unit_id, attempt, kind, input_basis ON control_job
BEGIN SELECT RAISE(ABORT, 'Job identity is immutable'); END;
CREATE TRIGGER control_job_run BEFORE UPDATE OF run_id ON control_job
WHEN OLD.run_id IS NOT NULL AND NEW.run_id IS NOT OLD.run_id
BEGIN SELECT RAISE(ABORT, 'Job run identity is immutable'); END;
CREATE TRIGGER control_job_terminal BEFORE UPDATE ON control_job
WHEN OLD.state IN ('succeeded','failed','cancelled')
BEGIN SELECT RAISE(ABORT, 'Finished job is immutable'); END;

-- Current exclusions. The durable withdrawal records outside D1 are authoritative after a restore.
CREATE TABLE control_exclusion (
  source_or_component_id TEXT NOT NULL CHECK (length(source_or_component_id) > 0),
  decision_ref TEXT NOT NULL CHECK (length(decision_ref) > 0),
  task_id TEXT NOT NULL REFERENCES control_task(id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  active INTEGER NOT NULL CHECK (active IN (0,1)),
  PRIMARY KEY(source_or_component_id, decision_ref)
) STRICT;
CREATE INDEX control_exclusion_active ON control_exclusion(active, source_or_component_id);
CREATE TRIGGER control_exclusion_identity BEFORE UPDATE OF source_or_component_id, decision_ref, task_id ON control_exclusion
BEGIN SELECT RAISE(ABORT, 'Exclusion identity is immutable'); END;
CREATE TRIGGER control_exclusion_keep BEFORE DELETE ON control_exclusion
BEGIN SELECT RAISE(ABORT, 'Exclusions are retained; deactivate by instruction'); END;

-- One publication attempt of one scope, bound to a task revision. The immutable intent and
-- terminal receipt outside D1 are authoritative; this row serializes attempts and is what the
-- guarded transaction commits with the scope change.
CREATE TABLE control_attempt (
  attempt_id TEXT PRIMARY KEY NOT NULL CHECK (length(attempt_id) = 64 AND attempt_id NOT GLOB '*[^0-9a-f]*'),
  scope_id TEXT NOT NULL REFERENCES scope(id),
  task_id TEXT NOT NULL REFERENCES control_task(id),
  task_revision INTEGER NOT NULL CHECK (task_revision >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('publish','restore','correct')),
  attempt INTEGER NOT NULL CHECK (attempt >= 1),
  intent_digest TEXT NOT NULL CHECK (length(intent_digest) = 64 AND intent_digest NOT GLOB '*[^0-9a-f]*'),
  expected_basis TEXT CHECK (expected_basis IS NULL OR length(expected_basis) = 64),
  resulting_basis TEXT NOT NULL CHECK (length(resulting_basis) = 64),
  state TEXT NOT NULL CHECK (state IN ('intended','committed','rejected')),
  -- 1 once the terminal receipt outside D1 is stored and verified for a decided attempt.
  settled INTEGER NOT NULL DEFAULT 0 CHECK (settled IN (0,1) AND (settled = 0 OR state <> 'intended')),
  UNIQUE(task_id, task_revision, scope_id, kind, attempt)
) STRICT;
-- No later publication of a scope until its open attempt has a verified outcome; opening the next
-- attempt also requires every decided attempt of the scope to be settled (see `open`).
CREATE UNIQUE INDEX control_attempt_open ON control_attempt(scope_id) WHERE state = 'intended';
CREATE TRIGGER control_attempt_identity BEFORE UPDATE OF attempt_id, scope_id, task_id, task_revision,
  kind, attempt, intent_digest, expected_basis, resulting_basis ON control_attempt
BEGIN SELECT RAISE(ABORT, 'Attempt identity is immutable'); END;
CREATE TRIGGER control_attempt_final BEFORE UPDATE OF state ON control_attempt
WHEN OLD.state <> 'intended'
BEGIN SELECT RAISE(ABORT, 'A decided attempt never changes'); END;
CREATE TRIGGER control_attempt_settled BEFORE UPDATE OF settled ON control_attempt
WHEN NEW.settled < OLD.settled
BEGIN SELECT RAISE(ABORT, 'A settled attempt stays settled'); END;
CREATE TRIGGER control_attempt_keep BEFORE DELETE ON control_attempt
BEGIN SELECT RAISE(ABORT, 'Attempt records are retained'); END;

-- A guarded transaction inserts a boolean here. Anything but 1 aborts the whole batch, so every
-- statement of a publication can be checked; nothing is stored.
CREATE VIEW control_guard AS SELECT 1 AS ok WHERE 0;
CREATE TRIGGER control_guard_check INSTEAD OF INSERT ON control_guard
WHEN NEW.ok IS NOT 1
BEGIN SELECT RAISE(ABORT, 'Publication guard failed'); END;
