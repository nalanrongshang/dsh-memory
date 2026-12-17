import { candidateAge, clip, hash, sensitive, words } from './memory.js';
import { conditionalTeaching, nonAssertedCue, normalizedCue } from './teaching.js';
import { signature } from './branches.js';

const edition=3;
const waiting={
  key:'browser.dynamic-form.wait-interactable',
  phase:'choose_wait', object:'dynamic_form',
  tags:['choose_wait','dynamic_form'],
  cue:'动态表单弹窗已显示，正在决定怎样等待目标控件可交互。',
  action:'优先等待目标控件可交互，不用固定延时代替就绪条件。',
  mustObserve:{visible:true}, conditions:{interactable:false},
  check:'核对当前目标控件是否已经可交互。',
};
const listReady={key:'browser.list.wait-then-count',phase:'choose_wait',object:'loading_list',tags:['choose_wait','loading_list'],
  cue:'列表已经显示但数据仍在加载，等待加载完成后核对条数。',action:'等列表加载完成，再核对实际条数；不要用固定延时替代就绪条件。',
  mustObserve:{visible:true},conditions:{interactable:false},check:'核对列表是否仍在加载。'};
const locator={key:'browser.form.semantic-locator',phase:'choose_locator',object:'form_field',tags:['choose_locator','form_field'],
  cue:'表单字段存在，正在选择元素定位方式。',action:'优先按可见标签定位字段，不要写死选择器。',
  mustObserve:{visible:true},conditions:{},check:''};
const verifyValue={key:'browser.form.verify-value',phase:'verify_result',object:'form_field',tags:['verify_result','form_field'],
  cue:'回填后页面出现提示，需要核对字段真实回显。',action:'不要只看提示，核对页面实际回填值后再判断是否成功。',
  mustObserve:{visible:true},conditions:{},check:''};
const patterns=new Map([waiting,listReady,locator,verifyValue].map(pattern=>[pattern.key,pattern]));
const fixedDelay=/^(?:请)?(?:不要(?:再)?|别|不能|禁止|不用|不再)(?:用|写|使用)?固定(?:延时|等待)$/u;
const readyControl=/^(?:请)?(?:先等|应等|要等|等待|改为等)(?:到)?(?:目标)?(?:控件|元素|按钮)(?:变成|变得|达到)?(?:可以(?:点击|操作|交互)|可(?:点击|操作|交互))$/u;

export function compileCorrection(body){
  if(typeof body!=='string'||sensitive(body))return null;
  const taught=conditionalTeaching(body);
  if(taught)return `taught:${JSON.stringify(taught)}`;
  const text=body.replace(/^(?:请)?记住[：: ]*/u,'').replace(/^以后[，,：: ]*/u,'').trim();
  const parts=text.replace(/[。！.!]+$/u,'').split(/[，,；;。]/u).map(part=>part.trim());
  if(parts.length===2&&/^(?:不要|不用|别)等(?:待)?(?:目标)?(?:控件|元素|按钮)可(?:交互|点击|操作)$/u.test(parts[0])&&
     /^(?:改成|改用|直接用|可以用)固定(?:延时|等待)$/u.test(parts[1]))return `!${waiting.key}`;
  if(parts.length===3&&fixedDelay.test(parts[0])&&/^(?:先等|等待)列表加载完成$/u.test(parts[1])&&/^(?:再)?核对(?:实际)?条数$/u.test(parts[2]))return listReady.key;
  if(parts.length===2&&/^(?:不要|别)(?:写死|硬编码)选择器$/u.test(parts[0])&&/^(?:先|优先)(?:按|用)标签定位$/u.test(parts[1]))return locator.key;
  if(parts.length===2&&/^(?:不要|别)只看(?:成功)?提示$/u.test(parts[0])&&/^(?:先|要|再)核对(?:页面)?(?:实际)?回填值$/u.test(parts[1]))return verifyValue.key;
  return parts.length===2&&fixedDelay.test(parts[0])&&readyControl.test(parts[1])?waiting.key:null;
}

function decode(compiled){
  if(!compiled.startsWith('taught:'))return patterns.get(compiled);
  const {cue,action,group,guards,provisional}=JSON.parse(compiled.slice(7));
  return {key:`taught:${group}`,cue,action,guards,provisional,tags:[],mustObserve:{},conditions:{},check:'',authored:true};
}

