import { randomUUID } from 'node:crypto';
import { sensitive } from './memory.js';

const feedbackSuggestions = new Map([
  ['useful', 'prioritize_in_similar_context'],       // 有用
  ['irrelevant', 'review_context_match'],           // 不相关
  ['unhelpful', 'review_card_content'],             // 无用
  ['deprecated', 'pause']                          // 已弃用（建议可逆停用，不删除）
]);
const suggestedStatuses = new Set(['candidate', 'active', 'paused', 'superseded']);

function text(value, field, max, optional = false) {
  if (value == null && optional) return null;
  if (typeof value !== 'string' || value.length > max || !value.trim() || value.includes('\0') || sensitive(value)) {
    throw new TypeError(`invalid ${field}`);
  }
  return value.trim();
}

function identifier(value, field) {
  const id = text(value, field, 200);
  if (!/^[\w.:-]+$/u.test(id)) throw new TypeError(`invalid ${field}`);
  return id;
}

function projectId(value) {
  const project = identifier(value, 'project');
  if (project.toLowerCase() === 'global') throw new TypeError('project scope required');
  return project;
}

function versionNumber(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('invalid version');
  return value;
}

const id = prefix => `${prefix}_${randomUUID().replaceAll('-', '')}`;

function eventFromRow(row) {
  return {
    id: row.id, project: row.project, experienceId: row.experience_id,
    type: row.type, createdAt: row.created_at, ...JSON.parse(row.payload)
  };
}

