import assert from 'node:assert/strict';
import test from 'node:test';
import {createJevJudge,jevEndpoint,jevModel} from '../jev.js';
import {matchAuthored} from '../experience-cycle.js';
import {selectSemantic, SemanticRecall, semanticShortlist} from '../semantic.js';

const query='两个进程同时收到同一个任务';
const cues=['重复投递任务','恢复封存资料'];
const cards=cues.map((cue,index)=>({id:`card${index}`,cue,authored:true,action:`private action ${index}`,evidence:[`local-id-${index}`]}));
const response=answers=>({ok:true,json:async()=>({answers})});
const choice=key=>({choice:key});
const fakeKey='fake-testing-credential';

test('JEV batches cue-only payload, validates positional IDs and never redirects',async()=>{
  let calls=0;
  const judge=createJevJudge({apiKey:fakeKey,fetchImpl:async (url,options)=>{
    calls++;
    assert.equal(url,jevEndpoint);
    assert.equal(options.redirect,'error');
    const wire=JSON.parse(options.body);
    assert.equal(wire.model,jevModel);
    assert.deepEqual(Object.keys(wire.questions),['case_0','case_1']);
    assert.deepEqual(JSON.parse(wire.state),cues.map((trigger,index)=>({case:`case_${index}`,current:query,trigger})));
    return response({case_1:choice('does_not_apply'),case_0:choice('applies')});
  }});
  assert.deepEqual(await judge({query,cues}),['applies','does_not_apply']);
  assert.equal(calls,1);
});

test('JEV drops incomplete, extra, invalid, private or unavailable data',async()=>{
  const input={query,cues};
  for(const fetchImpl of [async()=>response({case_0:choice('applies'),other:choice('does_not_apply')}),
    async()=>response({case_0:choice('applies'),case_1:choice('override')}),async()=>({ok:false}),async()=>{throw new Error('offline');}]){
    assert.equal(await createJevJudge({apiKey:fakeKey,fetchImpl})(input),null);
  }
  let calls=0;
  const judge=createJevJudge({apiKey:fakeKey,fetchImpl:async()=>{calls++;}});
  assert.equal(await judge({...input,query:'密钥是test-only-secret-value'}),null);
  assert.equal(await judge({...input,cues:['密钥是fake-secret']}),null);
  assert.equal(await judge({...input,query:'字'.repeat(501)}),null);
  assert.equal(await judge({...input,signal:AbortSignal.abort()}),null);
  assert.equal(calls,0);
});

test('scope cannot introduce an apply result and can invalidate a topical match',async()=>{
  const adapted=createJevJudge({apiKey:fakeKey,checkScope:true,fetchImpl:async (_url,options)=>{
    assert.deepEqual(Object.keys(JSON.parse(options.body).questions),['case_0','scope_case_0','case_1','scope_case_1']);
    return response({case_0:choice('applies'),scope_case_0:choice('mismatched'),case_1:choice('does_not_apply'),scope_case_1:choice('aligned')});
  }});
  assert.deepEqual(await adapted({query,cues}),['does_not_apply','does_not_apply']);
});

test('Rank-first leaves wording similarity to a determinate, unique batch decision',async()=>{
  const engine=new SemanticRecall({embed:async texts=>texts.map((_text,index)=>Float32Array.from({length:384},(_value,col)=>col===0?(index?0.66:0.70):0))});
  for(const answers of [['applies','unknown'],['applies','applies'],['does_not_apply','does_not_apply'],null]){
    assert.equal(await engine.suggest(query,cards,{batchJudge:async()=>answers}),null);
  }
  const result=await engine.suggest(query,cards,{batchJudge:async input=>{
    assert.deepEqual(input.cues,cues);
    return ['applies','does_not_apply'];
  }});
  assert.deepEqual(result,{decision:'verify',cue:cues[0],evidence:['local-id-0']});
  assert.equal(selectSemantic(cards,['applies']),null);
  assert.deepEqual(semanticShortlist([{score:.9,item:cards[0]},{score:.4,item:{...cards[1],blocked:true}}],undefined,{rankFirst:true}),[]);
});

test('Literal route cannot send the action for a negated trigger',()=>{
  assert.deepEqual(matchAuthored('没有涉及重复投递任务，我只是想确认昨天的日志',cards),[]);
  assert.equal(matchAuthored('现在发现重复投递任务了',cards).length,1);
});
