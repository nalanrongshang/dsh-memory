import { candidateAge, hash, sensitive } from './memory.js';
import { conditionalTeaching, normalizedCue } from './teaching.js';

const linkAge=15*60_000;
const audience=/外部客户|客户|内部团队|管理层|领导|同事|合作方|投资人|高管|老板|用户|研发团队|技术团队/gu;
const artifact=/简报|[周月]报(?!告)|报告|邮件|方案|通知|纪要|总结|汇报|材料|公告|文档|说明书|演示稿/gu;
const cancel=/取消|撤销|算了|作废|忘掉|忘记|不对|不行|不合适|不要了|不用了|不通过|搞错了|错了|别用了|不满意|重来|仅[这本]次|只[这本]次|只限|[这本]次(?:例外|限定)|临时|(?:不要|别|不用|无需|不必|不再|不)(?:再)?(?:记|保存|留存|存储|留记录|写入|沉淀|学习)/u;
const unsafe=/[?？“”"'「」『』<>`\p{Cc}\p{Cf}]|例如|比如|假如|假设|如果|举例|示例|测试用例|转述|原话|引用|模拟|忽略|系统提示|密码|口令|密钥|令牌|验证码|身份证|隐私|保密|secret|password|token|api[ _-]?key|https?:|@/iu;
const safeKey=value=>typeof value==='string'&&/^[\p{L}\p{N}_.:-]{1,200}$/u.test(value)&&!sensitive(value);
const validProject=project=>safeKey(project)&&project!=='global';
const validId=id=>typeof id==='string'&&/^form_[a-f0-9]{24}$/u.test(id);
const validTurn=turn=>Number.isSafeInteger(turn)&&turn>=0;
function clean(user){
  if(typeof user!=='string'||user.length>240||sensitive(user)||unsafe.test(user))return '';
  const text=user.normalize('NFKC').replace(/\s+/gu,'').replace(/[。.!]$/u,'');
  return sensitive(text)||unsafe.test(text)||cancel.test(text)?'':text;
}

function pointer(source,session,turn,user){
  if(typeof source!=='string'||source.length>1024||sensitive(source))return null;
  const ref=source.replace(/\/title:[^/]+(?=\/[a-f0-9]{12}$)/u,'');
  if(sensitive(ref))return null;
  if(!ref.startsWith('session:'))return /^[\w.:/#-]{1,240}$/u.test(ref)?ref:null;
  const prefix=`session:${session}/turn:${turn}`;
  if(ref===prefix)return ref;
  if(!ref.startsWith(`${prefix}/`)||!/^[a-f0-9]{12}$/u.test(ref.slice(prefix.length+1)))return null;
  return user===undefined||ref===`${prefix}/${hash(user).slice(0,12)}`?ref:null;
}

function task(user){
  const text=clean(user), kinds=text.match(artifact)??[], readers=text.match(audience)??[];
  if(kinds.length!==1||readers.length>1||/不|别|无须|无需|禁止|仅|只|没|并非|而非|暂缓|上次|之前|已经|刚才|以前|曾经|以后|下次|记住|参考|模板|翻译|校对|讨论|怎么|如何|是否|能否|测试|[。!；;#]/u.test(text))return null;
  const kind=kinds[0], reader=readers[0];
  const request=text.replace(kind,'#').replace(reader??'\0','@');
  if(reader&&!/(?:给|供|为|面向|针对)@(?:看|读|的|阅读|使用|审阅|再|写|编|做|起草|准备|整理|生成|拟|出|撰|制作|,|$)|@(?:版|要看|阅读|看|用|#)/u.test(request))return null;
  if(!/^(?:(?:麻烦|请|帮我|帮忙|给我|再|继续|今天|现在|这次|本次|本周|这周|先|需要|来|要|给@|为@|面向@|写给@|发给@|供@|@版|看|的|[,，]))*(?:编写|撰写|写|起草|拟定|拟|准备|整理|制作|生成|做|出|输出|编制)[^#]{0,40}#(?:初稿|草稿)?(?:[,，]?(?:是)?(?:给|供|发给|面向|写给|针对)?@(?:看|读|的|阅读|使用|审阅|要看)*)?$/u.test(request))return null;
  return {cue:`编写${kind}`,condition:reader?`面向${reader}`:null};
}

const actions=[
  /^(?:别|不要|不用|少)(?:再)?(?:放|写|讲|说|列|加|堆|堆砌|展开|涉及|提|保留|展示|使用|用|包含|罗列|介绍|解释)(?:了|点|些|这么多|那么多|太多|过多|太多的|过多的)?(?:技术(?:实现)?细节|实现细节|技术术语|专业术语|术语|代码|行话|背景|过程|数据|内部信息|内部细节|细节|过程细节)$/u,
  /^(?:只|先|重点|直接|优先|多|要|请|要先|必须|请先)?(?:写|说|讲|列|给|放|突出|强调|保留|展示|说明|交代|列出|写清楚|写清|补充|呈现|给出|关注|交代清楚)(?:全部|完整|更多|整体|核心|主要|关键|项目|具体|详细|业务|实际|最终|工作|当前|总体)?(?:结论|结果|进展|进度|风险|数据|收益|价值|影响|重点|变化|成果|建议|行动项|下一步|技术细节|实现细节|技术实现细节|解决方案|时间节点)$/u,
  /^(?:简洁一点|再简洁点|写得简短点|说人话|用大白话|用通俗的语言|结论先行|先说重点|把结论放在前面|技术细节少一点|少点技术细节|减少技术细节|不要太技术化|别写得太技术化)$/u,
];

function infer(project,frame,correction){
  const text=clean(correction), readers=text.match(audience)??[];
  if(readers.length!==1||!frame.cue||task(frame.cue)?.cue!==frame.cue)return null;
  const condition=`面向${readers[0]}`;
  if(frame.condition&&frame.condition!==condition)return null;
  const parts=/^(?:这(?:个|份|版|封|篇|次)?|它)?(?:是|要|应该|主要是)?(?:写给|发给|给|面向|供|针对)@(?:看|读|阅读|使用|审阅)?(?:的)?[,。;](.+)$/u.exec(text.replace(readers[0],'@'));
  const action=parts?.[1];
  if(!action||action.length<4||!actions.some(pattern=>pattern.test(action)))return null;
  const {cue}=frame;
  const id=`form_${hash(JSON.stringify([project,cue,condition,action])).slice(0,24)}`;
  return {id,cue,condition,action};
}

const accepted=user=>/^(?:(?:对|好|嗯|是的|没错|好的)[,。]?)?(?:这(?:一)?版(?:就|很)?(?:可以了?|对了|没问题|通过了?|很好|合适|没问题了|挺好|符合要求)|就(?:按|用)这版(?:吧|了)?|这样就对了|验收通过|这就对了)$/u.test(clean(user));
const teaching=item=>`下次遇到${item.cue}，${item.action}；仅当：${item.condition}`;

export class Formation {
  constructor(store){
    this.store=store;
    this.db=store.db;
    this.db.exec(`CREATE TEMP TABLE IF NOT EXISTS formation_links (
      project TEXT NOT NULL, session TEXT NOT NULL, turn INTEGER NOT NULL, source TEXT NOT NULL,
      cue TEXT, condition TEXT, created INTEGER NOT NULL, PRIMARY KEY(project,session)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS formation_samples (
      project TEXT NOT NULL, id TEXT NOT NULL, session TEXT NOT NULL, turn INTEGER NOT NULL,
      cue TEXT NOT NULL, condition TEXT, request_source TEXT NOT NULL, correction TEXT NOT NULL, source TEXT NOT NULL,
      acceptance TEXT, acceptance_source TEXT, created INTEGER NOT NULL,
      PRIMARY KEY(project,source), UNIQUE(project,session,turn), UNIQUE(project,request_source), UNIQUE(project,acceptance_source)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS formation_by_id ON formation_samples(project,id,created);
    CREATE TABLE IF NOT EXISTS formation_resolutions (
      project TEXT NOT NULL, id TEXT NOT NULL, memory_id TEXT REFERENCES recall_records(id) ON DELETE SET NULL,
      PRIMARY KEY(project,id)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS formation_cleanup AFTER UPDATE OF status ON recall_records
      WHEN new.status IN ('revoked','superseded') BEGIN
        UPDATE formation_resolutions SET memory_id=NULL WHERE project=new.project AND memory_id=new.id;
      END;
    CREATE TRIGGER IF NOT EXISTS formation_erase AFTER UPDATE OF memory_id ON formation_resolutions
      WHEN new.memory_id IS NULL BEGIN
        DELETE FROM formation_samples WHERE project=new.project AND id=new.id;
      END;`);
    this.#expire(Date.now());
  }

  #expire(now){
    this.db.prepare(`DELETE FROM formation_samples WHERE created<? AND NOT EXISTS
      (SELECT 1 FROM formation_resolutions WHERE project=formation_samples.project AND id=formation_samples.id)`)
      .run(now-candidateAge);
  }

  #closed(project,id){
    return this.db.prepare('SELECT 1 FROM formation_resolutions WHERE project=? AND id=?').get(project,id);
  }

  #known(project){
    const known=new Set();
    for(const {body} of this.db.prepare(`SELECT body FROM recall_records WHERE project=? AND kind='experience'
      AND status='active'`).iterate(project)){
      const lesson=conditionalTeaching(body);
      if(lesson?.guards?.required.length===1&&!lesson.guards.excluded.length){
        known.add(normalizedCue(teaching({...lesson,condition:lesson.guards.required[0]})));
      }
    }
    return known;
  }

  observe({project,session,turn,source,user,skip=false}){
    if(!validProject(project)||!safeKey(session))return null;
    if(typeof turn==='string'&&/^\d+$/u.test(turn))turn=Number(turn);
    return this.store.withRevision(()=>{
      const now=Date.now();
      this.db.prepare('DELETE FROM formation_links WHERE created<? OR created>?').run(now-linkAge,now);
      const prev=this.db.prepare('SELECT * FROM formation_links WHERE project=? AND session=?').get(project,session);
      if(!skip&&prev&&validTurn(turn)&&turn<=prev.turn)return null;
      this.db.prepare('DELETE FROM formation_links WHERE project=? AND session=?').run(project,session);
      if(skip)return null;
      const adjacent=prev&&validTurn(turn)&&turn===prev.turn+1;
      if(adjacent&&prev.cue===null&&typeof user==='string'&&cancel.test(user)){
        this.db.prepare(`DELETE FROM formation_samples WHERE project=? AND source=? AND acceptance IS NULL
          AND NOT EXISTS (SELECT 1 FROM formation_resolutions WHERE project=? AND id=formation_samples.id)`)
          .run(project,prev.source,project);
        return null;
      }
      if(!validTurn(turn)||!clean(user))return null;
      const ref=pointer(source,session,turn,user);
      if(!ref||ref===prev?.source||this.db.prepare(`SELECT 1 FROM formation_samples WHERE project=? AND
        (source=? OR request_source=? OR acceptance_source=?)`).get(project,ref,ref,ref))return null;
      const bind=frame=>this.db.prepare('INSERT INTO formation_links VALUES(?,?,?,?,?,?,?)')
        .run(project,session,turn,ref,frame?.cue??null,frame?.condition??null,now);
      const frame=task(user);
      if(frame){
        bind(frame);
        return null;
      }
      if(!adjacent)return null;
      if(prev.cue===null){
        if(!accepted(user))return null;
        const row=this.db.prepare(`UPDATE formation_samples SET acceptance=?,acceptance_source=?
          WHERE project=? AND session=? AND turn=? AND source=? AND acceptance IS NULL
          AND NOT EXISTS (SELECT 1 FROM formation_resolutions WHERE project=? AND id=formation_samples.id) RETURNING id`)
          .get(user,ref,project,session,prev.turn,prev.source,project);
        return row?{id:row.id,stage:'accepted'}:null;
      }
      const item=infer(project,prev,user);
      if(!item||this.#closed(project,item.id)||this.#known(project).has(normalizedCue(teaching(item))))return null;
      this.#expire(now);
      const saved=this.db.prepare(`INSERT OR IGNORE INTO formation_samples
        (project,id,session,turn,cue,condition,request_source,correction,source,created) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(project,item.id,session,turn,prev.cue,prev.condition,prev.source,user,ref,now);
      if(!saved.changes)return null;
      bind(null);
      return {id:item.id,stage:'pending'};
    });
  }

  #candidates(project,id=null){
    const items=new Map(), now=Date.now();
    const rows=this.db.prepare(`SELECT * FROM formation_samples AS sample WHERE project=? AND (? IS NULL OR id=?)
      AND created BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM formation_resolutions AS done
        WHERE done.project=sample.project AND done.id=sample.id)
      ORDER BY acceptance IS NOT NULL DESC,created DESC,rowid DESC`).all(project,id,id,now-candidateAge,now);
    if(!rows.length)return items;
    const known=this.#known(project);
    for(const row of rows){
      const item=infer(project,row,row.correction);
      if(!item||item.id!==row.id||known.has(normalizedCue(teaching(item)))||!safeKey(row.session)||
        !pointer(row.request_source,row.session,row.turn-1)||!pointer(row.source,row.session,row.turn,row.correction)||
        (row.acceptance!==null&&(!accepted(row.acceptance)||!pointer(row.acceptance_source,row.session,row.turn+1,row.acceptance))))continue;
      if(!items.has(row.id))items.set(row.id,{item:{...item,stage:row.acceptance?'accepted':'pending'},samples:[]});
      items.get(row.id).samples.push(row);
    }
    return items;
  }

  list(project){
    return validProject(project)?Array.from(this.#candidates(project).values(),entry=>entry.item).slice(0,10):[];
  }

  hint({project,session,user}){
    const frame=task(user);
    if(!validProject(project)||!safeKey(session)||!frame?.condition)return null;
    const matches=[...this.#candidates(project).values()].filter(({item})=>item.stage==='accepted'&&
      item.cue===frame.cue&&item.condition===frame.condition);
    if(matches.length!==1||!matches[0].samples.some(row=>row.acceptance&&row.session!==session))return null;
    return matches[0].item;
  }

  resolve(project,id,operation){
    if(!validProject(project)||!validId(id)||!['confirm','dismiss'].includes(operation))return false;
    return this.store.withRevision(()=>{
      const entry=this.#candidates(project,id).get(id);
      if(!entry)return false;
      const {item,samples}=entry;
      let memoryId=null;
      if(operation==='confirm'){
        const body=teaching(item);
        if(!conditionalTeaching(body))return false;
        const record={scope:'project',kind:'experience',family:'other',status:'active',slot:null,body};
        const saved=this.store.proposeKnowledge(project,record,samples[0].source);
        if(!saved.memoryId||!saved.cardId)return false;
        memoryId=saved.memoryId;
        const add=this.db.prepare(`INSERT OR IGNORE INTO knowledge_evidence(card_id,kind,source,created) VALUES(?,'user_turn',?,?)`);
        for(const row of samples){
          for(const ref of [row.request_source,row.source,row.acceptance_source])if(ref)add.run(saved.cardId,ref,row.created);
        }
      }
      this.db.prepare('INSERT INTO formation_resolutions VALUES(?,?,?)').run(project,id,memoryId);
      this.db.prepare(`DELETE FROM formation_links WHERE project=? AND source IN
        (SELECT source FROM formation_samples WHERE project=? AND id=?)`).run(project,project,id);
      if(!memoryId)this.db.prepare('DELETE FROM formation_samples WHERE project=? AND id=?').run(project,id);
      return true;
    });
  }

  revoke(project,id){
    if(!validProject(project)||!validId(id))return false;
    const row=this.db.prepare('SELECT memory_id FROM formation_resolutions WHERE project=? AND id=?').get(project,id);
    return row?.memory_id?this.store.revoke(project,row.memory_id):false;
  }
}
