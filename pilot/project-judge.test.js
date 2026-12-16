import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryStore } from '../memory.js';
import { selectLocalDecision } from '../semantic.js';

test('project decision mode only changes on explicit storage writes',()=>{
  const db=new MemoryStore(':memory:');
  try{
    assert.equal(db.localJudgeSetting('alpha'),null);
    db.setLocalJudge('alpha',true);
    assert.equal(db.localJudgeSetting('alpha'),true);
    assert.equal(db.localJudgeSetting('beta'),null);
    db.setLocalJudge('alpha',false);
    assert.equal(db.localJudgeSetting('alpha'),false);
  }finally{db.close();}
});

test('model only nominates a unique supported candidate with no unresolved competitors',()=>{
  const entries=['one','two'].map(id=>({item:{id}}));
  const scores=(entry,entail,neutral,contradict)=>({...entry,scores:{entail,neutral,contradict}});
  const supported=scores(entries[0],3,0,0);
  assert.equal(selectLocalDecision(entries,[supported,scores(entries[1],0,0,3)]),entries[0]);
  for(const assessed of [[supported,scores(entries[1],0,3,0)],[supported,scores(entries[1],3,0,0)],
    [supported,scores(entries[0],0,0,3)],[supported,scores(entries[1],0,0,0.1)],[supported],null]){
    assert.equal(selectLocalDecision(entries,assessed),null);
  }
});
