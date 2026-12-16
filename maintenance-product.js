import { candidateAge, sensitive } from './memory.js';
import { compileCorrection } from './experience-cycle.js';
import { conditionalTeaching } from './teaching.js';
import { reviewAndStage } from './maintenance-pipeline.js';

export function parseEvidenceSource(value) {
  const m = typeof value === 'string' && /^session:([\w.:-]{1,200})\/turn:([^/]{1,100})(?:\/title:([^/]+))?\/([a-f0-9]{12})$/u.exec(value);
  if (!m) return null;
  let sessionTitle = null;
  try {
    const decoded = m[3] ? decodeURIComponent(m[3]) : '';
    if (decoded && decoded.length <= 200 && !sensitive(decoded) && !decoded.includes('\0')) sessionTitle = decoded;
  } catch {}
  return {sessionId:m[1],sessionTitle,turnRef:`turn:${m[2]}/${m[4]}`};
}

const labels = {
  'browser.dynamic-form.wait-interactable':'动态控件等待',
  'browser.list.wait-then-count':'列表加载与条数核对',
  'browser.form.semantic-locator':'表单字段定位',
  'browser.form.verify-value':'回填结果核验',
};

export function draftFromCorrection(body, family) {
  const taught = conditionalTeaching(body);
  if (taught) return {title:taught.cue,trigger:[taught.cue,...(taught.guards?.required??[])].join('；'),
    action:taught.action,exception:taught.guards?.excluded.join('；')||null};
  const pattern = compileCorrection(body);
  if (family !== 'browser' || pattern?.startsWith('!')) return null;
  // Keep the original correction intact; never infer an exception or tool from a previous action.
  return {title:labels[pattern]??'待整理的浏览器纠正',trigger:labels[pattern]??'浏览器脚本：具体适用条件待核对',action:body};
}

export async function organizeExperience(store, journal, project, {active = () => true, judge, timeoutMs = 4500, titleForSession} = {}) {
  const sql=store.db;
  const pending=sql.prepare(`SELECT r.id,r.body,r.source,r.family FROM recall_records r
    LEFT JOIN experience_reviewed_sources m ON r.id=m.source_id
    WHERE r.project=? AND r.kind='experience' AND r.family IN ('browser','other')
      AND (r.status='active' OR (r.status='candidate' AND r.created>=?)) AND m.source_id IS NULL
    ORDER BY r.created,r.id LIMIT 4`).all(project,Date.now()-candidateAge);
  let done=0;
  for(const row of pending){
    if(!active())break;
    const source=parseEvidenceSource(row.source), draft=draftFromCorrection(row.body,row.family);
    if(source&&!source.sessionTitle)source.sessionTitle=titleForSession?.(source.sessionId)??null;
    // Check the snapshot again after inference. Forget/supersede must win over a pending write.
    const commit=(payload, reason)=>{
      if(!active())return null;
      sql.exec('BEGIN IMMEDIATE');
      try{
        const latest=store.read(project,row.id);
        if(latest?.project!==project||latest.source!==row.source||latest.body!==row.body){sql.exec('ROLLBACK');return null;}
        const added=sql.prepare('INSERT OR IGNORE INTO experience_reviewed_sources VALUES (?,?)').run(row.id,reason).changes;
        const event=added&&payload?journal.proposeDraft(project,{...payload,memorySourceId:row.id}):null;
        sql.exec('COMMIT'); done++;
        return event;
      }catch(error){sql.exec('ROLLBACK');throw error;}
    };
    if(!source||!draft||row.body.length>1200||sensitive(row.body)) {commit(null,'not_organizable');continue;}
    let attempted=false;
    const result=await reviewAndStage(journal,project,{draft,source,evidence:{
      sourceText:row.body,quote:row.body.slice(0,480),sameProject:true,
    }},{policy:'card',model:!!judge,judge:judge??(({quote,claim})=>quote.includes(claim)?'applies':'unknown'),timeoutMs,
      stage:payload=>{attempted=true;return commit(payload,payload.assessment.decision);}});
    if(!attempted)commit(null,result.assessment.decision);
  }
  return done;
}
