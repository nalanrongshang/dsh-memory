import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {apply} from '../index.js';
import {MEMORY_UI_PATH} from '../ui-service.js';

function harness(t,modelFetch=null,configOverrides={},existingTools=[]) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-memory-ui-'));
  const originalFetch=globalThis.fetch;if(modelFetch)globalThis.fetch=modelFetch;
  const handlers=new Map(),promptContexts=[],tools=new Map(),disposers=[];let route=null;
  const sessions=new Map();
  for(const id of ['teach-a','teach-b','query-ui'])sessions.set(id,{id,header:{cwd:root}});
  const ctx={
    logger:{warn(){},info(){}},
    tools:{register(definition){
      if(tools.has(definition.name))throw new Error(`tool "${definition.name}" is already registered`);
      tools.set(definition.name,definition);
    }},
    on(name,handler){handlers.set(name,handler);},
    systemPrompt:{context(entry){promptContexts.push(entry);}},
    get(name){if(name==='workingDirectory')return {get:session=>session.header.cwd};return undefined;},
    effect(create){const dispose=create();if(typeof dispose==='function')disposers.push(dispose);},
    inject(_names,setup){setup({sessions:{get:id=>sessions.get(id)},connection:{fetch:{register(entry){route=entry;return ()=>{route=null;};}}},effect(create){const dispose=create();if(typeof dispose==='function')disposers.push(dispose);}});},
  };
  for(const name of existingTools)tools.set(name,{name});
  apply(ctx,{database:path.join(root,'memory.sqlite'),semanticRecall:false,experienceCycle:true,
    decisionBaseUrl:'https://example.test/v1',decisionApiKey:'fake-testing-credential',decisionModel:'test-model',...configOverrides});
  t.after(()=>{if(modelFetch)globalThis.fetch=originalFetch;for(const dispose of disposers.reverse())try{dispose();}catch{}fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:50});});
  const pre=async(id,turn,text)=>{const agent={session:sessions.get(id)};await handlers.get('agent/pre-step')({agent,turn,messages:[{role:'user',source:{kind:'user'},content:text}]},async()=>{});};
  const prompt=()=>promptContexts.map(entry=>entry.text({agent:{session:sessions.get('query-ui')}})).join('\n');
  const call=async(endpoint,payload)=>{
    assert.ok(route);assert.equal(route.path,MEMORY_UI_PATH);
    const response=await route.fetch(new Request(`http://localhost${route.path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})}));
    return {status:response.status,body:await response.json()};
  };
  return {root,pre,prompt,call,tools};
}

test('same-session teaching is usable next turn; a failed task alone is not evidence of adoption',async context=>{
  const {pre,prompt,call}=harness(context);
  const sessionId='query-ui';
  const read=async()=> (await call('get-state',{sessionId})).body.value;
  await pre(sessionId,1,'以后给客户的简报都别放技术细节。');
  assert.equal((await read()).learning.formed,1);
  assert.equal((await read()).references.length,0);
  await pre(sessionId,2,'给客户写个项目进度简报。');
  assert.match(prompt(),/结构化条件核对为适用/);
  await pre(sessionId,3,'任务又失败了。');
  await pre(sessionId,4,'请编写简报，面向客户。');
  assert.doesNotMatch(prompt(),/经验复盘提醒/);
  await pre(sessionId,5,'照这条经验做了，还是失败了，因为版本更新后接口已变。');
  assert.match((await read()).learning.notice,/复盘/);
  await pre(sessionId,6,'请编写简报，面向客户。');
  assert.match(prompt(),/经验复盘提醒/);
  await pre(sessionId,7,'请编写简报，面向内部团队。');
  assert.doesNotMatch(prompt(),/经验复盘提醒|结构化条件核对为适用/);
  await pre(sessionId,8,'请编写简报，面向客户。');
  assert.match(prompt(),/经验复盘提醒/);
  await pre(sessionId,9,'照这条经验复测了，通过了。');
  await pre(sessionId,10,'请编写简报，面向客户。');
  assert.doesNotMatch(prompt(),/经验复盘提醒/);
  assert.match(prompt(),/结构化条件核对为适用/);
});

test('learning can be disabled independently of explicit memory',async context=>{
  const {pre,call}=harness(context,null,{learning:false});
  const sessionId='teach-b';
  await pre(sessionId,1,'帮我写份交付简报。');
  await pre(sessionId,2,'是给客户看的，别放这么多技术细节。');
  assert.deepEqual((await call('get-state',{sessionId})).body.value.learning.candidates,[]);
  await pre(sessionId,3,'记住：本项目使用中文。');
  assert.equal((await call('get-state',{sessionId})).body.value.learning.formed,1);
});

test('corrections, acceptance and project confirmation are different operations',async context=>{
  const {pre,call,prompt}=harness(context);
  const sessionId='teach-a';
  const read=async()=> (await call('get-state',{sessionId})).body.value;
  await pre(sessionId,1,'帮我写份交付简报。');
  await pre(sessionId,2,'是给客户看的，别放这么多技术细节。');
  assert.equal((await read()).learning.candidates[0]?.stage,'pending');
  await pre(sessionId,3,'对，这版可以。');
  const [candidate]=(await read()).learning.candidates;
  assert.equal(candidate.stage,'accepted');
  await pre('query-ui',1,'请编写交付简报，面向客户。');
  assert.match(prompt(),/历史候选/);
  assert.doesNotMatch(prompt(),/结构化条件核对为适用/);
  const response=await call('resolve-candidate',{sessionId,candidateId:candidate.id,operation:'confirm'});
  assert.equal(response.body.ok,true);
  assert.equal((await read()).learning.candidates.length,0);
  await pre('query-ui',2,`请${candidate.cue}，${candidate.condition}。`);
  assert.match(prompt(),/结构化条件核对为适用/);
});

test('host tool collisions do not abort plugin or UI route registration',async t=>{
  const {call,tools}=harness(t,null,{},['experience_read']);
  const response=await call('get-state',{sessionId:'query-ui'});
  assert.equal(response.status,200);
  assert.equal(response.body.ok,true);
  assert.ok(response.body.value.project.id.startsWith('p_'));
  assert.ok(tools.has('dsh_memory_experience_read'));
  assert.ok(tools.has('experience_read'));
});

test('native UI toggles project mode and exposes the exact experience surfaced to the model',async t=>{
  const {pre,prompt,call}=harness(t);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  await pre('teach-b',1,'以后编写交付简报，如果面向外部客户，就只写整体进度。');
  await pre('query-ui',1,'请编写交付简报，面向内部团队。');
  assert.match(prompt(),/项目经验线索/);
  assert.match(prompt(),/"fact":"面向内部团队"/);
  let response=await call('get-state',{sessionId:'query-ui'});
  assert.equal(response.status,200);
  assert.equal(response.body.ok,true);
  assert.equal(response.body.value.mode,'normal');
  assert.equal(response.body.value.smart.available,true);
  assert.equal(response.body.value.references.length,1);
  const reference=response.body.value.references[0];
  assert.equal(reference.kind,'experience');assert.equal(reference.canFeedback,true);assert.match(reference.id,/^exp_[a-f0-9]{32}$/u);
  assert.match(reference.preview,/保留全部技术细节/);
  response=await call('set-mode',{sessionId:'query-ui',mode:'smart'});
  assert.equal(response.status,200);assert.equal(response.body.value.mode,'smart');
  response=await call('get-state',{sessionId:'query-ui'});
  assert.equal(response.body.value.mode,'smart');
  response=await call('read-reference',{sessionId:'query-ui',referenceId:reference.id});
  assert.equal(response.status,200);assert.match(response.body.value.originalText,/只写整体进度|保留全部技术细节/);
  assert.ok(response.body.value.source);assert.ok(response.body.value.source.sessionTitle===null||typeof response.body.value.source.sessionTitle==='string');
  response=await call('feedback',{sessionId:'query-ui',referenceId:reference.id,feedback:'useful'});
  assert.equal(response.status,200);assert.equal(response.body.value.feedback,'useful');
  assert.equal(response.body.value.state.references.find(item=>item.id===reference.id).feedback,'useful');
  response=await call('set-mode',{sessionId:'query-ui',mode:'normal'});
  assert.equal(response.status,200);assert.equal(response.body.value.mode,'normal');
});

test('a caller cannot use the UI API to access a session outside its own project or forge projectId',async t=>{
  const {pre,call}=harness(t);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  await pre('query-ui',1,'请编写交付简报，面向内部团队。');
  const state=(await call('get-state',{sessionId:'query-ui',projectId:'p_attacker'})).body.value;
  assert.match(state.project.id,/^p_[a-f0-9]{32}$/u);
  assert.notEqual(state.project.id,'p_attacker');
  const forged=await call('read-reference',{sessionId:'query-ui',projectId:'p_attacker',referenceId:'exp_00000000000000000000000000000000'});
  assert.equal(forged.status,404);
  const missing=await call('get-state',{sessionId:'session-does-not-exist'});
  assert.equal(missing.status,200);assert.equal(missing.body.value.smart.available,false);
});

test('smart mode sends a bounded branch request to the configured model and surfaces only the validated unique result',async t=>{
  const requests=[];
  const modelFetch=async(url,options)=>{
    assert.equal(url,'https://example.test/v1/chat/completions');
    const wire=JSON.parse(options.body);requests.push(wire);
    const payload=JSON.parse(wire.messages[1].content);
    const familyId=payload.families.find(item=>item.cue==='编写交付简报').id;
    const branches=payload.candidates.filter(item=>item.familyId===familyId).map(item=>({
      id:item.id,
      status:item.required.includes('面向内部团队')?'applicable':'inapplicable',
      checks:[...item.required,...item.excluded].map(condition=>({
        condition,
        status:item.excluded.includes(condition)?'not_matched':item.required.includes('面向内部团队')?'matched':'not_matched',
        evidence:item.required.includes('面向内部团队')?['给内部同事','技术实现细节都要保留']:['不需要对外'],
      })),
      support:item.required.includes('面向内部团队')?['给内部同事','技术实现细节都要保留']:['不需要对外'],
      missing:[],reason:'当前文字支持内部使用',
    }));
    const result={activity:{status:'active',evidence:['给内部同事做一份项目简报']},taskFamilyId:familyId,slots:[],branches,reason:'任务当前发生'};
    return new Response(JSON.stringify({model:'test-model',choices:[{message:{content:JSON.stringify(result)}}]}),{status:200,headers:{'content-type':'application/json'}});
  };
  const {pre,prompt,call}=harness(t,modelFetch);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  await pre('teach-b',1,'以后编写交付简报，如果面向外部客户，就只写整体进度。');
  assert.equal((await call('set-mode',{sessionId:'query-ui',mode:'smart'})).status,200);
  await pre('query-ui',1,'给内部同事做一份项目简报，技术实现细节都要保留，不需要对外。');
  assert.equal(requests.length,1);
  assert.equal(requests[0].temperature,0);
  assert.equal(requests[0].messages.length,2);
  const payload=JSON.parse(requests[0].messages[1].content);
  assert.ok(payload.candidates.length>=2);
  assert.deepEqual(Object.keys(payload).sort(),['candidates','current','families','observed_facts'].sort());
  assert.match(prompt(),/决策模型逐条核对后认为适用/);
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  assert.ok(state.references.some(item=>/保留全部技术细节/u.test(item.preview)));
});

test('changing an experience feedback from irrelevant or deprecated restores recall instead of only changing the badge',async t=>{
  const {pre,prompt,call}=harness(t);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  await pre('query-ui',1,'请编写交付简报，面向内部团队。');
  let state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  const id=state.references[0].id;
  let response=await call('feedback',{sessionId:'query-ui',referenceId:id,feedback:'irrelevant'});
  assert.equal(response.status,200);assert.equal(response.body.value.feedback,'irrelevant');
  response=await call('feedback',{sessionId:'query-ui',referenceId:id,feedback:'useful'});
  assert.equal(response.status,200);assert.match(response.body.value.notice,/已解除/);
  await pre('query-ui',2,'请编写交付简报，面向内部团队。');
  assert.match(prompt(),/项目经验线索/);
  state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  response=await call('feedback',{sessionId:'query-ui',referenceId:state.references[0].id,feedback:'deprecated'});
  assert.equal(response.status,200);
  response=await call('feedback',{sessionId:'query-ui',referenceId:state.references[0].id,feedback:'useful'});
  assert.equal(response.status,200);assert.match(response.body.value.notice,/已解除/);
  await pre('query-ui',3,'请编写交付简报，面向内部团队。');
  assert.match(prompt(),/项目经验线索/);
});

test('a remote model authentication failure changes the visible health instead of still claiming verified smart recall',async t=>{
  const {pre,prompt,call}=harness(t,async()=>new Response(null,{status:401}));
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  let response=await call('set-mode',{sessionId:'query-ui',mode:'smart'});
  assert.equal(response.status,200);assert.equal(response.body.value.smart.status,'remote_unverified');
  await pre('query-ui',1,'给内部同事做一份项目简报，技术实现细节都要保留，不需要对外。');
  assert.doesNotMatch(prompt(),/决策模型逐条核对后认为适用/);
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  assert.equal(state.mode,'smart');assert.equal(state.smart.status,'remote_failed');assert.match(state.smart.reason,/鉴权/u);
});

test('smart mode refuses to enable when neither a decision provider nor local semantic files are available',async t=>{
  const {pre,call}=harness(t,null,{decisionBaseUrl:'',decisionApiKey:'',decisionModel:'',semanticRoot:path.join(os.tmpdir(),`dsh-memory-missing-${process.pid}-${Date.now()}`)});
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  const response=await call('set-mode',{sessionId:'query-ui',mode:'smart'});
  assert.equal(response.status,409);
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  assert.equal(state.mode,'normal');assert.equal(state.smart.available,false);
});

test('opening a knowledge-card reference returns its original taught record rather than the compiled card text',async t=>{
  const {pre,call}=harness(t);
  await pre('teach-a',1,'周报以后用三个栏目：进展、风险、计划。');
  await pre('query-ui',1,'请按以前的格式写一份本周周报。');
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  const reference=state.references.find(item=>item.kind==='knowledge');
  assert.ok(reference,'expected a knowledge-card reference');
  const response=await call('read-reference',{sessionId:'query-ui',referenceId:reference.id});
  assert.equal(response.status,200);
  assert.match(response.body.value.originalText,/周报以后用三个栏目：进展、风险、计划/u);
  assert.doesNotMatch(response.body.value.originalText,/^生成周报/u);
});

test('normal mode asks one condition question and the next short reply resumes the original task',async t=>{
  const {pre,prompt,call}=harness(t);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  await pre('teach-b',1,'以后编写交付简报，如果面向外部客户，就只写整体进度。');
  await pre('query-ui',1,'请编写交付简报');
  assert.match(prompt(),/项目经验需要确认/);
  assert.match(prompt(),/面向内部团队/);
  assert.match(prompt(),/面向外部客户/);
  assert.doesNotMatch(prompt(),/项目经验线索/);

  await pre('query-ui',2,'面向外部客户');
  assert.match(prompt(),/项目经验线索/);
  assert.match(prompt(),/"fact":"面向外部客户"/);
  assert.doesNotMatch(prompt(),/"fact":"面向内部团队"/);
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  assert.ok(state.references.some(item=>/只写整体进度/u.test(item.preview)));
});

test('smart mode invokes the structured situation model from the start with only the current turn',async t=>{
  const requests=[];
  const modelFetch=async(_url,options)=>{
    const wire=JSON.parse(options.body);requests.push(wire);
    const payload=JSON.parse(wire.messages[1].content);
    const familyId=payload.families[0].id;
    const branches=payload.candidates.filter(item=>item.familyId===familyId).map(item=>({
      id:item.id,status:'applicable',checks:item.required.map(condition=>({condition,status:'matched',evidence:['面向内部团队']})),support:['面向内部团队'],missing:[],reason:'条件明确',
    }));
    const result={activity:{status:'active',evidence:['请编写交付简报']},taskFamilyId:familyId,slots:[],branches,reason:'当前请求'};
    return new Response(JSON.stringify({model:'test-model',choices:[{message:{content:JSON.stringify(result)}}]}),{status:200,headers:{'content-type':'application/json'}});
  };
  const {pre,prompt,call}=harness(t,modelFetch);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  assert.equal((await call('set-mode',{sessionId:'query-ui',mode:'smart'})).status,200);
  await pre('query-ui',1,'请编写交付简报，面向内部团队。');
  assert.equal(requests.length,1);
  const payload=JSON.parse(requests[0].messages[1].content);
  assert.equal(payload.current,'请编写交付简报，面向内部团队。');
  assert.equal('history' in payload,false);
  assert.match(prompt(),/决策模型逐条核对后认为适用/);
});

test('a failed configured decision model leaves only an unverified local hint, not a silent local apply',async t=>{
  const {pre,prompt,call}=harness(t,async()=>new Response(null,{status:401}));
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  assert.equal((await call('set-mode',{sessionId:'query-ui',mode:'smart'})).status,200);
  await pre('query-ui',1,'请编写交付简报，面向内部团队。');
  assert.match(prompt(),/决策模型未完成核验/);
  assert.doesNotMatch(prompt(),/决策模型逐条核对后认为适用/);
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  assert.equal(state.smart.status,'remote_failed');
});

test('irrelevant UI feedback removes the experience from the next core recall instead of only changing a badge',async t=>{
  const {pre,prompt,call}=harness(t);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  await pre('query-ui',1,'请编写交付简报，面向内部团队。');
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  assert.equal(state.references.length,1);
  const id=state.references[0].id;
  const response=await call('feedback',{sessionId:'query-ui',referenceId:id,feedback:'irrelevant'});
  assert.equal(response.status,200);
  await pre('query-ui',2,'请编写交付简报，面向内部团队。');
  assert.doesNotMatch(prompt(),/项目经验线索/);
  assert.equal((await call('get-state',{sessionId:'query-ui'})).body.value.references.length,0);
});
