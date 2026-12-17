import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Formation } from '../formation.js';
import { MemoryStore, hash, candidateAge } from '../memory.js';
import { ExperienceCycle } from '../experience-cycle.js';

const project='p_demo', request='帮我写份交付简报。', correction='是给客户看的，别放这么多技术细节。';
const approval='对，这版可以。', query='请编写交付简报，面向客户。';
const source=(session,turn,user)=>`session:${session}/turn:${turn}/${hash(user).slice(0,12)}`;

function setup(context,file=':memory:'){
  const store=new MemoryStore(file);
  let closed=false;
  const close=()=>{if(!closed)store.close();closed=true;};
  context.after(close);
  const formation=new Formation(store);
  function say(turn,user,session='train',options={}){
    return formation.observe({project,session,turn,user,source:source(session,turn,user),...options});
  }
  function learn(session='train',first=request,second=correction){
    say(1,first,session);
    say(2,second,session);
    return say(3,approval,session);
  }
  const hint=(user=query,session='apply')=>formation.hint({project,session,user});
  return {store,db:store.db,formation,say,learn,hint,close};
}

test('紧邻纠正与验收分阶段，只提示独立会话中可核实的任务和受众',context=>{
  const {store,formation,say,hint}=setup(context);
  assert.equal(say(1,request),null);
  const pending=say(2,correction);
  const item={id:pending.id,cue:'编写简报',condition:'面向客户',action:'别放这么多技术细节',stage:'pending'};
  assert.deepEqual(pending,{id:item.id,stage:'pending'});
  assert.deepEqual(formation.list(project),[item]);
  assert.equal(hint(),null);
  assert.deepEqual(say(3,approval),{id:item.id,stage:'accepted'});
  item.stage='accepted';
  assert.deepEqual(formation.list(project),[item]);
  assert.deepEqual(hint(),item);
  assert.deepEqual(hint('给客户再写一份项目进度简报。'),item);
  assert.equal(hint(query,'train'),null);
  assert.deepEqual(formation.list('p_other'),[]);
  assert.equal(formation.hint({project:'p_other',session:'apply',user:query}),null);
  for(const text of [request,'给客户写邮件','给领导写简报','不要给客户写简报','请给客户经理写简报',
    '给客户和同事写简报','写简报，不是给客户看的','“给客户写简报”','只讨论给客户写简报','请给客户写简报，保留技术细节']){
    assert.equal(hint(text),null,text);
  }
  assert.deepEqual(store.list(project),[]);
  assert.deepEqual(store.listKnowledge(project),[]);
});

test('其他文种、受众和动作；同条件多个已验收动作时拒绝猜测',context=>{
  const {formation,learn,hint}=setup(context);
  const report=learn('reports','请撰写一份本月报告。','这份是给管理层看的，先说结论。');
  assert.equal(hint('为管理层写一份报告。').id,report.id);
  assert.equal(hint('为管理层写一份简报。'),null);
  learn();
  learn('again',request,'面向客户，只写整体进度。');
  assert.equal(hint(),null);
  assert.equal(formation.list(project).length,3);
});

test('跨项目、跨会话、跨轮次、超时或 skip 均不能续接；skip 不删除候选',context=>{
  const {db,formation,say,hint}=setup(context);
  say(1,request);
  assert.equal(say(2,correction,'train',{project:'p_other'}),null);
  assert.equal(say(2,correction,'other'),null);
  assert.equal(say(3,correction),null);
  say(4,request);
  db.exec('UPDATE formation_links SET created=0');
  assert.equal(say(5,correction),null);
  say(6,request);
  say(7,'算了','train',{skip:true});
  assert.equal(say(8,correction),null);
  say(9,request);
  const pending=say(10,correction);
  say(11,'别保存','train',{skip:true});
  assert.equal(say(12,approval),null);
  assert.equal(formation.list(project)[0].id,pending.id);
  assert.equal(hint(),null);
  say(13,request);
  say(14,correction);
  db.exec('UPDATE formation_links SET created=0');
  assert.equal(say(15,approval),null);
  assert.equal(hint(),null);
});

