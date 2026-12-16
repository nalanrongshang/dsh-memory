import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {apply} from '../index.js';
import {MEMORY_UI_PATH} from '../ui-service.js';

function harness(t,modelFetch=null) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-memory-ui-'));
  const originalFetch=globalThis.fetch;if(modelFetch)globalThis.fetch=modelFetch;
  const handlers=new Map(),promptContexts=[],tools=new Map(),disposers=[];let route=null;
  const sessions=new Map();
  for(const id of ['teach-a','teach-b','query-ui'])sessions.set(id,{id,header:{cwd:root}});
  const ctx={
    logger:{warn(){},info(){}},
    tools:{register(definition){tools.set(definition.name,definition);}},
    on(name,handler){handlers.set(name,handler);},
    systemPrompt:{context(entry){promptContexts.push(entry);}},
    get(name){if(name==='workingDirectory')return {get:session=>session.header.cwd};return undefined;},
    effect(create){const dispose=create();if(typeof dispose==='function')disposers.push(dispose);},
    inject(_names,setup){setup({sessions:{get:id=>sessions.get(id)},connection:{fetch:{register(entry){route=entry;return ()=>{route=null;};}}},effect(create){const dispose=create();if(typeof dispose==='function')disposers.push(dispose);}});},
  };
  apply(ctx,{database:path.join(root,'memory.sqlite'),semanticRecall:false,experienceCycle:true,
    decisionBaseUrl:'https://example.test/v1',decisionDecisionKey:'',decisionApiKey:'fake-testing-credential',decisionModel:'test-model'});
  t.after(()=>{if(modelFetch)globalThis.fetch=originalFetch;for(const dispose of disposers.reverse())try{dispose();}catch{}fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:50});});
  const pre=async(id,turn,text)=>{const agent={session:sessions.get(id)};await handlers.get('agent/pre-step')({agent,turn,messages:[{role:'user',source:{kind:'user'},content:text}]},async()=>{});};
  const prompt=()=>promptContexts.map(entry=>entry.text({agent:{session:sessions.get('query-ui')}})).join('\n');
  const call=async(endpoint,payload)=>{
    assert.ok(route);assert.equal(route.path,MEMORY_UI_PATH);
    const response=await route.fetch(new Request(`http://localhost${route.path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})}));
    return {status:response.status,body:await response.json()};
  };
  return {root,pre,prompt,call};
}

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
    const applications=payload.candidates.map(item=>({id:item.id,status:item.required.includes('面向内部团队')?'apply':'not_apply',support:['面向内部团队'],missing:[],reason:'当前要求内部使用'}));
    return new Response(JSON.stringify({model:'test-model',choices:[{message:{content:JSON.stringify({applications})}}]}),{status:200,headers:{'content-type':'application/json'}});
  };
  const {pre,prompt,call}=harness(t,modelFetch);
  await pre('teach-a',1,'以后编写交付简报，如果面向内部团队，就保留全部技术细节。');
  await pre('teach-b',1,'以后编写交付简报，如果面向外部客户，就只写整体进度。');
  assert.equal((await call('set-mode',{sessionId:'query-ui',mode:'smart'})).status,200);
  await pre('query-ui',1,'给内部同事做一份项目简报，技术实现细节都要保留，不需要对外。');
  assert.equal(requests.length,1);
  assert.equal(requests[0].temperature,0);
  assert.equal(requests[0].messages.length,2);
  assert.ok(JSON.parse(requests[0].messages[1].content).candidates.length>=1);
  assert.match(prompt(),/决策模型逐条核对后认为适用/);
  const state=(await call('get-state',{sessionId:'query-ui'})).body.value;
  assert.ok(state.references.some(item=>/保留全部技术细节/u.test(item.preview)));
});
