import assert from 'node:assert/strict';
import test from 'node:test';
import {decisionConfig,hasDecisionModel,createDecisionProvider,validateDecision} from '../decision-provider.js';

const config={decisionBaseUrl:'https://example.test/v1',decisionApiKey:'fake-testing-credential',decisionModel:'test-model'};
const candidates=[
  {id:'a',cue:'起草停电通知',guards:{required:['面向入驻商户']},action:'附上冷柜提示'},
  {id:'b',cue:'起草停电通知',guards:{required:['面向夜班保安']},action:'列出巡逻点位'},
];
const okResponse=apps=>({ok:true,text:async()=>JSON.stringify({model:'test-model',choices:[{message:{content:JSON.stringify({applications:apps})}}]})});

test('provider config requires an HTTPS or loopback endpoint and never accepts a missing key',()=>{
  assert.equal(hasDecisionModel(decisionConfig(config,{})),true);
  assert.equal(hasDecisionModel(decisionConfig({...config,decisionBaseUrl:'http://example.test/v1'},{})),false);
  assert.equal(hasDecisionModel(decisionConfig({decisionBaseUrl:'http://127.0.0.1:1234/v1'},{})),false);
  assert.equal(hasDecisionModel(decisionConfig({...config,decisionBaseUrl:'http://127.0.0.1:1234/v1'},{})),true);
  assert.equal(hasDecisionModel(decisionConfig({...config,decisionApiKey:''},{})),false);
});

test('provider sends bounded branch data, validates exact ids, and caches identical requests',async()=>{
  let calls=0;
  const provider=createDecisionProvider(config,{env:{},fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,'https://example.test/v1/chat/completions');assert.equal(options.redirect,'error');
    const wire=JSON.parse(options.body);assert.equal(wire.temperature,0);assert.equal(wire.messages.length,2);
    const data=JSON.parse(wire.messages[1].content);assert.equal(data.candidates[0].required[0],'面向入驻商户');
    assert.equal(options.headers.authorization,'Bearer fake-testing-credential');
    return okResponse([{id:'case_2',status:'not_apply',reason:'条件不符'},{id:'case_1',status:'apply',support:['面向入驻商户'],reason:'明确受众'}]);
  }});
  const first=await provider.judge({query:'帮我起草通知，面向入驻商户',candidates});
  assert.equal(first.decisions.find(item=>item.id==='case_1').status,'apply');
  assert.equal(first.decisions.find(item=>item.id==='case_1').candidate.id,'a');
  await provider.judge({query:'帮我起草通知，面向入驻商户',candidates});
  assert.equal(calls,1);
  assert.equal(provider.health.state,'ready');
  assert.equal(provider.health.reason,null);
});

test('malformed, incomplete, unexpected or sensitive model replies fail closed',async()=>{
  for(const response of [
    okResponse([{id:'case_1',status:'apply'}]),
    okResponse([{id:'case_1',status:'apply'},{id:'case_1',status:'unknown'}]),
    okResponse([{id:'case_1',status:'override'},{id:'case_2',status:'unknown'}]),
    okResponse([{id:'case_1',status:'apply'},{id:'case_2',status:'unknown'},{id:'case_3',status:'unknown'}]),
    {ok:false},
  ])assert.equal(await createDecisionProvider(config,{env:{},fetchImpl:async()=>response}).judge({query:'起草通知',candidates}),null);
  let calls=0;
  const provider=createDecisionProvider(config,{env:{},fetchImpl:async()=>{calls++;}});
  assert.equal(await provider.judge({query:'令牌是 test-secret-value',candidates}),null);
  assert.equal(await provider.judge({query:'起草通知',candidates:[]}),null);
  assert.equal(await provider.judge({query:'起草通知',candidates,signal:AbortSignal.abort()}),null);
  assert.equal(calls,0);
  assert.equal(validateDecision({applications:[{id:'case_1',status:'apply'},{id:'case_2',status:'unknown'}]},candidates).length,2);
});

test('provider health reports unverified, auth failure, timeout and malformed replies without hiding them',async()=>{
  let mode='auth';
  const provider=createDecisionProvider(config,{env:{},fetchImpl:async()=>{
    if(mode==='auth')return {ok:false,status:401};
    if(mode==='timeout'){const error=new Error('timed out');error.name='TimeoutError';throw error;}
    if(mode==='bad')return {ok:true,text:async()=>JSON.stringify({choices:[{message:{content:'not json'}}]})};
    return okResponse([{id:'case_1',status:'not_apply'},{id:'case_2',status:'apply'}]);
  }});
  assert.equal(provider.health.state,'unverified');
  assert.equal(await provider.judge({query:'请起草通知',candidates}),null);
  assert.equal(provider.health.state,'failed');assert.match(provider.health.reason,/鉴权/u);
  mode='timeout';assert.equal(await provider.judge({query:'请起草通知',candidates}),null);assert.match(provider.health.reason,/超时/u);
  mode='bad';assert.equal(await provider.judge({query:'请起草通知',candidates}),null);assert.match(provider.health.reason,/格式/u);
  mode='ok';assert.ok(await provider.judge({query:'请起草通知',candidates}));assert.equal(provider.health.state,'ready');
});