// Host-only journal. Accepts draft content from any generator, but never publishes
// cards, changes ranking or mutates MemoryStore/ExperienceCycle state.
export class ExperienceMaintenance {
  constructor(store) {
    this.db = store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS experience_maintenance_events (
      id TEXT PRIMARY KEY NOT NULL,
      project TEXT NOT NULL,
      experience_id TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('candidate_draft','feedback','status_suggestion')),
      created_at INTEGER NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS experience_maintenance_project
      ON experience_maintenance_events(project, experience_id);
    CREATE TABLE IF NOT EXISTS experience_reviewed_sources (
      source_id TEXT PRIMARY KEY REFERENCES recall_records(id) ON DELETE CASCADE, outcome TEXT NOT NULL
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS experience_maintenance_remove_hidden AFTER UPDATE OF status ON recall_records
    WHEN new.status IN ('revoked','superseded') BEGIN
      DELETE FROM experience_maintenance_events WHERE project=new.project AND json_extract(payload,'$.memorySourceId')=new.id;
      DELETE FROM experience_reviewed_sources WHERE source_id=new.id;
    END;
    CREATE TRIGGER IF NOT EXISTS experience_maintenance_remove_deleted AFTER DELETE ON recall_records BEGIN
      DELETE FROM experience_maintenance_events WHERE project=old.project AND json_extract(payload,'$.memorySourceId')=old.id;
    END;`);
  }

  // Omit experienceId/baseVersion for a new candidate. An existing experience
  // requires its observed baseVersion; the proposed version is not reserved.
  proposeDraft(project, {experienceId, baseVersion, title, trigger, action, check, exception, source, assessment, memorySourceId}) {
    const isRevision = experienceId != null;
    if (!isRevision && baseVersion != null) throw new TypeError('baseVersion requires experienceId');
    const base = isRevision ? versionNumber(baseVersion) : null;
    const version = versionNumber(isRevision ? base + 1 : 1);
    return this.#append(project, isRevision ? experienceId : id('draft'), 'candidate_draft', {
      status: 'candidate', baseVersion: base, version,
      ...(memorySourceId ? {memorySourceId:identifier(memorySourceId,'memorySourceId')} : {}),
      ...(assessment ? {assessment: {
        policy: identifier(assessment.policy, 'assessment.policy'),
        decision: identifier(assessment.decision, 'assessment.decision'),
        reason: identifier(assessment.reason, 'assessment.reason'),
        evaluatedModel: assessment.evaluatedModel === true,
        ...(Array.isArray(assessment.fields) ? {fields: assessment.fields.slice(0, 8).map(field => ({
          field: identifier(field.field, 'assessment.fields.field'),
          verdict: identifier(field.verdict, 'assessment.fields.verdict'),
          ...(typeof field.available === 'boolean' ? {available: field.available} : {})
        }))} : {}),
        ...(Array.isArray(assessment.warnings) ? {warnings: assessment.warnings.slice(0, 8).map(warning => ({
          field: identifier(warning.field, 'assessment.warnings.field'),
          reason: identifier(warning.reason, 'assessment.warnings.reason')
        }))} : {})
      }} : {}),
      draft: {
        title: text(title, 'title', 200), trigger: text(trigger, 'trigger', 600),
        action: text(action, 'action', 1200), check: text(check, 'check', 600, true),
        exception: text(exception, 'exception', 600, true)
      },
      source: {
        sessionId: identifier(source?.sessionId, 'source.sessionId'),
        sessionTitle: text(source?.sessionTitle, 'source.sessionTitle', 200, true),
        turnRef: text(source?.turnRef, 'source.turnRef', 300)
      }
    });
  }

  // Call only from an explicit user feedback action. contextRef is a pointer to
  // the use of the card in this task, not a copy of the task or its transcript.
  recordFeedback(project, {experienceId, version, feedback, contextRef, sourceId, taskRef}) {
    if (!feedbackSuggestions.has(feedback)) throw new TypeError('invalid feedback');
    if(contextRef){
      const prior=this.db.prepare(`SELECT * FROM experience_maintenance_events WHERE project=? AND experience_id=? AND type='feedback' AND json_extract(payload,'$.contextRef')=? AND json_extract(payload,'$.feedback')=?`).get(project,experienceId,contextRef,feedback);
      if(prior)return eventFromRow(prior);
    }
    return this.#append(project, experienceId, 'feedback', {
      version: versionNumber(version), feedback,
      ...(sourceId ? {memorySourceId:identifier(sourceId,'sourceId')} : {}),
      contextRef: text(contextRef, 'contextRef', 300, true),
      ...(taskRef?{taskRef:text(taskRef,'taskRef',300)}:{}),
      suggestion: feedback === 'deprecated'
        ? {kind: 'status', status: 'paused'}
        : {kind: feedbackSuggestions.get(feedback)}
    });
  }

  suggestStatus(project, {experienceId, version, status, reason}) {
    if (!suggestedStatuses.has(status)) throw new TypeError('invalid suggested status');
    return this.#append(project, experienceId, 'status_suggestion', {
      version: versionNumber(version),
      suggestion: {kind: 'status', status, reason: text(reason, 'reason', 600)}
    });
  }

  listEvents(project, {experienceId = null, limit = 50} = {}) {
    project = projectId(project);
    if (experienceId != null) experienceId = identifier(experienceId, 'experienceId');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new TypeError('invalid limit');
    const rows = experienceId == null
      ? this.db.prepare(`SELECT * FROM experience_maintenance_events
          WHERE project=? ORDER BY rowid DESC LIMIT ?`).all(project, limit)
      : this.db.prepare(`SELECT * FROM experience_maintenance_events
          WHERE project=? AND experience_id=? ORDER BY rowid DESC LIMIT ?`).all(project, experienceId, limit);
    return rows.map(eventFromRow);
  }

  #append(project, experienceId, type, payload) {
    project = projectId(project);
    experienceId = identifier(experienceId, 'experienceId');
    const eventId = id('mte');
    const now = Date.now();
    this.db.prepare(`INSERT INTO experience_maintenance_events
      (id,project,experience_id,type,created_at,payload) VALUES(?,?,?,?,?,?)`)
      .run(eventId, project, experienceId, type, now, JSON.stringify(payload));
    return {id: eventId, project, experienceId, type, createdAt: now, ...payload};
  }
}

