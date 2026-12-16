import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../memory.js';
import { ExperienceMaintenance } from '../maintenance.js';
import { ExperienceCycle } from '../experience-cycle.js';
import { organizeExperience, parseEvidenceSource } from '../maintenance-product.js';

const body = '下次遇到队列重复入队，先核对幂等键和去重窗口。';
const source = 'session:s1/turn:3/title:' + encodeURIComponent('消息队列排查 / 复盘') + '/abcdef123456';
const row = {kind:'experience', family:'other', status:'active', scope:'project', body};
function setup(t, pointer=source, correction=row) {
  const store = new MemoryStore(':memory:');
  const journal = new ExperienceMaintenance(store);
  const id = store.write('p1', correction, pointer);
  t.after(() => store.close());
  return {store,journal,id};
}

test('整理按来源幂等，候选独立于既有召回库及规范', async t => {
  const {store,journal,id}=setup(t);
  const cycle = new ExperienceCycle(store);
  cycle.drain('p1');
  const before=cycle.cards('p1');
  const seen=[];
  await Promise.all([1,2].map(() => organizeExperience(store,journal,'p1',{judge:({quote,claim,field,...metadata})=>{
    assert.equal(quote,body);
    assert.deepEqual(Object.keys(metadata), ['signal']);
    seen.push(field);
    return quote.includes(claim) ? 'applies' : 'unknown';
  }})));
  assert.equal(await organizeExperience(store,journal,'p1'),0);
  const [entry,...extra]=journal.listEvents('p1');
  assert.deepEqual(extra,[]);
  assert.deepEqual(new Set(seen),new Set(['trigger','action']));
  assert.equal(entry.assessment.evaluatedModel,true);
  assert.equal(entry.status,'candidate');
  assert.equal(entry.memorySourceId,id);
  assert.equal(entry.source.sessionTitle,'消息队列排查 / 复盘');
  assert.deepEqual(cycle.cards('p1'),before);
  assert.equal(store.listKnowledge('p1',null,{kind:'rule'}).length,0);
  assert.deepEqual(journal.listEvents('p2'),[]);
});

test('忘掉或删除来源时同时移除派生草稿和关联反馈，而不动别的记录', async t => {
  const {store,journal,id}=setup(t);
  const second=store.write('p1',{...row,body:'下次遇到归档恢复异常，先检查归档索引。'},source);
  await organizeExperience(store,journal,'p1');
  journal.recordFeedback('p1',{experienceId:'exp_test',version:1,feedback:'useful',sourceId:id});
  assert.equal(journal.listEvents('p1').length,3);
  assert.equal(store.revoke('p2',id),false);
  assert.equal(store.revoke('p1',id),true);
  assert.equal(store.read('p1',id),null);
  assert.deepEqual(journal.listEvents('p1').map(e=>e.memorySourceId),[second]);
  store.db.prepare('DELETE FROM recall_records WHERE id=?').run(second);
  assert.deepEqual(journal.listEvents('p1'),[]);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM experience_reviewed_sources').get().n,0);
});

for (const change of ['忘掉来源','项目重新忙碌','插件卸载关库']) {
  test(`审核等待中${change}，不提交晚到的草稿`, async t => {
    // For the unload case the production disposer closes SQLite immediately.
    const store = new MemoryStore(':memory:');
    const journal = new ExperienceMaintenance(store);
    const id = store.write('p1',row,source);
    let running=true, closed=false;
    t.after(()=>{if(!closed)store.close();});
    const entered=Promise.withResolvers(), resume=Promise.withResolvers();
    const pending=organizeExperience(store,journal,'p1',{active:()=>running, judge:async()=>{
      entered.resolve(); await resume.promise; return 'applies';
    }});
    await entered.promise;
    if(change==='忘掉来源')store.revoke('p1',id);
    else running=false;
    if(change==='插件卸载关库'){store.close();closed=true;}
    resume.resolve();
    assert.equal(await pending,0);
    if(!closed)assert.deepEqual(journal.listEvents('p1'),[]);
  });
}

test('会话标题缺失、含疑似敏感值或编码损坏时不保留，原始出处仍可核对', async t=>{
  const prefix='session:s1/turn:3';
  const suffix='/abcdef123456';
  const sensitive=prefix+'/title:'+encodeURIComponent('密码：SYNTHETIC-TEST-ONLY')+suffix;
  assert.equal(parseEvidenceSource(sensitive).sessionTitle,null);
  assert.equal(parseEvidenceSource(prefix+'/title:%bad-encoding'+suffix).sessionTitle,null);
  const {store,journal}=setup(t,prefix+suffix);
  await organizeExperience(store,journal,'p1');
  const [entry]=journal.listEvents('p1');
  assert.deepEqual(entry.source,{sessionId:'s1',sessionTitle:null,turnRef:'turn:3/abcdef123456'});
});
