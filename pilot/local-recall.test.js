import assert from 'node:assert/strict';
import test from 'node:test';
import { localRecall, recallCommand } from '../local-recall.js';

const card=(id,cue,fields={})=>({id,cue,authored:true,evidence:[`mem_${id}`],...fields});
const duplicate=card('queue','队列重复入队');
const probe=card('probe','部署后健康检查失败');

test('bounded local phrase matching handles a paraphrase without guessing missing context',()=>{
  const cases=[['同一条消息被投递了两遍，帮忙看看','queue'],['队列把同一条消息发了，之后又投递了两次','queue'],
    ['刚上线，就绪探针没过，帮忙排查','probe'],['导出清单损坏，查一下','export']];
  for(const [query,expected] of cases)assert.equal(localRecall(query,[duplicate,probe,card('export','导出清单损坏')]).match?.id,expected,query);
  for(const query of ['投递服务怎么部署','这条被处理了两次','如何预防消息队列重复入队','队列重复入队已排除',
    '没有队列重复入队','没出现队列重复入队','同一条消息是主动重放才投递了两次','假设消息被投递了两遍',
    '部署前健康检查失败','部署后健康检查失败已恢复正常','给我介绍一下汽车轮胎','探针没过']){
    assert.equal(localRecall(query,[duplicate,probe]).match,null,query);
  }
});

test('ambiguous, blocked, paused, conditional and unverified cards never become automatic hints',()=>{
  const query='同一条消息被投递了两遍';
  const alternate=card('alternate','消息重复投递');
  assert.equal(localRecall(query,[duplicate,alternate]).reason,'ambiguous');
  assert.equal(localRecall(query,[duplicate,alternate],{muted:new Set(['alternate'])}).reason,'ambiguous');
  assert.equal(localRecall(query,[duplicate,{...alternate,blocked:true}]).reason,'conflict');
  assert.equal(localRecall(query,[duplicate,{...alternate,guards:{required:['仅生产环境']}}]).reason,'needs_facts');
  assert.equal(localRecall(query,[duplicate],{muted:new Set(['queue'])}).reason,'muted');
  assert.equal(localRecall(query,[{...duplicate,evidence:[]}]).reason,'no_match');
});

test('inspection and state changes require direct commands, not a quoted phrase or a question',()=>{
  assert.equal(recallCommand('刚才参考了什么？'),'inspect');
  assert.equal(recallCommand('这条经验不适用。'),'mute');
  assert.equal(recallCommand('停用刚才那条经验'),'disable');
  for(const text of ['请解释“停用刚才那条经验”','停用刚才那条经验？','日志里有「这条经验不适用」'])assert.equal(recallCommand(text),null);
});
