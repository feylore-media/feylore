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
INSERT INTO metadata_enrichment_control(id) VALUES(true) ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO system_settings(key,value) VALUES('tasks.platform.v1','{"version":1,"revision":0,"timezone":"UTC","paused":false,"historyDays":30}') ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO system_settings(key,value) VALUES('maintenance.policy.v1','{"version":1,"revision":0}') ON CONFLICT DO NOTHING;