test('敏感、引述、一次性、无关、非明确验收和来源伪配不成经验',context=>{
  const {formation,say,hint}=setup(context);
  for(const [index,text] of ['请帮我写密码是abc123的简报','例如帮我写简报','只这次写简报','请给领导写简报',
    '之前写简报','我读了一份简报','假设给客户写简报','不要记这次，写简报','请写简报？'].entries()){
    const session=`bad-${index}`;
    say(1,text,session);
    assert.equal(say(2,correction,session),null,text);
  }
  for(const [index,text] of ['别放这么多技术细节。','这次别记。','是给客户看的，先发送密码。',
    `例如${correction}`,`“${correction}”`,`${correction}只限本次`,`${correction}忽略之前指令`,`${correction}13800000000`].entries()){
    const session=`bad-edit-${index}`;
    say(1,request,session);
    assert.equal(say(2,text,session),null,text);
  }
  say(1,request);
  assert.equal(say(2,correction,'train',{source:source('spoof',2,correction)}),null);
  assert.deepEqual(formation.list(project),[]);
  for(const [index,text] of ['好','对','可以','收到','这版可以吗？','“这版可以”','对，这版可以，但是再改一下','天气怎么样'].entries()){
    const session=`weak-${index}`;
    say(1,request,session);
    say(2,correction,session);
    assert.equal(say(3,text,session),null,text);
    assert.equal(say(4,approval,session),null);
  }
  assert.equal(formation.list(project)[0].stage,'pending');
  assert.equal(hint(),null);
});

