import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { conditionalTeaching, hasGuardSyntax } from './teaching.js';

export const hash = s => createHash('sha256').update(s).digest('hex');
export const physical = p => fs.realpathSync.native(p);
export const projectFromCwd = cwd => `p_${hash(process.platform === 'win32' ? cwd.toLowerCase() : cwd).slice(0,32)}`;
export const clip = (s,n) => Array.from(s).slice(0,n).join('');
export const sensitive = s => /-----BEGIN [\w ]*PRIVATE KEY-----|(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}|bearer\s+[\w.+/-]{10,}|(?:api[_ -]?key|access[_ -]?token|password|密码|口令|密钥|令牌|验证码)\s*[：:=为是]\s*[^\s，。]{3,}|\b\d{17}[\dXx]\b|(?<!\d)1[3-9]\d{9}(?!\d)/iu.test(s);
const report = /周报|每周报告|weekly[ _-]*(?:report|update)/iu;
const webTask = /浏览器|回填|网页|页面|playwright|selenium|browser|前端页面/iu;
const script = /脚本|回填|自动化|选择器|playwright|selenium|browser script/iu;
const correction = /错了|不对|(?:不要|别)(?:用|写死|硬编码|只看)|不要再|应该改|改成|先等|不是.+(?:而是|要用)/u;
const browserCue = /固定延时|选择器|加载|回填|定位器|点击|等待|条数|元素|locator|selector/iu;
const oneOff = /仅本次|仅这次|只[这本]次|这次例外|不要记|别记|不保存|不用保存/u;
const explicit = /(?:^|[。！\n；，,]\s*)(?:请\s*)?(?:记住(?:[：:,，]|\s|以后|这个项目|本项目)|(?:以后|下次)(?:本项目|这个项目|遇到|写|做|用|都|默认|不要|别)|周报以后|周报默认|本项目(?:的)?周报(?:都|用|必须|默认)|这个项目以后|以后[，,：:]|全局偏好[：:]|所有项目(?:以后|都))/u;
const resume = /^(?:请)?(?:继续(?:上次|之前|这个)的?(?:任务|工作)?|接着做|接着上次|继续任务)[：:，, ]*(.*)$/u;
const pathRe = /`([^`\r\n]{1,240}\.(?:docx|md|txt|pdf|xlsx|pptx|[cm]?[jt]s|py))`/giu;
export function route(s) {
  if (report.test(s)) return 'weekly';
  if (webTask.test(s) && script.test(s)) return 'browser';
  return 'other';
}
export function newestUser(messages) {
  const m = [...messages].reverse().find(m=>m?.role==='user' && (!m.source?.kind || m.source.kind==='user'));
  return clip(Array.isArray(m?.content) ? m.content.filter(b=>b?.type==='text'&&typeof b.text==='string').map(b=>b.text).join('\n') : typeof m?.content==='string'?m.content:'', 3800).trim();
}
export function intent(s, previousTopic='other') {
  if (!s || oneOff.test(s) || sensitive(s) || /^\s*(?:[>“「]|例如|比如|假设|举例|测试)/u.test(s) || /(?:怎么记住|记住了[吗么]|[?？]\s*$)/u.test(s)) return null;
  const own = route(s), family = own==='other' && previousTopic==='browser' && correction.test(s) && browserCue.test(s) ? 'browser' : own;
  const lesson=conditionalTeaching(s);
  if(lesson)return {kind:'experience',family:'other',slot:null,scope:'project',status:lesson.provisional?'candidate':'active'};
  if(hasGuardSyntax(s))return null;
  if (explicit.test(s)) {
    const global = /^(?:请)?(?:全局偏好[：:]|所有项目(?:以后|都)|记住[：:,， ]*(?:全局|所有项目))/u.test(s);
    const refs = [...s.matchAll(pathRe)].map(x=>x[1]);
    if (!global && family==='weekly' && refs.length===1 && /范例|模板|样式|格式|按/u.test(s)) return {kind:'template',family,slot:'weekly-template',scope:'project',file:refs[0],status:'active'};
    if (global) return {kind:'preference',family,slot:null,scope:'global',status:'active'};
    if (family==='weekly') return {kind:'rule',family,slot:/栏目|章节/u.test(s)?'weekly-sections':null,scope:'project',status:'active'};
    if (family==='browser') return {kind:'experience',family,slot:null,scope:'project',status:'active'};
    return {kind:'project',family,slot:null,scope:'project',status:'active'};
  }
  if (family==='browser' && correction.test(s)) return {kind:'experience',family,slot:null,scope:'project',status:'candidate'};
  return null;
}
export function knowledgeDraft(s, note) {
  if (!note || !['active','candidate'].includes(note.status) || note.scope==='global' || !isKnowledgeKind(note)) return null;
  const family = note.family || route(s);
  const trigger = family === 'weekly' ? '生成周报、每周报告或周报更新' : family === 'browser' ? '浏览器回填、页面自动化或脚本任务' : '与本项目相同类型的任务';
  const check = family === 'weekly' ? '先读取本期材料，再核对旧范例只继承结构，不把旧事实当成本期事实' : family === 'browser' ? '先确认当前页面、版本和工具行为，再按经验执行并记录实际结果' : '先确认本次任务的对象、时间范围、验收标准和可回读证据';
  return {kind:note.kind,family,slot:note.slot ?? `${family}:${note.kind}:${hash(s).slice(0,12)}`,title:family === 'weekly' ? '项目周报做法' : family === 'browser' ? '浏览器自动化做法' : '项目工作做法',trigger,rule:clip(s,900),check,exception:'本轮用户明确要求优先；证据不足或规则冲突时停止猜测并报告缺口',source_file:note.file || null,status:note.status};
}
export const resumeName = s => resume.exec(s)?.[1]?.trim() ?? null;
export function words(s) {
  const result = new Set();
  for (const [token] of s.toLowerCase().matchAll(/\p{Script=Han}+|[a-z0-9][a-z0-9_-]{1,30}/gu)) {
    if (/^\p{Script=Han}/u.test(token)) { for(let i=0;i<token.length-1;i++) result.add(token.slice(i,i+2)); }
    else result.add(token);
  }
  return result;
}
function matches(a,b){return [...a].filter(x=>b.has(x)).length;}
export function safeFile(root, supplied) {
  if (typeof supplied!=='string'||!supplied||supplied.length>240||path.isAbsolute(supplied)||supplied.split(/[/\\]/u).some(x=>!x||x.startsWith('.')||x.includes(':')||/^(?:node_modules|secrets?|credentials?|private)$/iu.test(x))) return null;
  try {
    const resolved=physical(path.resolve(root,supplied));
    const rel=path.relative(root,resolved);
    if (!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)||rel.split(path.sep).some(x=>x.startsWith('.')||/^(?:node_modules|secrets?|credentials?|private)$/iu.test(x))||sensitive(rel)||!fs.statSync(resolved).isFile()) return null;
    return rel.split(path.sep).join('/');
  }catch{return null;}
}
export function findWeekly(root) {
  const queue=[{dir:'',depth:0}], found=[]; let inspected=0;
  while(queue.length&&inspected<800){
    const {dir,depth}=queue.shift(); let children=[]; try {children=fs.readdirSync(path.join(root,dir),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));}catch{}
    for(const e of children){
      if (++inspected>800) break;
      const p=path.join(dir,e.name);
      if(e.name.startsWith('.')||e.isSymbolicLink()||/^(?:node_modules|dist|build|vendor|secrets?|credentials?|private)$/iu.test(e.name))continue;
      if(e.isDirectory()&&depth<2)queue.push({dir:p,depth:depth+1});
      else if(e.isFile()&&report.test(p)&&/\.(?:docx|md|txt|pdf|xlsx|pptx)$/iu.test(e.name)&&!/草稿|draft|临时|^~\$/iu.test(e.name)){
        const relative=safeFile(root,p); if(relative)found.push({file:relative, template:/模板|template/iu.test(e.name), stamp:fs.statSync(path.join(root,relative)).mtimeMs});
      }
    }
  }
  return found.sort((a,b)=>Number(b.template)-Number(a.template)||b.stamp-a.stamp||a.file.localeCompare(b.file)).slice(0,4).map(({file,template})=>({file,template}));
}

const isKnowledgeKind = r => (r.family==='weekly'&&['rule','template'].includes(r.kind)) || (['browser','other'].includes(r.family)&&r.kind==='experience') || (r.family==='other'&&r.kind==='project');
export const candidateAge = 90*86400_000;
const textOk = s => typeof s==='string' && s.trim() && !sensitive(s);
const visibleCard = `k.status=r.status AND k.status IN ('active','candidate') AND (k.status='active' OR r.created>=?)`;

export class MemoryStore {
  constructor(file) {
    fs.mkdirSync(path.dirname(file),{recursive:true}); this.db=new DatabaseSync(file,{timeout:250});
    try {
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS recall_records (id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT NOT NULL,
        family TEXT NOT NULL, slot TEXT, status TEXT NOT NULL, body TEXT NOT NULL, file TEXT, source TEXT NOT NULL,
        created INTEGER NOT NULL) STRICT;
        CREATE INDEX IF NOT EXISTS recall_project ON recall_records(project,status,created);
        CREATE TABLE IF NOT EXISTS revision_events (
          event_id TEXT PRIMARY KEY, content_id TEXT NOT NULL, revision_id TEXT NOT NULL REFERENCES recall_records(id) ON DELETE CASCADE
        ) STRICT;
        CREATE INDEX IF NOT EXISTS revisions_by_content ON revision_events(content_id);
        CREATE TABLE IF NOT EXISTS knowledge_cards (
          id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT NOT NULL, family TEXT NOT NULL, slot TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('candidate','active','revoked','superseded')),
          title TEXT NOT NULL, trigger TEXT NOT NULL, rule TEXT NOT NULL, check_text TEXT NOT NULL,
          exception_text TEXT NOT NULL, source_file TEXT, source TEXT NOT NULL,
          memory_id TEXT NOT NULL UNIQUE REFERENCES recall_records(id) ON DELETE CASCADE,
          created INTEGER NOT NULL, updated INTEGER NOT NULL) STRICT;
        CREATE INDEX IF NOT EXISTS knowledge_project ON knowledge_cards(project,family,status,updated);
        CREATE TABLE IF NOT EXISTS knowledge_evidence (
          card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('user_turn','legacy_memory')),
          source TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(card_id,kind,source)) STRICT;
        CREATE TABLE IF NOT EXISTS memory_migrations (name TEXT PRIMARY KEY) STRICT;
        CREATE TABLE IF NOT EXISTS project_recall_settings (
          project TEXT PRIMARY KEY, local_judge INTEGER NOT NULL CHECK(local_judge IN (0,1))
        ) STRICT;`);
      this.#migrateKinds();
      this.#migrate();
    }catch(e){this.db.close(); throw e;}
  }
  close(){this.db.close();}
  localJudgeSetting(project){
    const row=this.db.prepare('SELECT local_judge FROM project_recall_settings WHERE project=?').get(project);
    return row?row.local_judge===1:null;
  }
  setLocalJudge(project,enabled){
    this.db.prepare(`INSERT INTO project_recall_settings VALUES (?,?)
      ON CONFLICT(project) DO UPDATE SET local_judge=excluded.local_judge`).run(project,enabled?1:0);
  }
  #tx(fn){
    if(this.inRevision)return fn();
    this.db.exec('BEGIN IMMEDIATE');
    try { const value=fn(); this.db.exec('COMMIT'); return value; }
    catch(e){this.db.exec('ROLLBACK'); throw e;}
  }
  withRevision(fn){
    if(this.inRevision)throw new Error('nested_revision');
    return this.#tx(()=>{
      this.inRevision=true;
      try{return fn();}finally{this.inRevision=false;}
    });
  }
  #migrateKinds(){
    const name='knowledge-card-kind-v1';
    if(this.db.prepare('SELECT 1 FROM memory_migrations WHERE name=?').get(name))return;
    this.#tx(()=>{
      if(this.db.prepare('SELECT 1 FROM memory_migrations WHERE name=?').get(name))return;
      if(!this.db.prepare('PRAGMA table_info(knowledge_cards)').all().some(c=>c.name==='kind')){
        this.db.exec("ALTER TABLE knowledge_cards ADD COLUMN kind TEXT NOT NULL DEFAULT 'project'");
      }
      this.db.exec(`UPDATE knowledge_cards SET kind=(SELECT r.kind FROM recall_records r WHERE r.id=knowledge_cards.memory_id)
        WHERE EXISTS (SELECT 1 FROM recall_records r WHERE r.id=knowledge_cards.memory_id AND r.kind IN ('rule','template','experience','project'))`);
      this.db.prepare('INSERT INTO memory_migrations VALUES (?)').run(name);
    });
  }
  #migrate(){
    const name='knowledge-cards-v1';
    if(this.db.prepare('SELECT 1 FROM memory_migrations WHERE name=?').get(name))return;
    this.#tx(()=>{
      if(this.db.prepare('SELECT 1 FROM memory_migrations WHERE name=?').get(name))return;
      const rows=this.db.prepare(`SELECT * FROM recall_records WHERE project!='global'
        AND (status='active' OR (status='candidate' AND created>=?)) ORDER BY created,rowid`).all(Date.now()-candidateAge);
      for(const r of rows){
        if(!isKnowledgeKind(r)||!textOk(r.body)||!textOk(r.source)||sensitive(r.file??''))continue;
        this.#putCard(r,knowledgeDraft(r.body,r),'legacy_memory');
      }
      this.db.prepare('INSERT INTO memory_migrations VALUES (?)').run(name);
    });
  }
  write(project, record, source){
    const draft=isKnowledgeKind(record)?knowledgeDraft(record.body,record):null;
    return this.#save(project,record,source,draft).memoryId;
  }
  // Called by the host on a classified user message, never exposed as a model tool.
  proposeKnowledge(project, record, source){
    const draft=record&&typeof record.body==='string'?knowledgeDraft(record.body,record):null;
    if(!draft||project==='global'||!['active','candidate'].includes(record.status))throw new Error('invalid_knowledge');
    return this.#save(project,record,source,draft);
  }
  #save(project, record, source, draft){
    if(!textOk(record.body)||!textOk(source)||sensitive(record.file??''))throw new Error('sensitive_or_empty');
    const scope=record.scope==='global'?'global':project;
    const contentId=`mem_${hash(JSON.stringify([scope,record.kind,record.slot,record.file,record.body])).slice(0,32)}`;
    const versioned=Boolean((record.slot||this.inRevision)&&record.status==='active');
    const eventKey=pointer=>hash(JSON.stringify([contentId,pointer.replace(/\/title:[^/]+(?=\/)/u,'')]));
    const eventId=eventKey(source);
    return this.#tx(()=>{
      const rejected={memoryId:null,cardId:null};
      let id=contentId;
      const original=this.db.prepare('SELECT * FROM recall_records WHERE id=?').get(id);
      if(original?.status==='revoked')return rejected;
      if(versioned&&original){
        const history=this.db.prepare(`SELECT r.status,r.id,e.event_id FROM revision_events e JOIN recall_records r ON r.id=e.revision_id WHERE e.content_id=?`).all(contentId);
        if(history.some(row=>row.status==='revoked'))return rejected;
        const replay=history.find(row=>row.event_id===eventId);
        if(replay&&replay.status!=='active'||eventKey(original.source)===eventId&&original.status==='superseded')return rejected;
        const current=history.find(row=>row.status==='active');
        if(current)id=current.id;
        else if(original.status==='superseded')id=`mem_${eventId.slice(0,32)}`;
      }
      const track=()=>{if(versioned)this.db.prepare('INSERT OR IGNORE INTO revision_events VALUES(?,?,?)').run(eventId,contentId,id);};
      const existing=id===contentId?original:this.db.prepare('SELECT * FROM recall_records WHERE id=?').get(id);
      if(existing?.status==='revoked'||existing?.status==='superseded')return rejected;
      if(existing?.status===record.status || existing?.status==='active'&&record.status==='candidate'){
        const oldCard=this.db.prepare('SELECT id FROM knowledge_cards WHERE memory_id=?').get(id);
        // A replay cannot attach a new source to already-stored material or downgrade it.
        track();return {memoryId:id,cardId:oldCard?.id??null};
      }
      const now=Date.now();
      if(record.slot&&record.status==='active'){
        this.db.prepare(`UPDATE knowledge_cards SET status='superseded',updated=? WHERE status='active' AND memory_id IN
          (SELECT id FROM recall_records WHERE project=? AND kind=? AND family=? AND slot=? AND status='active' AND id<>?)`)
          .run(now,scope,record.kind,record.family,record.slot,id);
        this.db.prepare(`UPDATE recall_records SET status='superseded' WHERE project=? AND kind=? AND family=? AND slot=? AND status='active' AND id<>?`)
          .run(scope,record.kind,record.family,record.slot,id);
      }
      this.db.prepare(`INSERT INTO recall_records VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        status=excluded.status, source=excluded.source, created=excluded.created`)
        .run(id,scope,record.kind,record.family,record.slot??null,record.status,clip(record.body,1200),record.file??null,source,now);
      const cardId=draft?this.#putCard({id,project:scope,source,created:now},draft,'user_turn'):null;
      this.db.prepare("DELETE FROM recall_records WHERE status='candidate' AND created<?").run(now-candidateAge);
      this.db.prepare("DELETE FROM recall_records WHERE id IN (SELECT id FROM recall_records WHERE project=? AND status='candidate' ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 40)").run(scope);
      if(this.db.prepare('SELECT count(*) AS n FROM recall_records').get().n>3000)throw new Error('memory_capacity');
      track();return {memoryId:id,cardId};
    });
  }
  #putCard(row,draft,kind){
    const id=`kn_${row.id.slice(4)}`;
    this.db.prepare(`INSERT INTO knowledge_cards
      (id,project,kind,family,slot,status,title,trigger,rule,check_text,exception_text,source_file,source,memory_id,created,updated)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      kind=excluded.kind,status=excluded.status,source=excluded.source,updated=excluded.updated`)
      .run(id,row.project,draft.kind??'project',draft.family,draft.slot,draft.status,draft.title,draft.trigger,draft.rule,draft.check,
        draft.exception,draft.source_file,row.source,row.id,row.created,row.created);
    this.db.prepare('INSERT OR IGNORE INTO knowledge_evidence VALUES (?,?,?,?)').run(id,kind,row.source,row.created);
    return id;
  }
  list(project, kind){
    return this.db.prepare("SELECT * FROM recall_records WHERE project IN (?, 'global') AND status IN ('active','candidate') AND (status!='candidate' OR created>=?) AND (? IS NULL OR kind=?) ORDER BY created DESC, rowid DESC LIMIT 256").all(project,Date.now()-candidateAge,kind??null,kind??null);
  }
  read(project,id){return this.db.prepare("SELECT * FROM recall_records WHERE project IN (?, 'global') AND id=? AND status IN ('active','candidate') AND (status!='candidate' OR created>=?)").get(project,id,Date.now()-candidateAge)??null;}
  memoryCounts(project){
    return this.db.prepare(`SELECT kind,status,count(*) AS count FROM recall_records WHERE project=?
      AND (status='active' OR (status='candidate' AND created>=?)) GROUP BY kind,status ORDER BY kind,status`).all(project,Date.now()-candidateAge);
  }
  revoke(project,id){
    return this.#tx(()=>{
      const found=this.db.prepare(`UPDATE recall_records SET status='revoked', body='', file=NULL, source='' WHERE project=? AND id=? AND status!='revoked'`).run(project,id).changes===1;
      if(found){
        this.db.prepare('DELETE FROM knowledge_evidence WHERE card_id=(SELECT id FROM knowledge_cards WHERE project=? AND memory_id=?)').run(project,id);
        this.db.prepare(`UPDATE knowledge_cards SET status='revoked', rule='', source_file=NULL, source='',updated=? WHERE project=? AND memory_id=?`).run(Date.now(),project,id);
      }
      return found;
    });
  }
  listKnowledge(project, family=null, {kind=null, status=null}={}){
    return this.db.prepare(`SELECT k.* FROM knowledge_cards k JOIN recall_records r ON r.id=k.memory_id
      WHERE k.project=? AND r.project=k.project AND ${visibleCard} AND (? IS NULL OR k.family=?)
      AND (? IS NULL OR k.kind=?) AND (? IS NULL OR k.status=?)
      ORDER BY k.updated DESC,k.rowid DESC LIMIT 256`).all(project,Date.now()-candidateAge,family,family,kind,kind,status,status);
  }
  readKnowledge(project,id){
    const row=this.db.prepare(`SELECT k.* FROM knowledge_cards k JOIN recall_records r ON r.id=k.memory_id
      WHERE k.project=? AND r.project=k.project AND ${visibleCard} AND k.id=?`).get(project,Date.now()-candidateAge,id);
    if(!row)return null;
    const evidence=this.db.prepare('SELECT kind,source,created FROM knowledge_evidence WHERE card_id=? ORDER BY created DESC').all(row.id);
    return {...row,evidence};
  }
  knowledgeGate(project, query, excludeSource=null, excludeCard=()=>false) {
    const family=route(query);
    if(sensitive(query)||resumeName(query)!==null)return {family,decision:'no_matching_knowledge',active:[],candidates:[]};
    const q=words(query);
    const ranked=this.listKnowledge(project,family).filter(r=>r.source!==excludeSource&&!excludeCard(r))
      .map(r=>[r,matches(q,words(`${r.title} ${r.trigger} ${r.rule}`))])
      .filter(([,score])=>score>=(family==='other'?2:1)).sort((a,b)=>b[1]-a[1]).map(([r])=>r);
    const active=ranked.filter(r=>r.status==='active').slice(0,3);
    const candidates=ranked.filter(r=>r.status==='candidate').slice(0,2);
    // Legacy databases may contain multiple active templates/section defaults. Don't pick a winner by recency.
    const slots=ranked.filter(r=>r.status==='active').map(r=>r.slot);
    const conflict=slots.some((slot,i)=>slots.indexOf(slot)!==i);
    return {family,decision:conflict?'reference_conflict':active.length?'reference_available':candidates.length?'candidate_only':'no_matching_knowledge',active:conflict?[]:active,candidates:conflict?[]:candidates};
  }
  recall(project, query, {excludeSource=null}={}){
    const family=route(query), q=words(query), wanted=resumeName(query);
    const scored=[]; const rows=this.list(project).filter(r=>r.source!==excludeSource);
    if(wanted!==null){
      const tasks=rows.filter(r=>r.kind==='task'&&(wanted? r.slot===wanted:true));
      return tasks.length===1?tasks:[];
    }
    for(const r of rows){
      if(r.kind==='task'||r.project!=='global'&&isKnowledgeKind(r))continue;
      const overlap=matches(q,words(r.body));
      if((r.family===family||r.family==='other')&&overlap>=2)scored.push([r,overlap]);
    }
    const ranked=scored.sort((a,b)=>b[1]-a[1]).map(([r])=>r);
    return ['preference','project'].flatMap(kind=>ranked.filter(r=>r.kind===kind).slice(0,1));
  }
}
