export const APPLICATION_ID = 0x46464c57;
export const SCHEMA_VERSION = 47;
// Schema 1 is an explicit synthetic prior product schema, not a historic release.
export const MIGRATIONS = [
  { version: 1, sql: `PRAGMA application_id=${APPLICATION_ID};
    CREATE TABLE tracker_meta (format TEXT NOT NULL);
    INSERT INTO tracker_meta VALUES('focusflow-tasks');
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, planned_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','completed','cancelled')),
      created_at TEXT NOT NULL, resolved_at TEXT,
      CHECK((status='pending' AND resolved_at IS NULL) OR (status!='pending' AND resolved_at IS NOT NULL))
    );` },
  { version: 2, sql: 'CREATE INDEX tasks_status_date ON tasks(status, planned_date, created_at);' },
  { version: 3, sql: `CREATE TABLE recurrence_rules (
      id TEXT PRIMARY KEY, title TEXT NOT NULL,
      frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly')),
      start_date TEXT NOT NULL, next_date TEXT, created_at TEXT NOT NULL, stopped_at TEXT
    );
    ALTER TABLE tasks RENAME TO previous_tasks;
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, planned_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','completed','cancelled','missed')),
      created_at TEXT NOT NULL, resolved_at TEXT,
      recurrence_id TEXT REFERENCES recurrence_rules(id),
      UNIQUE(recurrence_id, planned_date),
      CHECK(status!='missed' OR recurrence_id IS NOT NULL),
      CHECK((status='pending' AND resolved_at IS NULL) OR (status!='pending' AND resolved_at IS NOT NULL))
    );
    INSERT INTO tasks(id,title,planned_date,status,created_at,resolved_at)
      SELECT id,title,planned_date,status,created_at,resolved_at FROM previous_tasks;
    DROP TABLE previous_tasks;
    CREATE INDEX tasks_status_date ON tasks(status, planned_date, created_at);` },
  { version: 4, sql: `CREATE TABLE projects (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE milestones (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
      title TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX milestones_project ON milestones(project_id);
    CREATE TABLE project_tickets (
      id TEXT PRIMARY KEY, milestone_id TEXT NOT NULL REFERENCES milestones(id),
      title TEXT NOT NULL, description TEXT NOT NULL, acceptance_criteria TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('backlog','ready','in_progress','review','done','blocked')),
      execution_mode TEXT NOT NULL CHECK(execution_mode='manual'),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX project_tickets_milestone ON project_tickets(milestone_id);` },
  { version: 5, sql: `ALTER TABLE recurrence_rules ADD COLUMN weekdays_mask INTEGER
      CHECK(weekdays_mask IS NULL OR (frequency='weekly' AND typeof(weekdays_mask)='integer' AND weekdays_mask BETWEEN 1 AND 127));` },
  { version: 6, sql: `CREATE TABLE ticket_dependencies (
      ticket_id TEXT NOT NULL REFERENCES project_tickets(id),
      prerequisite_id TEXT NOT NULL REFERENCES project_tickets(id),
      PRIMARY KEY(ticket_id,prerequisite_id), CHECK(ticket_id!=prerequisite_id)
    );
    CREATE TRIGGER ticket_dependencies_insert BEFORE INSERT ON ticket_dependencies BEGIN
      SELECT RAISE(ABORT,'Prerequisites must belong to the same project.')
      WHERE (SELECT m.project_id FROM project_tickets t JOIN milestones m ON m.id=t.milestone_id WHERE t.id=NEW.ticket_id)
        != (SELECT m.project_id FROM project_tickets t JOIN milestones m ON m.id=t.milestone_id WHERE t.id=NEW.prerequisite_id);
      SELECT RAISE(ABORT,'Prerequisites cannot form a cycle.') WHERE EXISTS (
        WITH RECURSIVE reached(id) AS (
          SELECT NEW.prerequisite_id UNION
          SELECT d.prerequisite_id FROM ticket_dependencies d JOIN reached r ON d.ticket_id=r.id
        ) SELECT 1 FROM reached WHERE id=NEW.ticket_id
      );
    END;
    CREATE TRIGGER ticket_dependencies_update BEFORE UPDATE ON ticket_dependencies BEGIN
      SELECT RAISE(ABORT,'Replace prerequisite links instead of updating them.');
    END;` },
  // Preserve the published draft-storage format before changing ticket states.
  { version: 7, sql: `CREATE TABLE plan_drafts (
      project_id TEXT PRIMARY KEY REFERENCES projects(id),
      draft_json TEXT NOT NULL CHECK(json_valid(draft_json))
    );` },
  { version: 8, sql: `CREATE TABLE next_project_tickets (
      id TEXT PRIMARY KEY, milestone_id TEXT NOT NULL REFERENCES milestones(id),
      title TEXT NOT NULL, description TEXT NOT NULL, acceptance_criteria TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('backlog','in_progress','review','done')),
      execution_mode TEXT NOT NULL CHECK(execution_mode='manual'),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      block_reason TEXT NOT NULL DEFAULT '' CHECK(length(block_reason)<=1000)
    );
    INSERT INTO next_project_tickets
      SELECT id,milestone_id,title,description,acceptance_criteria,
        CASE WHEN status IN ('ready','blocked') THEN 'backlog' ELSE status END,
        execution_mode,created_at,updated_at,
        CASE WHEN status='blocked' THEN 'Previously marked Blocked. Explain or clear this blocker when the work can continue.' ELSE '' END
      FROM project_tickets ORDER BY rowid;
    CREATE TEMP TABLE retained_ticket_dependencies AS SELECT ticket_id,prerequisite_id FROM ticket_dependencies;
    DROP TABLE ticket_dependencies;
    DROP TABLE project_tickets;
    ALTER TABLE next_project_tickets RENAME TO project_tickets;
    CREATE INDEX project_tickets_milestone ON project_tickets(milestone_id);
    CREATE TABLE ticket_dependencies (
      ticket_id TEXT NOT NULL REFERENCES project_tickets(id),
      prerequisite_id TEXT NOT NULL REFERENCES project_tickets(id),
      PRIMARY KEY(ticket_id,prerequisite_id), CHECK(ticket_id!=prerequisite_id)
    );
    CREATE TRIGGER ticket_dependencies_insert BEFORE INSERT ON ticket_dependencies BEGIN
      SELECT RAISE(ABORT,'Prerequisites must belong to the same project.')
      WHERE (SELECT m.project_id FROM project_tickets t JOIN milestones m ON m.id=t.milestone_id WHERE t.id=NEW.ticket_id)
        != (SELECT m.project_id FROM project_tickets t JOIN milestones m ON m.id=t.milestone_id WHERE t.id=NEW.prerequisite_id);
      SELECT RAISE(ABORT,'Prerequisites cannot form a cycle.') WHERE EXISTS (
        WITH RECURSIVE reached(id) AS (
          SELECT NEW.prerequisite_id UNION
          SELECT d.prerequisite_id FROM ticket_dependencies d JOIN reached r ON d.ticket_id=r.id
        ) SELECT 1 FROM reached WHERE id=NEW.ticket_id
      );
    END;
    CREATE TRIGGER ticket_dependencies_update BEFORE UPDATE ON ticket_dependencies BEGIN
      SELECT RAISE(ABORT,'Replace prerequisite links instead of updating them.');
    END;
    INSERT INTO ticket_dependencies SELECT ticket_id,prerequisite_id FROM retained_ticket_dependencies;
    DROP TABLE retained_ticket_dependencies;` },
  { version: 9, sql: `CREATE TABLE coding_tickets (
      ticket_id TEXT PRIMARY KEY REFERENCES project_tickets(id),
      repository_json TEXT CHECK(repository_json IS NULL OR json_valid(repository_json)),
      issue_number INTEGER CHECK(issue_number IS NULL OR (typeof(issue_number)='integer' AND issue_number>0)),
      CHECK(issue_number IS NULL OR repository_json IS NOT NULL)
    );
    CREATE UNIQUE INDEX coding_issue_identity ON coding_tickets(json_extract(repository_json,'$.id'),issue_number)
      WHERE issue_number IS NOT NULL;` },
  { version: 10, sql: `CREATE TABLE plan_approvals (
      draft_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      approved_plan_json TEXT NOT NULL CHECK(json_valid(approved_plan_json)),
      receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json))
    );` },
  { version: 11, sql: `CREATE TABLE publication_batches (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
      repository_json TEXT NOT NULL CHECK(json_valid(repository_json)), approved_at TEXT
    );
    CREATE TABLE issue_publications (
      ticket_id TEXT PRIMARY KEY REFERENCES project_tickets(id), batch_id TEXT NOT NULL REFERENCES publication_batches(id),
      content_json TEXT NOT NULL CHECK(json_valid(content_json)),
      stage TEXT NOT NULL CHECK(stage IN ('pending','creating','uncertain','linked','published','conflict')),
      issue_number INTEGER CHECK(issue_number IS NULL OR (typeof(issue_number)='integer' AND issue_number>0)),
      message TEXT NOT NULL DEFAULT ''
    );` },
  { version: 12, sql: `CREATE TABLE linked_work (
      ticket_id TEXT PRIMARY KEY REFERENCES coding_tickets(ticket_id),
      remote_issue_json TEXT CHECK(remote_issue_json IS NULL OR json_valid(remote_issue_json)),
      remote_pull_json TEXT CHECK(remote_pull_json IS NULL OR json_valid(remote_pull_json)),
      pr_number INTEGER CHECK(pr_number IS NULL OR (typeof(pr_number)='integer' AND pr_number>0)),
      last_success TEXT, last_error TEXT NOT NULL DEFAULT '',
      base_fields_json TEXT CHECK(base_fields_json IS NULL OR json_valid(base_fields_json))
    );` },
  { version: 13, sql: `CREATE TABLE coding_workspaces (
      ticket_id TEXT PRIMARY KEY REFERENCES coding_tickets(ticket_id),
      workspace_json TEXT NOT NULL CHECK(json_valid(workspace_json))
    );` },
  { version: 14, sql: `CREATE TABLE coding_runs (
      id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL REFERENCES coding_tickets(ticket_id),
      stage TEXT NOT NULL, run_json TEXT NOT NULL CHECK(json_valid(run_json))
    );
    CREATE UNIQUE INDEX coding_single_active ON coding_runs((1))
      WHERE stage IN ('starting','coding','permission','cancelling','publishing','uncertain');` },
  { version:15,sql:`CREATE TABLE coding_deliveries (
      ticket_id TEXT PRIMARY KEY REFERENCES coding_tickets(ticket_id),delivery_json TEXT NOT NULL CHECK(json_valid(delivery_json))
    );` },
  {version:16,sql:`CREATE TABLE coding_reviews (
      ticket_id TEXT PRIMARY KEY REFERENCES coding_tickets(ticket_id),review_json TEXT NOT NULL CHECK(json_valid(review_json))
    );`},
  { version: 17, sql: `
    CREATE TABLE personal_scoring (
      subject TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('minutes','complete')),
      rate INTEGER NOT NULL CHECK(rate>=0), target INTEGER NOT NULL, cue TEXT NOT NULL
    );
    CREATE TABLE personal_rewards (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, cost INTEGER NOT NULL CHECK(cost>0),
      note TEXT NOT NULL, once_only INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE personal_entries (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('earn','redeem','reverse','edit')),
      subject TEXT NOT NULL, title TEXT NOT NULL, day TEXT NOT NULL, logged_at TEXT NOT NULL,
      time_zone TEXT NOT NULL, offset_minutes INTEGER NOT NULL, minutes INTEGER NOT NULL,
      rate INTEGER NOT NULL, amount INTEGER NOT NULL, reference TEXT REFERENCES personal_entries(id)
    );
    CREATE INDEX personal_entries_subject ON personal_entries(subject,day);
    CREATE UNIQUE INDEX personal_reverse_once ON personal_entries(reference) WHERE kind='reverse';
    CREATE TABLE personal_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  ` },
  { version: 18, sql: `CREATE TABLE project_settings (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    settings_json TEXT NOT NULL CHECK(json_valid(settings_json))
  );` },
  { version: 19, sql: `CREATE TABLE ticket_ai (
    ticket_id TEXT PRIMARY KEY REFERENCES project_tickets(id) ON DELETE CASCADE,
    draft_json TEXT NOT NULL CHECK(json_valid(draft_json))
  );` },
  { version: 20, sql: `CREATE TABLE personal_date_corrections (
    operation_id TEXT PRIMARY KEY REFERENCES personal_entries(id),
    previous_day TEXT NOT NULL, previous_subject TEXT NOT NULL
  );
  CREATE TABLE ticket_previews (
    ticket_id TEXT PRIMARY KEY REFERENCES project_tickets(id) ON DELETE CASCADE,
    receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json))
  );` },
  // Habit plan fields: identity, implementation intention (time and place),
  // two-minute starting version and a paired activity. Existing rules keep empty values.
  { version: 21, sql: `ALTER TABLE personal_scoring ADD COLUMN identity TEXT NOT NULL DEFAULT '';
    ALTER TABLE personal_scoring ADD COLUMN plan_time TEXT NOT NULL DEFAULT '';
    ALTER TABLE personal_scoring ADD COLUMN place TEXT NOT NULL DEFAULT '';
    ALTER TABLE personal_scoring ADD COLUMN starter TEXT NOT NULL DEFAULT '';
    ALTER TABLE personal_scoring ADD COLUMN bundle TEXT NOT NULL DEFAULT '';` },
  // Up to three one-off tasks chosen as the focus for a local day.
  { version: 22, sql: `CREATE TABLE day_focus (
    day TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 2),
    PRIMARY KEY(day, task_id),
    UNIQUE(day, position)
  );` },
  // Older schedules all appeared as habits. The owner can correct their category in Edit plan.
  { version: 23, sql: "ALTER TABLE recurrence_rules ADD COLUMN category TEXT NOT NULL DEFAULT 'habit' CHECK(category IN ('task','habit'));" },
  { version: 24, sql: `CREATE TABLE task_exceptions (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    removed INTEGER NOT NULL DEFAULT 0 CHECK(removed IN (0,1)),
    frequency TEXT CHECK(frequency IN ('daily','weekly')),
    period_frequency TEXT CHECK(period_frequency IN ('daily','weekly'))
  );
  CREATE VIEW visible_tasks AS SELECT t.* FROM tasks t WHERE NOT EXISTS
    (SELECT 1 FROM task_exceptions x WHERE x.task_id=t.id AND x.removed=1);` },
  { version: 25, sql: 'ALTER TABLE recurrence_rules ADD COLUMN removed INTEGER NOT NULL DEFAULT 0 CHECK(removed IN (0,1));' },
  { version: 26, sql: `ALTER TABLE personal_scoring ADD COLUMN unit TEXT NOT NULL DEFAULT 'minutes' CHECK(unit IN ('minutes','count'));
    ALTER TABLE personal_entries ADD COLUMN unit TEXT NOT NULL DEFAULT 'minutes' CHECK(unit IN ('minutes','count'));` },
  // Repeating tasks can also repeat monthly, quarterly or yearly; habits stay daily or weekly.
  // SQLite cannot widen a CHECK in place, so both tables are rebuilt with their rows kept.
  // Tasks keep pointing at their schedules: foreign key checks wait until the end of this
  // transaction, when every schedule is back under the same id.
  { version: 27, sql: `PRAGMA defer_foreign_keys=ON;
    CREATE TEMP TABLE retained_rules AS SELECT id,title,frequency,start_date,next_date,created_at,stopped_at,weekdays_mask,category,removed FROM recurrence_rules;
    DROP TABLE recurrence_rules;
    CREATE TABLE recurrence_rules (
      id TEXT PRIMARY KEY, title TEXT NOT NULL,
      frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly','monthly','quarterly','yearly')),
      start_date TEXT NOT NULL, next_date TEXT, created_at TEXT NOT NULL, stopped_at TEXT,
      weekdays_mask INTEGER CHECK(weekdays_mask IS NULL OR (frequency='weekly' AND typeof(weekdays_mask)='integer' AND weekdays_mask BETWEEN 1 AND 127)),
      category TEXT NOT NULL DEFAULT 'habit' CHECK(category IN ('task','habit')),
      removed INTEGER NOT NULL DEFAULT 0 CHECK(removed IN (0,1)),
      CHECK(category='task' OR frequency IN ('daily','weekly'))
    );
    INSERT INTO recurrence_rules(id,title,frequency,start_date,next_date,created_at,stopped_at,weekdays_mask,category,removed)
      SELECT id,title,frequency,start_date,next_date,created_at,stopped_at,weekdays_mask,category,removed FROM retained_rules;
    DROP TABLE retained_rules;
    DROP VIEW visible_tasks;
    CREATE TABLE next_task_exceptions (
      task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
      removed INTEGER NOT NULL DEFAULT 0 CHECK(removed IN (0,1)),
      frequency TEXT CHECK(frequency IN ('daily','weekly','monthly','quarterly','yearly')),
      period_frequency TEXT CHECK(period_frequency IN ('daily','weekly','monthly','quarterly','yearly'))
    );
    INSERT INTO next_task_exceptions(task_id,removed,frequency,period_frequency)
      SELECT task_id,removed,frequency,period_frequency FROM task_exceptions;
    DROP TABLE task_exceptions;
    ALTER TABLE next_task_exceptions RENAME TO task_exceptions;
    CREATE VIEW visible_tasks AS SELECT t.* FROM tasks t WHERE NOT EXISTS
      (SELECT 1 FROM task_exceptions x WHERE x.task_id=t.id AND x.removed=1);` },
  // A habit's check-in and maintain amounts on the way to its target. Null keeps the defaults,
  // so existing plans need no change.
  { version: 28, sql: `ALTER TABLE personal_scoring ADD COLUMN start_amount INTEGER CHECK(start_amount IS NULL OR start_amount BETWEEN 1 AND 1440);
    ALTER TABLE personal_scoring ADD COLUMN maintain_amount INTEGER CHECK(maintain_amount IS NULL OR maintain_amount BETWEEN 1 AND 1440);` },
  // Paused stretches of local days. Habit occurrences on these days count as rest days.
  { version: 29, sql: `CREATE TABLE habit_pauses (
    id TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL, created_at TEXT NOT NULL,
    CHECK(start_date <= end_date)
  );` },
  // Ideas without a date, planned later from the Someday list.
  { version: 30, sql: `CREATE TABLE someday_items (
    id TEXT PRIMARY KEY, title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 300), created_at TEXT NOT NULL
  );` },
  // Quarterly goals, and the goal each task or habit plan works toward.
  { version: 31, sql: `CREATE TABLE personal_goals (
    id TEXT PRIMARY KEY, title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
    quarter TEXT NOT NULL CHECK(quarter GLOB '[0-9][0-9][0-9][0-9]-Q[1-4]'),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','done','dropped')),
    created_at TEXT NOT NULL, reviewed_at TEXT
  );
  ALTER TABLE personal_scoring ADD COLUMN goal_id TEXT REFERENCES personal_goals(id);` },
  // A flexible weekly habit: a number of days in each seven-day period, any days.
  { version: 32, sql: 'ALTER TABLE personal_scoring ADD COLUMN times_per_week INTEGER CHECK(times_per_week IS NULL OR times_per_week BETWEEN 1 AND 7);' },
  // Years of logs stay quick to read: by day for weeks and long-term history, by time for the
  // newest entries, and by reference for corrections and undos.
  { version: 33, sql: `CREATE INDEX personal_entries_day ON personal_entries(day);
    CREATE INDEX personal_entries_logged ON personal_entries(logged_at);
    CREATE INDEX personal_entries_reference ON personal_entries(reference);` },
  // What the reviews need: each plan as it was on its day, so a new target never rewrites the past;
  // when a timed session began and ended; a line about the week; and changes being tried out.
  { version: 34, sql: `CREATE TABLE personal_plan_versions (
    id INTEGER PRIMARY KEY, subject TEXT NOT NULL, saved_at TEXT NOT NULL, day TEXT NOT NULL,
    mode TEXT NOT NULL, unit TEXT NOT NULL, target INTEGER NOT NULL, start_amount INTEGER, maintain_amount INTEGER,
    times_per_week INTEGER, plan_time TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('start','backup','saved'))
  );
  CREATE INDEX personal_plan_versions_subject ON personal_plan_versions(subject,day,id);
  INSERT INTO personal_plan_versions(subject,saved_at,day,mode,unit,target,start_amount,maintain_amount,times_per_week,plan_time,source)
    SELECT subject,strftime('%Y-%m-%dT%H:%M:%fZ','now'),date('now','localtime'),mode,unit,target,start_amount,maintain_amount,times_per_week,plan_time,'start' FROM personal_scoring;
  ALTER TABLE personal_entries ADD COLUMN started_at TEXT;
  ALTER TABLE personal_entries ADD COLUMN ended_at TEXT;
  CREATE TABLE personal_week_notes (week TEXT PRIMARY KEY, note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 500), saved_at TEXT NOT NULL);
  CREATE TABLE personal_experiments (
    id TEXT PRIMARY KEY, subject TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('time','smaller','weekday','own')),
    note TEXT NOT NULL CHECK(length(note)<=300), start_day TEXT NOT NULL, end_day TEXT NOT NULL,
    baseline_done INTEGER NOT NULL, baseline_total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','stopped')), created_at TEXT NOT NULL
  );` },
  // A ticket put into Today and the task made from it, and the note a project or ticket waits on.
  { version: 35, sql: `CREATE TABLE ticket_tasks (
    task_id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL REFERENCES project_tickets(id) ON DELETE CASCADE,
    before_status TEXT NOT NULL, task_status TEXT NOT NULL, added_at TEXT NOT NULL
  );
  CREATE INDEX ticket_tasks_ticket ON ticket_tasks(ticket_id);
  CREATE TABLE ai_notes (subject TEXT PRIMARY KEY, id TEXT NOT NULL, created_at TEXT NOT NULL);` },
  // A project is a path of stages in order, with one small step in front. Steps say how to begin and
  // how long they take; ideas wait for a later stage; a habit can carry a step.
  { version: 36, sql: `ALTER TABLE projects ADD COLUMN coding INTEGER NOT NULL DEFAULT 0 CHECK(coding IN (0,1));
  UPDATE projects SET coding=1 WHERE EXISTS(SELECT 1 FROM coding_tickets c JOIN project_tickets t ON t.id=c.ticket_id JOIN milestones m ON m.id=t.milestone_id WHERE m.project_id=projects.id)
    OR EXISTS(SELECT 1 FROM project_settings s WHERE s.project_id=projects.id AND COALESCE(json_extract(s.settings_json,'$.sourcePath'),'')<>'');
  ALTER TABLE milestones ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE milestones ADD COLUMN finished_at TEXT;
  UPDATE milestones SET position=(SELECT COUNT(*) FROM milestones o WHERE o.project_id=milestones.project_id
    AND (o.created_at<milestones.created_at OR o.created_at=milestones.created_at AND o.rowid<=milestones.rowid));
  ALTER TABLE project_tickets ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE project_tickets ADD COLUMN first_step TEXT NOT NULL DEFAULT '';
  ALTER TABLE project_tickets ADD COLUMN minutes INTEGER CHECK(minutes IS NULL OR minutes BETWEEN 1 AND 600);
  UPDATE project_tickets SET position=(SELECT COUNT(*) FROM project_tickets o WHERE o.milestone_id=project_tickets.milestone_id
    AND (o.created_at<project_tickets.created_at OR o.created_at=project_tickets.created_at AND o.rowid<=project_tickets.rowid));
  UPDATE project_tickets SET status='done' WHERE status='review' AND id IN (SELECT ticket_id FROM ticket_ai WHERE json_array_length(draft_json,'$.children')>0);
  UPDATE milestones SET finished_at=(SELECT MAX(t.updated_at) FROM project_tickets t WHERE t.milestone_id=milestones.id)
    WHERE NOT EXISTS(SELECT 1 FROM project_tickets t WHERE t.milestone_id=milestones.id AND t.status<>'done');
  CREATE TABLE project_ideas (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL, text TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX project_ideas_project ON project_ideas(project_id);
  CREATE TABLE ticket_habits (
    ticket_id TEXT PRIMARY KEY REFERENCES project_tickets(id) ON DELETE CASCADE,
    recurrence_id TEXT NOT NULL, target INTEGER CHECK(target IS NULL OR target BETWEEN 1 AND 100000), since TEXT NOT NULL
  );` },
  // The book of a project: the answers given before it began, locked at the start, and a log of what
  // happened and what the owner made of it.
  { version: 37, sql: `CREATE TABLE project_books (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    answers_json TEXT NOT NULL CHECK(json_valid(answers_json)), started_at TEXT NOT NULL, locked_at TEXT
  );
  CREATE TABLE project_log (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('feeling','addition','signal','need','fact','gate','review','analysis')),
    ticket_id TEXT REFERENCES project_tickets(id) ON DELETE SET NULL, milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
    data_json TEXT NOT NULL CHECK(json_valid(data_json)), created_at TEXT NOT NULL
  );
  CREATE INDEX project_log_project ON project_log(project_id,created_at);
  CREATE INDEX project_log_ticket ON project_log(ticket_id);
  ALTER TABLE project_tickets ADD COLUMN done_at TEXT;
  UPDATE project_tickets SET done_at=updated_at WHERE status='done';` },
  // Where the result of a step goes, and a note on any task. A task made from a step shares its result.
  { version: 38, sql: `ALTER TABLE project_tickets ADD COLUMN result TEXT NOT NULL DEFAULT '';
  CREATE TABLE task_notes (task_id TEXT PRIMARY KEY, text TEXT NOT NULL, updated_at TEXT NOT NULL);` },
  // Who the owner works like, and what such a person does: lines that stay when a project ends. The life the
  // owner wants, in their own words. A step that waits in Later without a date.
  { version: 39, sql: `CREATE TABLE personas (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE persona_traits (
    id TEXT PRIMARY KEY, persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE, text TEXT NOT NULL,
    proof TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', kept INTEGER NOT NULL DEFAULT 0, lost INTEGER NOT NULL DEFAULT 0,
    retired_at TEXT, created_at TEXT NOT NULL
  );
  CREATE TABLE ideal_life (id INTEGER PRIMARY KEY CHECK(id=1), text TEXT NOT NULL, saved_at TEXT NOT NULL);
  CREATE TABLE ticket_someday (item_id TEXT PRIMARY KEY REFERENCES someday_items(id) ON DELETE CASCADE, ticket_id TEXT NOT NULL UNIQUE);` },
  // Nothing of a project changes without a trace: every change to it, its stages and steps, and every line taken
  // out of its book is kept, with the time. A step keeps when it was begun. A project is archived instead of deleted.
  { version: 40, sql: `ALTER TABLE projects ADD COLUMN archived_at TEXT;
  ALTER TABLE project_tickets ADD COLUMN started_at TEXT;
  UPDATE project_tickets SET started_at=updated_at WHERE status IN ('in_progress','review');
  CREATE TABLE project_trail (
    id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, subject TEXT NOT NULL CHECK(subject IN ('project','stage','step','line')),
    subject_id TEXT NOT NULL, change TEXT NOT NULL CHECK(change IN ('add','edit','remove')), before_json TEXT, after_json TEXT, at TEXT NOT NULL
  );
  CREATE INDEX project_trail_project ON project_trail(project_id,id);
  CREATE TRIGGER project_trail_project_edit AFTER UPDATE ON projects WHEN OLD.title IS NOT NEW.title OR OLD.description IS NOT NEW.description OR OLD.coding IS NOT NEW.coding OR OLD.archived_at IS NOT NEW.archived_at BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,after_json,at) VALUES(NEW.id,'project',NEW.id,'edit',json_object('title',OLD.title,'goal',OLD.description,'coding',OLD.coding,'archived',OLD.archived_at),json_object('title',NEW.title,'goal',NEW.description,'coding',NEW.coding,'archived',NEW.archived_at),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
  CREATE TRIGGER project_trail_stage_add AFTER INSERT ON milestones BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,after_json,at) VALUES(NEW.project_id,'stage',NEW.id,'add',json_object('title',NEW.title,'description',NEW.description,'position',NEW.position,'finished',NEW.finished_at),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
  CREATE TRIGGER project_trail_stage_edit AFTER UPDATE ON milestones WHEN OLD.title IS NOT NEW.title OR OLD.description IS NOT NEW.description OR OLD.position IS NOT NEW.position OR OLD.finished_at IS NOT NEW.finished_at BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,after_json,at) VALUES(NEW.project_id,'stage',NEW.id,'edit',json_object('title',OLD.title,'description',OLD.description,'position',OLD.position,'finished',OLD.finished_at),json_object('title',NEW.title,'description',NEW.description,'position',NEW.position,'finished',NEW.finished_at),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
  CREATE TRIGGER project_trail_stage_remove AFTER DELETE ON milestones BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,at) VALUES(OLD.project_id,'stage',OLD.id,'remove',json_object('title',OLD.title,'description',OLD.description,'position',OLD.position,'finished',OLD.finished_at),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
  CREATE TRIGGER project_trail_step_add AFTER INSERT ON project_tickets BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,after_json,at) SELECT (SELECT project_id FROM milestones WHERE id=NEW.milestone_id),'step',NEW.id,'add',json_object('title',NEW.title,'stage',NEW.milestone_id,'position',NEW.position,'status',NEW.status,'firstStep',NEW.first_step,'doneWhen',NEW.acceptance_criteria,'minutes',NEW.minutes,'waiting',NEW.block_reason,'notes',NEW.description,'result',NEW.result,'done',NEW.done_at),strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE (SELECT project_id FROM milestones WHERE id=NEW.milestone_id) IS NOT NULL; END;
  CREATE TRIGGER project_trail_step_edit AFTER UPDATE ON project_tickets WHEN OLD.title IS NOT NEW.title OR OLD.milestone_id IS NOT NEW.milestone_id OR OLD.position IS NOT NEW.position OR OLD.status IS NOT NEW.status OR OLD.first_step IS NOT NEW.first_step OR OLD.acceptance_criteria IS NOT NEW.acceptance_criteria OR OLD.minutes IS NOT NEW.minutes OR OLD.block_reason IS NOT NEW.block_reason OR OLD.description IS NOT NEW.description OR OLD.result IS NOT NEW.result OR OLD.done_at IS NOT NEW.done_at BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,after_json,at) SELECT (SELECT project_id FROM milestones WHERE id=NEW.milestone_id),'step',NEW.id,'edit',json_object('title',OLD.title,'stage',OLD.milestone_id,'position',OLD.position,'status',OLD.status,'firstStep',OLD.first_step,'doneWhen',OLD.acceptance_criteria,'minutes',OLD.minutes,'waiting',OLD.block_reason,'notes',OLD.description,'result',OLD.result,'done',OLD.done_at),json_object('title',NEW.title,'stage',NEW.milestone_id,'position',NEW.position,'status',NEW.status,'firstStep',NEW.first_step,'doneWhen',NEW.acceptance_criteria,'minutes',NEW.minutes,'waiting',NEW.block_reason,'notes',NEW.description,'result',NEW.result,'done',NEW.done_at),strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE (SELECT project_id FROM milestones WHERE id=NEW.milestone_id) IS NOT NULL; END;
  CREATE TRIGGER project_trail_step_remove AFTER DELETE ON project_tickets BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,at) SELECT (SELECT project_id FROM milestones WHERE id=OLD.milestone_id),'step',OLD.id,'remove',json_object('title',OLD.title,'stage',OLD.milestone_id,'position',OLD.position,'status',OLD.status,'firstStep',OLD.first_step,'doneWhen',OLD.acceptance_criteria,'minutes',OLD.minutes,'waiting',OLD.block_reason,'notes',OLD.description,'result',OLD.result,'done',OLD.done_at),strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE (SELECT project_id FROM milestones WHERE id=OLD.milestone_id) IS NOT NULL; END;
  CREATE TRIGGER project_trail_line_remove AFTER DELETE ON project_log BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,at) VALUES(OLD.project_id,'line',OLD.id,'remove',json_object('kind',OLD.kind,'data',json(OLD.data_json),'at',OLD.created_at),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
  CREATE TRIGGER project_tickets_started AFTER UPDATE OF status ON project_tickets WHEN NEW.started_at IS NULL AND NEW.status IN ('in_progress','review') BEGIN
    UPDATE project_tickets SET started_at=NEW.updated_at WHERE id=NEW.id; END;` },
  { version: 41, sql: `CREATE TABLE device_receipts (
    actor TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    created_at INTEGER NOT NULL, status INTEGER NOT NULL, body BLOB NOT NULL,
    PRIMARY KEY(actor,id)
  );
  CREATE INDEX device_receipts_created ON device_receipts(created_at);
  CREATE TABLE workspace_timer (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL, day TEXT NOT NULL
  );` },
  { version: 42, sql: `CREATE TABLE windows_replica (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), state TEXT NOT NULL CHECK(json_valid(state))
  );
  CREATE TABLE windows_sync_receipts (
    id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL
  );` },
  { version: 43, sql: `ALTER TABLE personal_plan_versions ADD COLUMN rate INTEGER CHECK(rate BETWEEN 0 AND 100000);
    UPDATE personal_plan_versions AS p SET rate=(SELECT rate FROM personal_scoring WHERE subject=p.subject)
    WHERE id=(SELECT id FROM personal_plan_versions WHERE subject=p.subject ORDER BY day DESC,saved_at DESC,id DESC LIMIT 1);
    UPDATE OR IGNORE windows_sync_receipts SET id='browser:'||substr(id,-36) WHERE id LIKE 'browser:%:%';` },
  // Rounds past the goal and the chain bonus are point credits of their own, named like the goal
  // bonus, so a correction takes back exactly what no longer counts. A habit may stop at its goal.
  { version: 44, sql: `ALTER TABLE personal_entries ADD COLUMN bonus TEXT CHECK(bonus IS NULL OR bonus IN ('goal','round','chain'));
    UPDATE personal_entries SET bonus='goal' WHERE kind='earn' AND minutes=0 AND rate=0 AND amount>0;
    UPDATE personal_entries SET bonus='goal' WHERE kind='reverse' AND reference IN (SELECT id FROM personal_entries WHERE bonus='goal');
    ALTER TABLE personal_scoring ADD COLUMN stop_at_goal INTEGER NOT NULL DEFAULT 0 CHECK(stop_at_goal IN (0,1));
    ALTER TABLE personal_plan_versions ADD COLUMN stop_at_goal INTEGER NOT NULL DEFAULT 0 CHECK(stop_at_goal IN (0,1));` },
  // The Windows copy keeps each change it saved as a command, in order, until the Mac confirms it.
  // A command the Mac turned down keeps the reason, for the owner to review.
  { version: 45, sql: `CREATE TABLE windows_journal (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, change_json TEXT NOT NULL CHECK(json_valid(change_json)),
    failure_json TEXT CHECK(failure_json IS NULL OR json_valid(failure_json))
  );` },
  // A stage can belong to another one: it is a part of what that one makes. The trail keeps that too.
  { version: 46, sql: `ALTER TABLE milestones ADD COLUMN parent_id TEXT;
  DROP TRIGGER project_trail_stage_add;
  DROP TRIGGER project_trail_stage_edit;
  DROP TRIGGER project_trail_stage_remove;
  CREATE TRIGGER project_trail_stage_add AFTER INSERT ON milestones BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,after_json,at) VALUES(NEW.project_id,'stage',NEW.id,'add',json_object('title',NEW.title,'description',NEW.description,'position',NEW.position,'finished',NEW.finished_at,'parent',NEW.parent_id),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
  CREATE TRIGGER project_trail_stage_edit AFTER UPDATE ON milestones WHEN OLD.title IS NOT NEW.title OR OLD.description IS NOT NEW.description OR OLD.position IS NOT NEW.position OR OLD.finished_at IS NOT NEW.finished_at OR OLD.parent_id IS NOT NEW.parent_id BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,after_json,at) VALUES(NEW.project_id,'stage',NEW.id,'edit',json_object('title',OLD.title,'description',OLD.description,'position',OLD.position,'finished',OLD.finished_at,'parent',OLD.parent_id),json_object('title',NEW.title,'description',NEW.description,'position',NEW.position,'finished',NEW.finished_at,'parent',NEW.parent_id),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
  CREATE TRIGGER project_trail_stage_remove AFTER DELETE ON milestones BEGIN
    INSERT INTO project_trail(project_id,subject,subject_id,change,before_json,at) VALUES(OLD.project_id,'stage',OLD.id,'remove',json_object('title',OLD.title,'description',OLD.description,'position',OLD.position,'finished',OLD.finished_at,'parent',OLD.parent_id),strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;` },
  // The order the owner dragged Today into, by task, or by plan for what repeats.
  { version: 47, sql: `CREATE TABLE today_order (subject TEXT PRIMARY KEY, position INTEGER NOT NULL);` },
] as const;
