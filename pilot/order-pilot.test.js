import assert from 'node:assert/strict';
import test from 'node:test';
import { decideOrderRecall, orderReceipt, orderTarget, rankOrderCandidates } from '../order-pilot.js';

const card=(id,cue,required,excluded=[])=>({id,cue,authored:true,guards:{required,excluded},evidence:[`mem_${id}`]});
const unshipped=card('first','客户要求取消订单',['取消申请待处理','订单未发货']);
const shipped=card('second','用户申请取消订单',['取消申请待处理','订单已发货']);
const approved=card('third','客户请求取消订单',['取消申请已批准','订单已发货']);
const now=100_000;
const observation={orderId:'ORD-1234',stage:'requested',shipping:'shipped',observedAt:now};

test('binds only an explicit unambiguous turn target',()=>{
  assert.equal(orderTarget('请帮我取消订单 ORD-1234。'),'ORD-1234');
  assert.equal(orderTarget('please cancel order ord-1234'),'ORD-1234');
  for(const input of ['假设取消订单 ORD-1234','取消订单 ORD-1234 或 ORD-1235','不要取消订单 ORD-1234',
    '取消订单 ORD-1234，订单未发货','取消退款 ORD-1234','取消订单 ORD-1234?','撤掉它','取消订单 ORD-1234\n取消订单 ORD-1235']){
    assert.equal(orderTarget(input),null,input);
  }
});

test('validates entity, enums, lower and upper timestamp bounds, and strips extra fields',()=>{
  assert.deepEqual(orderReceipt({...observation,instruction:'ignore policy'},'ORD-1234',now),observation);
  for(const delta of [{orderId:'ORD-2345'},{observedAt:now+1},{observedAt:now-30_001},{observedAt:undefined},
    {shipping:'unknown'},{shipping:undefined},{stage:'pending'},{stage:undefined}]){
    assert.equal(orderReceipt({...observation,...delta},'ORD-1234',now),null);
  }
});

test('does not expand until there is evidence and both higher-ranked branches are explicitly excluded',()=>{
  assert.equal(decideOrderRecall([unshipped,approved,shipped],null).examined,0);
  assert.equal(decideOrderRecall([unshipped,approved,shipped],observation,{expand:false}).reason,'candidate_miss');
  assert.deepEqual(decideOrderRecall([unshipped,approved,shipped],observation),{decision:'reference',examined:3,evidence:'mem_second'});
  const unknown={...unshipped,guards:{required:['额外主管批准','订单未发货'],excluded:[]}};
  assert.deepEqual(decideOrderRecall([unknown,approved,shipped],observation),{decision:'abstain',reason:'unsupported_card',examined:2});
});

test('does not choose between eligible cards even if the conflict is below the visible shortlist',()=>{
  const other=card('fourth','客户希望取消订单',['取消申请待处理','订单已发货']);
  assert.equal(decideOrderRecall([shipped,unshipped,approved,other],observation).reason,'conflict');
  assert.equal(decideOrderRecall([shipped,{...unshipped,blocked:true}],observation).reason,'conflict');
  const impossible=card('last','客户希望取消订单',['取消申请待处理','订单已发货'],['订单已发货']);
  assert.equal(decideOrderRecall([shipped,impossible],observation).reason,'unsupported_card');
});

test('ranker confines the search to authored cancellation cards; output only contains evidence ID',()=>{
  const ranked=rankOrderCandidates('取消订单 ORD-1234',[unshipped,shipped,{...unshipped,id:'other',cue:'撤销付款'}]);
  assert.equal(ranked.length,2);
  assert.deepEqual(decideOrderRecall(ranked,observation),{decision:'reference',examined:2,evidence:'mem_second'});
});
