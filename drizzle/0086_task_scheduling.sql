ALTER TABLE job_runs ADD COLUMN parent_run_id uuid REFERENCES job_runs(id) ON DELETE SET NULL,
 ADD COLUMN actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
 ADD COLUMN configuration_snapshot jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN definition_snapshot jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN trigger_kind text NOT NULL DEFAULT 'event',
 ADD COLUMN control_state text NOT NULL DEFAULT 'active' CHECK(control_state IN ('active','paused','stopped')),
 ADD COLUMN blocked_reason text;
--> statement-breakpoint
ALTER TABLE job_runs ADD COLUMN processor_id text;
--> statement-breakpoint
CREATE FUNCTION enforce_task_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE depth integer; stopped boolean;
BEGIN
 IF NEW.parent_run_id IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.parent_run_id::text,86));
  IF (SELECT count(*) FROM job_runs WHERE parent_run_id=NEW.parent_run_id)>=128 THEN RAISE EXCEPTION 'parent_child_limit'; END IF;
  WITH RECURSIVE parents AS (SELECT id,parent_run_id,control_state,1 n FROM job_runs WHERE id=NEW.parent_run_id UNION ALL SELECT j.id,j.parent_run_id,j.control_state,p.n+1 FROM job_runs j JOIN parents p ON j.id=p.parent_run_id WHERE p.n<9) SELECT max(n),bool_or(control_state='stopped') INTO depth,stopped FROM parents;
  IF depth>=8 OR NEW.parent_run_id=NEW.id THEN RAISE EXCEPTION 'parent_depth_limit'; END IF;
  IF stopped THEN RAISE EXCEPTION 'parent_admission_stopped'; END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER task_parent_bound BEFORE INSERT ON job_runs FOR EACH ROW EXECUTE FUNCTION enforce_task_parent();
--> statement-breakpoint
CREATE INDEX job_parent ON job_runs(parent_run_id,created_at,id);
--> statement-breakpoint
CREATE INDEX job_history_page ON job_runs(created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX task_attempt_page ON job_execution_attempts(started_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE task_schedules (
 id uuid PRIMARY KEY, name text NOT NULL,task text NOT NULL,definition_version integer NOT NULL,
 trigger_kind text NOT NULL CHECK(trigger_kind IN ('cron','interval')),cron text,interval_minutes integer,
 timezone text NOT NULL,enabled boolean NOT NULL,missed text NOT NULL CHECK(missed IN ('skip','run_once')),
 payload jsonb NOT NULL,configuration jsonb NOT NULL,actor_user_id uuid REFERENCES users(id),
 revision integer NOT NULL DEFAULT 0,next_run timestamptz NOT NULL,last_run timestamptz,reason text,
 preset_key text UNIQUE,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX task_schedule_due ON task_schedules(next_run,id) WHERE enabled;
--> statement-breakpoint
CREATE TABLE task_schedule_occurrences (
 schedule_id uuid NOT NULL REFERENCES task_schedules(id) ON DELETE CASCADE,scheduled_at timestamptz NOT NULL,
 run_id uuid REFERENCES job_runs(id) ON DELETE SET NULL,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(schedule_id,scheduled_at)
);
--> statement-breakpoint
CREATE TABLE task_workers (id uuid PRIMARY KEY,heartbeat_at timestamptz NOT NULL,handlers jsonb NOT NULL,draining boolean NOT NULL DEFAULT false);
--> statement-breakpoint
INSERT INTO system_settings(key,value) VALUES('tasks.platform.v1','{"version":1,"revision":0,"timezone":"UTC","paused":false,"historyDays":30}') ON CONFLICT DO NOTHING;
