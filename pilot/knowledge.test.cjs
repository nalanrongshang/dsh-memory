'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

test('结构化知识卡区分生效做法与候选纠正，并按场景门控',async()=>{
  const {MemoryStore,intent}=await import('../memory.js');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-knowledge-'));
  const store=new MemoryStore(path.join(root,'recall.sqlite'));
  try{
    const project='p_demo';
    const weeklyText='周报以后用三个栏目：进展、风险、计划。';
    const browserText='不要用固定延时，先等列表加载完成，再核对条数。';
    const weekly={...intent(weeklyText),body:weeklyText};
    const browser={...intent(browserText,'browser'),body:browserText};
    const weeklyId=store.write(project,weekly,'session:weekly');
    store.write(project,browser,'session:browser');

    const weeklyGate=store.knowledgeGate(project,'写个周报');
    const browserGate=store.knowledgeGate(project,'修一下页面回填脚本');
    const otherGate=store.knowledgeGate(project,'推荐汽车轮胎品牌');
    const isolatedGate=store.knowledgeGate('p_other','写个周报');

    assert.equal(weeklyGate.decision,'reference_available');
    assert.equal(store.listKnowledge(project,'weekly').length,1);
    const weeklyCard=store.listKnowledge(project,'weekly')[0];
    assert.equal(weeklyCard.kind,'rule');
    assert.equal(store.readKnowledge(project,weeklyCard.id).evidence.length,1);
    assert.equal(weeklyGate.active.length,1);
    assert.equal(browserGate.decision,'candidate_only');
    assert.equal(browserGate.candidates.length,1);
    assert.equal(otherGate.decision,'no_matching_knowledge');
    assert.equal(isolatedGate.decision,'no_matching_knowledge');
    assert.equal(store.knowledgeGate(project,'写个周报','session:weekly').decision,'no_matching_knowledge');
    assert.equal(store.readKnowledge(project,weeklyCard.id).status,'active');
    assert.ok(store.revoke(project,weeklyId));
    assert.equal(store.knowledgeGate(project,'写个周报').decision,'no_matching_knowledge');
  } finally {
    store.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
});

test('候选知识包含来源但不接受敏感内容',async()=>{
  const {MemoryStore}=await import('../memory.js');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-knowledge-sensitive-'));
  const store=new MemoryStore(path.join(root,'recall.sqlite'));
  try{
    assert.throws(()=>store.write('p_demo',{body:'password: secret-value'},'session:x'),/sensitive_or_empty/);
  } finally {
    store.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
});

async function fixture(t){
  const {MemoryStore,intent}=await import('../memory.js');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-knowledge-state-'));
  const store=new MemoryStore(path.join(root,'recall.sqlite'));
  t.after(()=>{store.close(); fs.rmSync(root,{recursive:true,force:true});});
  return {store,save:(body,source,previous)=>store.proposeKnowledge('p_demo',{...intent(body,previous),body},source)};
}

test('同槽新候选不覆盖生效卡，跨项目不能读取或撤销',async t=>{
  const {store,save}=await fixture(t);
  const a=save('周报以后用三个栏目：进展、风险、计划。','session:a');
  assert.equal(store.readKnowledge('p_demo',a.cardId).kind,'rule');
  const b=store.proposeKnowledge('p_demo',{kind:'rule',family:'weekly',slot:'weekly-sections',status:'candidate',body:'周报栏目改成单栏。'},'session:b');
  const g=store.knowledgeGate('p_demo','写周报');
  assert.deepEqual(g.active.map(x=>x.id),[a.cardId]);
  assert.deepEqual(g.candidates.map(x=>x.id),[b.cardId]);
  assert.equal(store.readKnowledge('p_else',a.cardId),null);
  assert.equal(store.revoke('p_else',a.memoryId),false);
  const c=save('周报以后只用两个栏目：风险、计划。','session:c');
  assert.equal(store.readKnowledge('p_demo',a.cardId),null);
  assert.deepEqual(store.knowledgeGate('p_demo','写周报').active.map(x=>x.id),[c.cardId]);
});

test('泛项目词项不将不相关任务当成命中，撤销后不重挂证据',async t=>{
  const {store,save}=await fixture(t);
  const a=save('记住：本项目的交付目录是 reports，验收清单在 docs。','session:a');
  assert.equal(store.knowledgeGate('p_demo','交付目录在哪里').active[0].id,a.cardId);
  assert.equal(store.knowledgeGate('p_demo','推荐汽车轮胎品牌').decision,'no_matching_knowledge');
  assert.ok(store.revoke('p_demo',a.memoryId));
  assert.equal(store.readKnowledge('p_demo',a.cardId),null);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM knowledge_evidence WHERE card_id=?').get(a.cardId).n,0);
  assert.equal(save('记住：本项目的交付目录是 reports，验收清单在 docs。','session:b').cardId,null);
});

test('旧库回填保留来源与候选年龄，重开幂等',async t=>{
  const {MemoryStore}=await import('../memory.js');
  const {DatabaseSync}=require('node:sqlite');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-knowledge-legacy-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'recall.sqlite'), db=new DatabaseSync(file);
  try{
    db.exec('CREATE TABLE recall_records (id TEXT PRIMARY KEY, project TEXT, kind TEXT,family TEXT, slot TEXT,status TEXT,body TEXT,file TEXT,source TEXT,created INTEGER) STRICT');
    const insert=db.prepare('INSERT INTO recall_records VALUES (?,?,?,?,?,?,?,?,?,?)');
    insert.run('mem_1','p_demo','rule','weekly',null,'active','周报以后记录风险。',null,'session:old',1234);
    insert.run('mem_2','p_demo','experience','browser',null,'candidate','不要用固定延时。',null,'session:expired',0);
  }finally{db.close();}
  for(let i=0;i<2;i++){
    const store=new MemoryStore(file);
    try{
      assert.equal(store.knowledgeGate('p_demo','页面回填脚本').decision,'no_matching_knowledge');
      assert.equal(store.knowledgeGate('p_demo','写周报').decision,'reference_available');
      const card=store.readKnowledge('p_demo','kn_1');
      assert.deepEqual(card.evidence.map(e=>[e.kind,e.source,e.created]),[['legacy_memory','session:old',1234]]);
    }finally{store.close();}
  }
});

test('旧版知识卡表缺少 kind 时自动补列并从记忆记录恢复类型',async t=>{
  const {MemoryStore}=await import('../memory.js');
  const {DatabaseSync}=require('node:sqlite');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-knowledge-old-card-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'recall.sqlite'), db=new DatabaseSync(file);
  try{
    db.exec(`CREATE TABLE recall_records (id TEXT PRIMARY KEY, project TEXT, kind TEXT,family TEXT, slot TEXT,status TEXT,body TEXT,file TEXT,source TEXT,created INTEGER) STRICT;
      CREATE TABLE knowledge_cards (id TEXT PRIMARY KEY, project TEXT, family TEXT, slot TEXT, status TEXT, title TEXT, trigger TEXT, rule TEXT, check_text TEXT, exception_text TEXT, source_file TEXT, source TEXT, memory_id TEXT, created INTEGER, updated INTEGER) STRICT;
      CREATE TABLE knowledge_evidence (card_id TEXT, kind TEXT, source TEXT, created INTEGER, PRIMARY KEY(card_id,kind,source)) STRICT;
      CREATE TABLE memory_migrations (name TEXT PRIMARY KEY) STRICT;`);
    db.prepare('INSERT INTO recall_records VALUES (?,?,?,?,?,?,?,?,?,?)').run('mem_old','p_demo','experience','browser',null,'candidate','不要用固定延时。',null,'session:old',Date.now());
    db.prepare('INSERT INTO knowledge_cards VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('kn_old','p_demo','browser','browser:experience','candidate','旧经验','浏览器任务','不要用固定延时。','先核对页面。','证据不足就停。',null,'session:old','mem_old',Date.now(),Date.now());
  }finally{db.close();}
  const store=new MemoryStore(file);
  try{ assert.equal(store.readKnowledge('p_demo','kn_old').kind,'experience'); }
  finally{store.close();}
});