const eligible=`r.project=? AND r.kind='experience' AND r.family IN ('browser','other')
  AND (r.status='active' OR (r.status='candidate' AND r.created>=?))`;

export class ExperienceCycle {
  constructor(store){
    this.db=store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS experience_compiled (
      memory_id TEXT PRIMARY KEY REFERENCES recall_records(id) ON DELETE CASCADE,
      edition INTEGER NOT NULL, pattern TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS experience_paused (
      project TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(project,id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS branch_signals (
      project TEXT NOT NULL, branch TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES recall_records(id) ON DELETE CASCADE,
      label TEXT NOT NULL, PRIMARY KEY(project,branch,source_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS branch_changes (
      event_id TEXT PRIMARY KEY,project TEXT NOT NULL,branch TEXT NOT NULL,base_id TEXT NOT NULL,
      source_id TEXT NOT NULL REFERENCES recall_records(id) ON DELETE CASCADE,version INTEGER NOT NULL,checks INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS branch_examples (
      project TEXT NOT NULL,branch TEXT NOT NULL,source_id TEXT NOT NULL REFERENCES recall_records(id) ON DELETE CASCADE,
      facts TEXT NOT NULL,PRIMARY KEY(project,branch,source_id,facts)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS examples_remove_hidden AFTER UPDATE OF status ON recall_records
    WHEN new.status IN ('revoked','superseded') BEGIN DELETE FROM branch_examples WHERE source_id=new.id; END;
    CREATE TRIGGER IF NOT EXISTS signal_remove_hidden AFTER UPDATE OF status ON recall_records
    WHEN new.status IN ('revoked','superseded') BEGIN DELETE FROM branch_signals WHERE source_id=new.id; END;
    CREATE TRIGGER IF NOT EXISTS experience_remove_hidden AFTER UPDATE OF status ON recall_records
    WHEN new.status IN ('revoked','superseded')
    BEGIN DELETE FROM experience_compiled WHERE memory_id=new.id; END;`);
  }
  drain(project, {limit=8}={}){
    const budget=Number.isSafeInteger(limit)&&limit>0?Math.min(limit,32):8;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const pending=this.db.prepare(`SELECT r.id,r.body FROM recall_records r LEFT JOIN experience_compiled c ON c.memory_id=r.id
        WHERE ${eligible}
        AND (c.edition IS NULL OR c.edition<?) ORDER BY r.created,r.id LIMIT ?`)
        .all(project,Date.now()-candidateAge,edition,budget);
      const save=this.db.prepare(`INSERT INTO experience_compiled VALUES(?,?,?)
        ON CONFLICT(memory_id) DO UPDATE SET edition=excluded.edition,pattern=excluded.pattern`);
      let compiled=0;
      for(const row of pending){
        const pattern=compileCorrection(row.body);
        save.run(row.id,edition,pattern);
        if(pattern)compiled++;
      }
      this.db.exec('COMMIT');
      return {processed:pending.length,compiled};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  catalog(project, excludeSession=null, currentTurn=null){
    const rows=this.db.prepare(`SELECT c.pattern,r.id,r.body,r.source,r.status,c.edition,(? IS NOT NULL AND substr(r.source,1,length(?))=?) AS same_session
      FROM recall_records r LEFT JOIN experience_compiled c ON r.id=c.memory_id
      WHERE r.project=? AND r.kind='experience' AND (c.pattern IS NOT NULL OR c.edition<? OR (c.edition IS NULL AND r.family='other'))
      AND (r.status='active' OR (r.status='candidate' AND r.created>=?))
      ORDER BY r.created DESC,r.id`)
      .all(excludeSession,excludeSession,excludeSession,project,edition,Date.now()-candidateAge);
    const groups=new Map(), actions=new Map(), conflicts=new Set();
    const signals=new Map(this.db.prepare('SELECT * FROM branch_signals WHERE project=?').all(project).map(row=>[row.source_id,row]));
    const paused=this.paused(project);
    const versions=new Map(this.db.prepare('SELECT source_id,version FROM branch_changes WHERE project=?').all(project).map(row=>[row.source_id,row.version]));
    const duplicateScope=new Set(), scopes=new Map();
    for(const row of rows){
      const raw=row.edition===edition?row.pattern:compileCorrection(row.body);
      if(raw?.startsWith('!')){conflicts.add(raw.slice(1));continue;}
      const pattern=raw&&decode(raw);
      if(!pattern)continue;
      const previousTeaching=row.same_session&&currentTurn!=null&&pattern.authored&&!pattern.provisional&&
        row.status==='active'&&!row.source.startsWith(`${excludeSession}${currentTurn}/`)&&!row.source.startsWith(`${excludeSession}unknown/`);
      if(row.same_session&&currentTurn!=null&&!previousTeaching)continue;
      const familyId=`exp_${hash(`${project}:${pattern.key}`).slice(0,32)}`;
      const key=pattern.guards?`${pattern.key}:${hash(signature(pattern.guards))}`:pattern.key;
      const actionKey=normalizedCue(pattern.action);
      const scopeKey=`${pattern.key}:${actionKey}`;
      if(scopes.has(scopeKey)&&scopes.get(scopeKey)!==!!pattern.guards)duplicateScope.add(familyId);
      scopes.set(scopeKey,!!pattern.guards);
      if(actions.has(key)&&actions.get(key)!==actionKey)conflicts.add(key);
      actions.set(key,actionKey);
      if(row.same_session&&!pattern.authored)continue;
      const id=`exp_${hash(`${project}:${key}`).slice(0,32)}`;
      const item=groups.get(key)??{...pattern,key,id,familyId,branchId:id,evidence:[],evidenceCount:0};
      groups.set(key,item);
      if(row.same_session&&!previousTeaching)continue;
      item.evidenceCount++;
      if(item.evidence.length<3)item.evidence.push(row.id);
      if(!pattern.provisional)item.provisional=false;
      if(signals.get(row.id)?.branch===id&&!item.signal){
        item.signal=signals.get(row.id).label;
        if(item.signal==='useful')item.evidence=[row.id,...item.evidence.filter(value=>value!==row.id)].slice(0,3);
      }
      item.revisionId=item.evidence[0];
      item.version=versions.get(item.revisionId)??1;
    }
    const cards=[],blocked=[],held=new Set();
    for(const card of groups.values()){
      if(duplicateScope.has(card.familyId)){
        if(!held.has(card.familyId))blocked.push({id:card.familyId,cue:card.cue,authored:true,blocked:true});
        held.add(card.familyId);continue;
      }
      if(conflicts.has(card.key)||!card.evidenceCount){
        if(card.authored)blocked.push({id:card.id,cue:card.cue,guards:card.guards,authored:true,blocked:true});
      }else{
        if(card.guards&&paused.has(card.familyId))card.legacyPaused=true;
        if(paused.has(card.id))card.paused=true;
        cards.push(card);
      }
    }
    return {cards,blocked,conflicts:conflicts.size+held.size};
  }
  signal(project,entry,label,sourceId=entry.evidence[0]){
    if(!['useful','unhelpful'].includes(label))return;
    if(!entry.evidence.includes(sourceId))throw new Error('invalid_evidence');
    this.db.prepare('DELETE FROM branch_signals WHERE project=? AND branch=?').run(project,entry.id);
    this.db.prepare('INSERT INTO branch_signals VALUES(?,?,?,?)').run(project,entry.id,sourceId,label);
    if(label==='unhelpful')this.db.prepare('DELETE FROM branch_examples WHERE project=? AND branch=?').run(project,entry.id);
  }
  cards(project, excludeSession=null){return this.catalog(project,excludeSession).cards;}
  paused(project){
    return new Set(this.db.prepare('SELECT id FROM experience_paused WHERE project=? ORDER BY id').all(project).map(row=>row.id));
  }
  setPaused(project,id,paused){
    if(!/^exp_[a-f0-9]{32}$/u.test(id))return false;
    if(!paused)return this.db.prepare('DELETE FROM experience_paused WHERE project=? AND id=?').run(project,id).changes===1;
    if(!this.cards(project).some(entry=>entry.id===id))return false;
    this.db.prepare('INSERT OR IGNORE INTO experience_paused VALUES (?,?)').run(project,id);
    return true;
  }
  status(project){
    const counts=this.db.prepare(`SELECT count(*) AS total, sum(c.edition IS NULL OR c.edition<?) AS pending,
      sum(c.edition=? AND c.pattern IS NULL) AS raw_only FROM recall_records r
      LEFT JOIN experience_compiled c ON c.memory_id=r.id WHERE ${eligible}`).get(edition,edition,project,Date.now()-candidateAge);
    const catalog=this.catalog(project);
    return {recorded:counts.total,pending:counts.pending??0,raw_only:counts.raw_only??0,organized:catalog.cards.length,conflicts:catalog.conflicts};
  }
}

const abstain=()=>({decision:'no_recall'});
export const experienceObjects=['dynamic_form','loading_list','form_field','permission','other','unknown'];
export const experiencePhases=['choose_wait','choose_locator','verify_result','observe','execute','unknown'];
export function matchAuthored(query,cards){
  if(sensitive(query)||nonAssertedCue(query))return [];
  const text=normalizedCue(query);
  const matched=cards.filter(item=>item.authored&&!item.guards&&text.includes(normalizedCue(item.cue)));
  return matched.filter(item=>!matched.some(other=>other!==item&&normalizedCue(other.cue).includes(normalizedCue(item.cue))))
    .sort((first,second)=>second.cue.length-first.cue.length).slice(0,2)
    .map(item=>({cue:item.cue,reference:item.action,evidence:item.evidence}));
}
export function decisionState(input){
  if(!input||!experiencePhases.includes(input.phase)||!experienceObjects.includes(input.object))return null;
  if(['visible','interactable'].some(key=>input[key]!==undefined&&typeof input[key]!=='boolean'))return null;
  if(input.cue!==undefined&&(typeof input.cue!=='string'||sensitive(input.cue)))return null;
  return {phase:input.phase,object:input.object,visible:input.visible,interactable:input.interactable,cue:clip(input.cue??'',240)};
}

function compatibility(state, item){
  if(state.phase!==item.phase||state.object!==item.object||Object.entries(item.mustObserve).some(([key,value])=>state[key]!==value))return 'inapplicable';
  const conditions=Object.entries(item.conditions);
  if(conditions.some(([key,value])=>state[key]!==undefined&&state[key]!==value))return 'inapplicable';
  return conditions.some(([key])=>state[key]===undefined)?'verify':'applicable';
}

export async function matchExperience(input, cards, {candidateProviders=[], judge=null}={}){
  const state=decisionState(input);
  if(!state)return abstain();
  const query=words(state.cue);
  const selected=new Map();
  const allowed=new Map(cards.map(item=>[item.id,item]));
  const add=(id, route)=>{if(!allowed.has(id))return;const via=selected.get(id)??new Set();via.add(route);selected.set(id,via);};
  for(const item of allowed.values()){
    if(item.tags.includes(state.phase)&&item.tags.includes(state.object))add(item.id,'tags');
    if([...words(item.cue)].some(word=>query.has(word)))add(item.id,'lexical');
  }
  for(const provider of candidateProviders){
    const ids=await provider(structuredClone(state),structuredClone([...allowed.values()]));
    if(Array.isArray(ids))for(const id of ids.slice(0,16))add(id,'external');
  }
  const ranked=[];
  for(const [id,via] of selected){
    const item=allowed.get(id), applies=compatibility(state,item);
    if(applies==='inapplicable')continue;
    const utility=judge?await judge({state:structuredClone(state),item:structuredClone(item),applicability:applies,routes:[...via]}):1;
    if(!Number.isFinite(utility)||utility<=0)continue;
    ranked.push({item,applies,utility});
  }
  ranked.sort((left,right)=>right.utility-left.utility||left.item.id.localeCompare(right.item.id));
  const best=ranked[0];
  if(!best||ranked.some(entry=>entry!==best&&entry.utility===best.utility&&entry.item.action!==best.item.action))return abstain();
  if(best.applies==='verify')return {decision:'verify',check:best.item.check};
  return {decision:'reference',id:best.item.id,reference:best.item.action,evidence:best.item.evidence,
    status:'unverified_reference'};
}