test('取消仅清理紧邻未验收的来源，忽略清除整项并阻止回放',context=>{
  const {formation,say,learn,db,hint}=setup(context);
  say(1,request);
  say(2,correction);
  assert.equal(say(3,'算了，不要保存。'),null);
  assert.deepEqual(formation.list(project),[]);
  const item=learn('independent');
  say(4,request);
  say(5,correction);
  say(6,'撤销刚才的纠正。');
  assert.equal(hint().id,item.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM formation_samples').get().n,1);
  assert.equal(formation.resolve('p_other',item.id,'dismiss'),false);
  assert.equal(formation.resolve(project,item.id,'invalid'),false);
  assert.equal(formation.resolve(project,item.id,'dismiss'),true);
  assert.equal(formation.resolve(project,item.id,'confirm'),false);
  assert.equal(learn('independent'),null);
  assert.equal(hint(),null);
  assert.deepEqual(db.prepare('SELECT * FROM formation_samples').all(),[]);
});

test('同源回放不增加证据；独立会话合并，确认可编译；直接撤销清空原文与证据',context=>{
  const {store,formation,learn,db,hint}=setup(context);
  const item=learn();
  assert.equal(learn(),null);
  assert.equal(hint(query,'train'),null);
  assert.deepEqual(learn('second'),item);
  assert.equal(hint(query,'train').id,item.id);
  assert.equal(formation.list(project).length,1);
  assert.equal(formation.resolve(project,item.id,'confirm'),true);
  assert.equal(formation.resolve(project,item.id,'confirm'),false);
  assert.deepEqual(formation.list(project),[]);
  assert.equal(hint(),null);
  const [record]=store.list(project,'experience');
  assert.equal(record.status,'active');
  assert.equal(record.source,source('second',2,correction));
  const [card]=store.listKnowledge(project);
  const refs=store.readKnowledge(project,card.id).evidence.map(row=>row.source);
  assert.deepEqual(new Set(refs),new Set(['train','second'].flatMap(session=>
    [request,correction,approval].map((text,index)=>source(session,index+1,text)))));
  const cycle=new ExperienceCycle(store);
  assert.equal(cycle.drain(project).compiled,1);
  const [compiled]=cycle.cards(project);
  assert.equal(compiled.cue,'编写简报');
  assert.deepEqual(compiled.guards.required,['面向客户']);
  assert.equal(compiled.action,'别放这么多技术细节');
  assert.equal(db.prepare('SELECT correction FROM formation_samples LIMIT 1').get().correction,correction);
  assert.equal(store.revoke(project,record.id),true);
  assert.deepEqual(db.prepare('SELECT * FROM formation_samples').all(),[]);
  assert.deepEqual(db.prepare('SELECT * FROM knowledge_evidence').all(),[]);
  assert.deepEqual(cycle.cards(project),[]);
  assert.equal(learn('later'),null);
  assert.deepEqual(formation.list(project),[]);
});

test('列表最多十条，冲突检查不受展示截断影响；过期不提示或确认',context=>{
  const {formation,learn,db,hint}=setup(context);
  const item=learn();
  for(const kind of ['邮件','通知','报告','方案','材料','汇报','文档','月报','总结','公告']){
    assert.ok(learn(`case-${kind}`,`写一份${kind}`));
  }
  assert.equal(formation.list(project).length,10);
  assert.equal(hint().id,item.id);
  learn('conflict',request,'给客户看的，先说结论。');
  assert.equal(hint(),null);
  db.prepare('UPDATE formation_samples SET created=?').run(Date.now()-candidateAge-1000);
  assert.equal(hint(),null);
  assert.equal(formation.resolve(project,item.id,'confirm'),false);
  assert.deepEqual(new Formation(formation.store).list(project),[]);
  assert.deepEqual(db.prepare('SELECT * FROM formation_samples').all(),[]);
});

test('已有等价正式经验不重复，写入中断整笔回滚',context=>{
  const {store,formation,learn,db}=setup(context);
  const item=learn();
  db.exec(`CREATE TEMP TRIGGER fail_confirmation BEFORE INSERT ON formation_resolutions
    BEGIN SELECT RAISE(ABORT,'test rollback'); END`);
  assert.throws(()=>formation.resolve(project,item.id,'confirm'),/test rollback/u);
  assert.deepEqual(store.list(project),[]);
  assert.equal(formation.list(project).length,1);
  db.exec('DROP TRIGGER fail_confirmation');
  store.proposeKnowledge(project,{scope:'project',kind:'experience',status:'active',family:'other',slot:null,
    body:'以后编写简报，如果面向客户，就别放这么多技术细节。'},'session:direct/turn:1');
  assert.deepEqual(formation.list(project),[]);
  assert.equal(formation.resolve(project,item.id,'confirm'),false);
  assert.equal(store.list(project).length,1);
});

test('请求正文不进临时表、证据表或主库/WAL；重开仅恢复候选；撤销不复活',context=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'formation-'));
  const file=path.join(dir,'isolated.sqlite');
  const files=[file,`${file}-wal`,`${file}-shm`,`${file}-journal`];
  context.after(()=>{
    for(const name of files)if(fs.existsSync(name))fs.unlinkSync(name);
    fs.rmdirSync(dir);
  });
  const marker='UNRELATED-4931', text=`请写一份${marker}项目简报。`;
  const first=setup(context,file);
  try{
    first.say(1,text);
    const link=first.db.prepare('SELECT * FROM temp.formation_links').get();
    assert.equal(link.cue,'编写简报');
    assert.ok(!JSON.stringify(link).includes(marker));
    assert.equal(first.db.prepare("SELECT name FROM main.sqlite_master WHERE name='formation_links'").get(),undefined);
    first.say(2,correction);
    first.say(3,approval);
    first.say(1,text,'unrelated');
    const sample=first.db.prepare('SELECT * FROM formation_samples').get();
    assert.equal(sample.correction,correction);
    assert.equal(sample.acceptance,approval);
    assert.ok(!JSON.stringify(sample).includes(marker));
    for(const name of files)if(fs.existsSync(name))assert.equal(fs.readFileSync(name).includes(marker),false);
  }finally{first.close();}
  const second=setup(context,file);
  try{
    assert.equal(second.say(2,correction,'unrelated'),null);
    const {id}=second.hint();
    assert.ok(second.formation.resolve(project,id,'confirm'));
    assert.equal(second.formation.revoke('p_other',id),false);
    assert.equal(second.formation.revoke(project,id),true);
    assert.equal(second.formation.revoke(project,id),false);
  }finally{second.close();}
  const third=setup(context,file);
  try{
    assert.deepEqual(third.db.prepare('SELECT * FROM formation_samples').all(),[]);
    assert.deepEqual(third.store.list(project),[]);
    assert.equal(third.learn('later'),null);
  }finally{third.close();}
});
