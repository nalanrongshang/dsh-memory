'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const {pathToFileURL}=require('node:url');
const {setTimeout: delay}=require('node:timers/promises');
const asar=path.join(process.env.LOCALAPPDATA,'Programs','DeepSeek Harness','resources','app.asar','dsh','node_modules');
const host=createRequire(path.join(asar,'__dsh_memory_acceptance.cjs'));
const load=n=>host(`@deepseek-ai/${n}`);
(async()=>{
  const {Context,Service}=load('cordis'), {LlmAdapter,createUserMessage}=load('dsh-llm');
 const plugin=await import(process.env.DSH_MEMORY_INSTALLED==='1'?pathToFileURL(path.join(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'),'profiles','desktop','node_modules','dsh-memory','index.js')).href:'../index.js');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-recall-test-'));
 const work=path.join(root,'project'), other=path.join(root,'other');
 fs.mkdirSync(work); fs.mkdirSync(other);
 fs.writeFileSync(path.join(work,'运营周报-旧版.md'),'# 上周进展\n旧数字不能复制');
 const database=path.join(root,'db.sqlite');
 let expect, observations=0, recalledExperienceId, recalledSourceId;
 const experienced=process.env.DSH_MEMORY_EXPERIENCE_TEST==='1';
 const release=process.env.DSH_MEMORY_RELEASE_TEST==='1';
 const branches=process.env.DSH_MEMORY_BRANCHES_TEST==='1';
 const legacyMatcher=process.env.DSH_MEMORY_LEGACY_MATCHER==='1';
 const localJudgeTest=process.env.DSH_MEMORY_PROJECT_JUDGE_TEST==='1';
 const semanticTest=process.env.DSH_MEMORY_SEMANTIC_TEST==='1';
 const jevTest=semanticTest&&process.env.DSH_MEMORY_JEV_TEST==='1';
 const guardTest=semanticTest&&process.env.DSH_MEMORY_GUARD_TEST==='1';
 if(jevTest)process.env.DSH_JEV_WORKSPACE=work;
 const observedState={phase:'choose_wait',object:'dynamic_form',visible:true,interactable:false};
 const latestTool=messages=>{
  const last=messages.findLast(message=>message.source?.kind!=='runtime-context');
  return last?.role==='tool'?last:null;
 };
 class Adapter extends LlmAdapter{
  async resolveModel(provider,model){return {provider,id:model,name:model,context:{contextWindow:32000},defaultMaxTokens:512};}
  async *stream(request){
   observations++;
   const incoming=request.messages.filter(m=>m.source?.kind==='runtime-context').at(-1);
   const current=JSON.stringify(incoming??{});
   const all=JSON.stringify(request.messages);
   const tools=(request.tools??[]).map(t=>t.name);
   if(expect.stageChange){
    const second=Boolean(latestTool(request.messages));
    assert.ok(current.includes(second?'此前经验线索已失效':'面向内部团队'));
    assert.ok(current.includes(second?'面向外部客户':'面向内部团队'));
    assert.ok(!current.includes(second?'面向内部团队':'面向外部客户'));
    if(second){
     expect.checked=true;
     yield {type:'text-delta',index:0,text:'阶段变化已核对'};
    }else{
     const id=/mem_[a-f0-9]{32}/u.exec(current)?.[0];assert.ok(id);
     yield {type:'block-end',index:0,block:{type:'tool-call',id:'read-stage',name:'memory_read',arguments:JSON.stringify({id})}};
    }
    yield {type:'finish',reason:{kind:'stop'}};return;
   }
   for(const token of expect.includes??[])assert.ok(current.includes(token),`missing ${token}`);
   for(const token of expect.excludes??[])assert.ok(!current.includes(token),`unexpected ${token}: ${current}`);
   if(expect.captureSource){
    recalledSourceId=/mem_[a-f0-9]{32}/u.exec(current)?.[0];
    assert.ok(recalledSourceId,'missing source ID');
   }
   if(expect.captureExperienceId){
    recalledExperienceId=/exp_[a-f0-9]{32}/u.exec(current)?.[0];
    assert.ok(recalledExperienceId,'missing experience ID in actual operation result');
   }
   if(expect.read){
    const result=latestTool(request.messages);
    if(!result){
     const id=/mem_[a-f0-9]{32}/u.exec(current)?.[0];
     assert.ok(id&&tools.includes('memory_read'));
     yield {type:'block-end',index:0,block:{type:'tool-call',id:'read',name:'memory_read',arguments:JSON.stringify({id})}};
    }else{
     const data=JSON.parse(result.content.find(block=>block.type==='text').text);
     assert.ok(data.reference.includes(expect.read));
     assert.ok(data.source.startsWith('session:'));
     assert.ok(!data.source.includes('/title:'));
     if(expect.branch){
      assert.equal(data.session_title,expect.branch.title);
      assert.ok(data.reference.includes(expect.branch.condition));
      assert.ok(!data.reference.includes(expect.branch.otherAction),'memory_read mixed two branches');
      assert.equal(data.id,recalledSourceId);
      expect.readVerified=true;
     }else{
      assert.ok(!Object.hasOwn(data,'session_title')||data.session_title==='测试：经验来源与回填');
     }
     yield {type:'text-delta',index:0,text:'已查到带教原文'};
    }
   }else if(expect.reviewTool){
    const result=latestTool(request.messages);
    if(!result){
     assert.ok(tools.includes(expect.reviewTool));
     assert.ok(current.includes(`调用 ${expect.reviewTool}`));
     yield {type:'block-end',index:0,block:{type:'tool-call',id:'review',name:expect.reviewTool,arguments:'{}'}};
    }else{
     const data=JSON.parse(result.content.find(b=>b.type==='text').text);
     expect.verify(data);
     yield {type:'text-delta',index:0,text:'已核对经验记录'};
    }
   }else if(expect.status||expect.profile){
    const result=latestTool(request.messages);
    if(!result){
     assert.ok(tools.includes('memory_status')&&current.includes('调用 memory_status'));
     yield {type:'block-end',index:0,block:{type:'tool-call',id:'status',name:'memory_status',arguments:'{}'}};
    }else{
     const data=JSON.parse(result.content.find(block=>block.type==='text').text);
     if(expect.status){assert.equal(data.curation.organized,expect.status);assert.equal(data.curation.pending,0);}
     if(expect.profile)assert.equal(data.recall_profile,expect.profile);
     if(expect.semanticStatus)assert.equal(data.semantic_recall,expect.semanticStatus);
     yield {type:'text-delta',index:0,text:'已读取项目状态'};
    }
   }else if(expect.experience){
    const result=latestTool(request.messages);
    if(!result){
     assert.ok(!current.includes('项目带教经验：仅供参考'));
     const call=expect.experience==='tool'?'experience_match':'experience_fixture';
     assert.ok(tools.includes(call),`missing tool ${call}`);
     yield {type:'block-end',index:0,block:{type:'tool-call',id:'experience',name:call,arguments:JSON.stringify(call==='experience_match'?observedState:{negative:expect.experience==='negative'})}};
    }else{
     if(expect.experience==='tool'){
      const data=JSON.parse(result.content.find(block=>block.type==='text').text);
      assert.equal(data.decision,'reference');
      assert.ok(data.evidence[0].startsWith('mem_'));
     }else if(expect.experience==='positive'){
      assert.ok(current.includes('项目带教经验：仅供参考')&&current.includes('等待目标控件可交互'), current);
     }else{
      assert.ok(!current.includes('项目带教经验：仅供参考'),current);
     }
     yield {type:'text-delta',index:0,text:'已核对现场'};
    }
   }else if(expect.inventory!==undefined){
    const lastUser=request.messages.findLastIndex(m=>m.role==='user'&&m.source?.kind==='user');
    const result=request.messages.slice(lastUser+1).find(m=>m.role==='tool');
    if(!result){
     assert.ok(tools.includes('knowledge_list'));
     assert.ok(request.messages.some(m=>m.source?.kind==='runtime-context'&&JSON.stringify(m).includes('调用 knowledge_list')), 'missing inventory guidance');
     yield {type:'block-end',index:0,block:{type:'tool-call',id:'inventory',name:'knowledge_list',arguments:'{}'}};
    }else{
     const data=JSON.parse(result.content.find(b=>b.type==='text').text);
     assert.deepEqual(data.items.map(r=>[r.kind,r.status]).sort(),expect.inventory);
     assert.equal(data.truncated,false);
     assert.ok(data.items.every(r=>r.id.startsWith('kn_')&&r.source.startsWith('session:')));
     yield {type:'text-delta',index:0,text:'已盘点'};
    }
   }else if(expect.checkpoint){
    if(!request.messages.some(m=>m.role==='tool')){
     assert.ok(tools.includes('memory_checkpoint'));
     yield {type:'block-end',index:0,block:{type:'tool-call',id:'checkpoint',name:'memory_checkpoint',arguments:JSON.stringify({summary:'完成 A17 页面的字段核对；待核对空列表行为。'})}};
    }else{
     assert.ok(all.includes('"saved":true')||all.includes('\\"saved\\":true'));
     yield {type:'text-delta',index:0,text:'已保存'};
    }
   }else{yield {type:'text-delta',index:0,text:'验收占位回复'};}
   yield {type:'finish',reason:{kind:'stop'}};
  }
 }
  async function phase(steps,db=database){
   const ctx=new Context(), fibers=[], errors=[];let memoryUiRoute=null,uiChecked=false;
   class MemoryTestConnection extends Service{constructor(c){super(c,'connection');this.fetch={register(entry){memoryUiRoute=entry;return ()=>{memoryUiRoute=null;};}};}}
  try{
   let dsh03=true;try{load('dsh-session-store');}catch{dsh03=false;}
   const base=dsh03?['dsh-llm','dsh-session-data-persisted','dsh-session-store','dsh-session-projection','dsh-agent','dsh-system-prompt','dsh-tools','dsh-fs-local','dsh-working-directory','dsh-exec-host','dsh-tool-registry-native','dsh-tool-exec-host','dsh-agent-loop']:['dsh-llm','dsh-session','dsh-session-projection','dsh-agent','dsh-system-prompt','dsh-tools','dsh-fs-local','dsh-working-directory','dsh-tool-executor-native','dsh-agent-loop'];
   for(const n of base){const m=load(n);fibers.push(await ctx.plugin(m.default??m));}
   fibers.push(await ctx.plugin(MemoryTestConnection));
   fibers.push(await ctx.plugin({name:'experience-read-owner',inject:['tools'],apply(c){c.tools.register({name:'experience_read',description:'existing plugin tool',parameters:{type:'object',properties:{},additionalProperties:false},output:{schema:{type:'string'},render:()=>[{type:'text',text:'{}'}]},async execute(){return '{}';}});}}));
   if(release){const titles=load('dsh-session-title');fibers.push(await ctx.plugin(titles.default??titles,{fallbackMaxWords:12,fallbackMaxBytes:90,maxTitleBytes:200}));}
   fibers.push(await ctx.plugin({name:'memory-test-provider',inject:['llm'],apply(c){c.llm.registerAdapter(['memory-test'],new Adapter());}}));
   if(experienced)fibers.push(await ctx.plugin({name:'experience-fixture',inject:['tools'],apply(context){
    context.tools.register({name:'experience_fixture',description:'测试用页面观察',
     parameters:{type:'object',properties:{negative:{type:'boolean'}},required:['negative'],additionalProperties:false},
     output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
     async execute(args){return `fixture:${JSON.stringify({...observedState,...(args.negative?{interactable:true}:{})})}`;},
    });
   }}));
   fibers.push(await ctx.plugin(plugin,{workspaces:[work,other],database:db,recallPipeline:legacyMatcher?'legacy':'cognitive',...(branches?{observeMemoryFacts(event,scope){
    if(scope.session!=='stage')return null;
    const second=Boolean(latestTool(event.agent.session.deriveMessages()));
    return {project:scope.project,session:scope.session,turn:event.turn,object:'brief-1',source:'fixture',observedAt:Date.now(),phase:second?'publish':'draft',facts:[second?'面向外部客户':'面向内部团队']};
   }}:{}),...(semanticTest?{semanticRecall:true,semanticJudgeMode:jevTest?'jev':'local'}:release?{}:experienced?{
    experienceCycle:true,experienceMode:'decision-only',observeExperience(event){
     const text=latestTool(event.agent.session.deriveMessages())?.content.find(block=>block.type==='text')?.text;
     return text?.startsWith('fixture:')?JSON.parse(text.slice(8)):null;
    },
   }:{experienceCycle:false})}));
   await delay(0);assert.equal(memoryUiRoute?.path,'/api/dsh-memory');
   ctx.on('agent/error',({error})=>errors.push(error.message));
   for(const [id,cwd,turns,title] of steps){
    const h=await ctx.agents.create({sessionId:id,meta:{cwd},agentOptions:{provider:'memory-test',model:'scripted',maxTokens:512}});
    if(!uiChecked){
     const uiResponse=await memoryUiRoute.fetch(new Request('http://localhost/api/dsh-memory',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint:'get-state',payload:{sessionId:id}})}));
     const uiBody=await uiResponse.json();
     assert.equal(uiResponse.status,200);assert.equal(uiBody.ok,true);assert.notEqual(uiBody.value.project.id,'unavailable');
     uiChecked=true;
    }
    if(branches&&title)ctx.get('sessionTitle').rename(h.agent.session,title);
    if(release&&id==='teach')ctx.get('sessionTitle').rename(h.agent.session,'测试：经验来源与回填');
    if(release&&id==='teach-sensitive-title')ctx.get('sessionTitle').rename(h.agent.session,'密码：SYNTHETIC-TEST-ONLY');
    try {for(const [user,check] of turns){
      expect=check;
      const before=observations;
      h.agent.followup(createUserMessage({content:[{type:'text',text:typeof user==='function'?user():user}],source:{kind:'user'}}));
      await h.agent.whenIdle(); assert.deepEqual(errors,[]);
      if(check.learning){
       const stateResponse=await memoryUiRoute.fetch(new Request('http://localhost/api/dsh-memory',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint:'get-state',payload:{sessionId:id}})}));
       const progress=(await stateResponse.json()).value.learning;
       assert.equal(progress.status,'ready');
       assert.equal(progress.formed,1);
       if(check.learning==='accepted')assert.equal(progress.candidates[0]?.stage,'accepted');
      }
      if(branches)assert.ok(observations>before,`${id}: scripted model did not receive the turn`);
      if(check.branch)assert.ok(check.readVerified,`${id}: memory_read result was not verified`);
      if(check.stageChange)assert.ok(check.checked);
      if(check.waitForExperience){
        const {MemoryStore,projectFromCwd,physical}=await import('../memory.js');
        const {ExperienceCycle}=await import('../experience-cycle.js');
        const minimum=Number(check.waitForExperience);
       await delay(100);
       const readStore=new MemoryStore(db);
       try{
        const readCycle=new ExperienceCycle(readStore), project=projectFromCwd(physical(cwd));
        for(let attempt=0;attempt<30&&readCycle.cards(project).length<minimum;attempt++)await delay(50);
        assert.equal(readCycle.cards(project).length,minimum,'idle consolidation did not publish the references');
        if(check.waitForDrafts){
         const {ExperienceMaintenance}=await import('../maintenance.js');
         const journal=new ExperienceMaintenance(readStore);
         const deadline=Date.now()+(localJudgeTest?15000:3000);
         while(Date.now()<deadline&&journal.listEvents(project).length<minimum)await delay(50);
         const entries=journal.listEvents(project);
         assert.equal(entries.length,minimum,'candidate staging did not complete');
         assert.ok(entries.every(e=>e.type==='candidate_draft'&&e.status==='candidate'));
         if(check.verifyDrafts)check.verifyDrafts(entries);
         else assert.ok(entries.every(e=>e.source.sessionTitle==='测试：经验来源与回填'));
        }
       }finally{readStore.close();}
      }
    }}finally{await h.dispose();}
   }
  }finally{for(const f of fibers.reverse())await f.dispose();}
 }
 try{
  if(release&&!legacyMatcher&&!branches&&!localJudgeTest){
   await phase([['learning-check',work,[
    ['帮我写份交付简报。',{}],
    ['是给客户看的，别放这么多技术细节。',{learning:'pending'}],
    ['对，这版可以。',{learning:'accepted'}],
    ['以后给客户的简报都别放技术细节。',{learning:'teaching'}],
    ['给客户写个项目进度简报。',{includes:['结构化条件核对为适用']}],
    ['照这条经验做了，还是失败了，因为版本更新后接口已变。',{learning:'reflection',includes:['经验复盘']}],
    ['请编写简报，面向客户。',{includes:['经验复盘提醒']}],
   ]]],path.join(root,'learning.sqlite'));
  }
  if(branches){
   const internal={title:'交付简报：内部版带教',condition:'面向内部团队',action:'保留全部技术细节'};
   const external={title:'交付简报：客户版带教',condition:'面向外部客户',action:'只写整体进度'};
   const task='请编写交付简报', marker=legacyMatcher?'项目经验线索：只是历史参考':'项目经验线索：当前文字与结构化条件核对为适用';
   const actions=[internal.action,external.action];
   const teach=(branch,count)=>[`下次遇到编写交付简报，${branch.action}；仅当：${branch.condition}`,{waitForExperience:count}];
   const recall=(branch,opposite,review=false)=>({
    includes:[review?'待复核':marker],excludes:[...actions,'需要确认',...(review?[]:['待复核'])],
    captureSource:true,read:branch.action,branch:{...branch,otherAction:opposite.action},
   });
   const inspect=(branch,opposite)=>['刚才参考了什么？',{
    get includes(){return ['session_title',branch.title,'source_id',recalledSourceId];},
    excludes:[opposite.title,...actions],
   }];
   const isolated={excludes:['项目经验线索','需要确认','待复核',internal.title,external.title,...actions]};
   await phase([
    ['teach-internal',work,[teach(internal,1)],internal.title],
    ['teach-external',work,[teach(external,2)],external.title],
   ]);
   await phase([['stage',work,[[task,{stageChange:true}]]]]);
   await phase([['brief-external',work,[
    [task,{includes:['需要确认'],excludes:[marker,...actions]}],
    [external.condition,recall(external,internal)],
    inspect(external,internal),
    ['刚才的经验无用',{includes:['unhelpful']}],
   ]]]);
   await phase([['brief-review',work,[
    [`${task}，${external.condition}`,recall(external,internal,true)],
    inspect(external,internal),
   ]],['brief-internal',work,[
    [`${task}，${internal.condition}`,recall(internal,external)],
    inspect(internal,external),
   ]],['brief-isolated',other,[
    [task,isolated],[`${task}，${external.condition}`,isolated],[`${task}，${internal.condition}`,isolated],
   ]]]);
   const revised={title:'客户版改版',condition:external.condition,action:'只列交付节点'};
   await phase([['revise-brief',work,[
    [`${task}，${external.condition}`,recall(external,internal,true)],
    ['把这条经验改为只列交付节点。',{includes:['已通过局部回放并保存','version']}],
   ],revised.title]]);
   await phase([['after-revise',work,[
    [`${task}，${external.condition}`,recall(revised,internal)],
    inspect(revised,internal),[`${task}，${internal.condition}`,recall(internal,revised)],
   ]]]);
   const task2='生成验收摘要';
   await phase([['base',work,[[`下次遇到${task2}，逐项列出差异记录。`,{waitForExperience:3}]]]]);
   await phase([['useful',work,[
    [`${task2}，面向研发团队`,{includes:[marker],read:'逐项列出差异记录'}],
    ['这条经验有用',{includes:['useful','recorded']}],
   ]],['correction',work,[
    [`${task2}，面向采购团队`,{includes:[marker]}],
    ['不对，只写最终结论。',{includes:['修改提案','面向采购团队','确认修改经验']}],
    ['确认修改经验',{includes:['已通过局部回放并保存']}],
   ],'采购团队更正']]);
   await phase([['verify-split',work,[
    [`${task2}，面向研发团队`,{includes:[marker],read:'逐项列出差异记录'}],
    [`${task2}，面向采购团队`,{includes:[marker],captureSource:true,read:'只写最终结论',branch:{title:'采购团队更正',condition:'面向采购团队',otherAction:'逐项列出差异记录'}}],
    [task2,{includes:['需要确认'],excludes:['只写最终结论','逐项列出差异记录']}],
   ]]]);
   console.log(JSON.stringify({pass:true,desktopRuntime:true,branches:true,protectedRevision:true,confirmedSplit:true,packageLinked:process.env.DSH_MEMORY_INSTALLED==='1',freshAgentAndStore:true,networkModel:false,modelRequests:observations}));
   return;
  }
  if(localJudgeTest){
   const teaching='下次遇到历史归档恢复，先读取目录清单并核对存档日期。';
   const action='先读取目录清单';
   const hint='本地决策模型候选';
   const localInspect=legacyMatcher?'本地决策模型认为':'本地语义模型只提名任务族';
   const localReference=legacyMatcher?'项目经验线索：只是历史参考':'项目经验线索：当前文字与结构化条件核对为适用';
   const query='我要把以前归档的资料恢复出来';
   await phase([['teach-judge',work,[[teaching,{waitForExperience:1,waitForDrafts:true,verifyDrafts:entries=>assert.equal(entries[0].assessment.evaluatedModel,false)}]]],['teach-isolated',other,[[teaching,{waitForExperience:1}]]]]);
   await phase([['enable-judge',work,[
    [query,{excludes:[hint,action]}],
    ['开启本项目智能召回？',{excludes:['已为本项目开启']}],
    ['开启本项目智能召回',{includes:['已为本项目开启本地智能召回']}],
    ['查看本项目记忆状态',{profile:'project_local_model',semanticStatus:'ready'}],
    ['下次遇到电子发票交付，先核对文件格式。',{waitForExperience:2,waitForDrafts:true,verifyDrafts:entries=>assert.ok(entries.some(e=>e.draft.trigger==='电子发票交付'&&e.assessment.evaluatedModel&&e.assessment.fields.length===2&&e.assessment.fields.every(f=>f.available)))}],
   ]]]);
   await phase([['judge-after-restart',work,[
    [query,{includes:[hint,'历史归档恢复'],excludes:[action],read:action}],
    ['刚才参考了什么？',{includes:[localInspect,'source_id']}],
    ['正在处理历史归档恢复',{includes:[localReference],excludes:[hint,action]}],
    ['假设想把之前封存的文件找回来',{excludes:[hint,action]}],
    ['想把之前封存的文件找回来',{excludes:[hint,action]}],
    ['没有涉及历史归档恢复，我只是想压缩文件',{excludes:[hint,action]}],
    ['关闭本项目智能召回',{includes:['已关闭本项目智能召回']}],
    [query,{excludes:[hint,action]}],
   ]],['judge-other-project',other,[
    [query,{excludes:[hint,action]}],
    ['查看本项目记忆状态',{profile:'local_daily',semanticStatus:'disabled'}],
   ]]]);
   await phase([['judge-disabled-after-restart',work,[[query,{excludes:[hint,action]}]]]]);
   console.log(JSON.stringify({pass:true,desktopRuntime:true,projectLocalJudge:true,realLocalModels:true,networkModel:false,modelRequests:observations}));
   return;
  }
  if(guardTest){
   const hint='项目经验线索：只是语义候选';
   const action='先比对部署审批编号和运行环境变量';
   await phase([['teach',work,[
    [`下次遇到生产构建无法启动，${action}；仅当：部署已经通过审批、正式环境缺少运行时变量`,{waitForExperience:1}],
   ]]]);
   await phase([['eligible',work,[
    ['生产构建无法启动，确认已经通过部署审批，且正式环境缺少运行时变量。',{includes:[hint],excludes:[action],read:action}],
   ]],['contradiction',work,[
    ['生产构建无法启动，部署审批还在等待中，正式环境缺少运行时变量。',{excludes:[hint,action]}],
   ]],['unknown',work,[
    ['生产构建无法启动，正式环境缺少运行时变量，审批状态待核对。',{excludes:[hint,action]}],
   ]]]);
   console.log(JSON.stringify({pass:true,desktopRuntime:true,guards:true,packageLinked:process.env.DSH_MEMORY_INSTALLED==='1',jevJudge:jevTest,modelRequests:observations}));
   return;
  }
  if(semanticTest){
   const hint='项目经验线索：只是语义候选';
   await phase([['teach',work,[
    ['下次遇到历史归档恢复，先读取目录清单并核对存档日期。',{waitForExperience:1}],
   ]]]);
   await phase([['fresh',work,[
    ['想把之前封存的文件找回来',{includes:[hint,'历史归档恢复'],excludes:['先读取目录清单'],read:'先读取目录清单'}],
    ['没有涉及历史归档恢复，我只是想压缩文件',{excludes:[hint,'先读取目录清单']}],
   ]],['isolated',other,[['想把之前封存的文件找回来',{excludes:[hint,'历史归档恢复']}]]]]);
   console.log(JSON.stringify({pass:true,desktopRuntime:true,semantic:true,packageLinked:process.env.DSH_MEMORY_INSTALLED==='1',networkModel:false,jevJudge:jevTest,modelRequests:observations}));
   return;
  }
  if(release){
   const coached='下次遇到队列重复入队，先核对幂等键和去重窗口。';
   const paraphrase=legacyMatcher?'同一条消息被投递了两遍，帮我分析':'遇到队列重复入队了，帮我分析';
   const marker=legacyMatcher?'项目经验线索：只是历史参考':'项目经验线索';
   const inspectReason=legacyMatcher?'当前对象与现象匹配同一类教导':'当前文字与结构化条件相符';
   const action='幂等键和去重窗口';
   await phase([['teach',work,[
    ['本项目周报默认按 `运营周报-旧版.md` 的格式',{}],
    ['修一下页面回填脚本',{}],
    ['不要用固定延时，先等目标控件可交互。',{waitForExperience:1}],
    [coached,{waitForExperience:2,waitForDrafts:true}],
   ]]]);
   await phase([['fresh',work,[
    ['给这个页面补个浏览器回填脚本',{includes:['按观察事实调用 experience_match'],excludes:['不用固定延时代替就绪条件'],experience:'tool'}],
    ['遇到队列重复入队了，帮我分析',{includes:[marker,'不是新指令'],excludes:[action],read:action}],
    [paraphrase,{includes:[marker],excludes:[action],read:action}],
    ['刚才参考了什么？',{includes:[inspectReason,'source_id','测试：经验来源与回填'],excludes:[action],captureExperienceId:true,captureSource:true}],
    [()=>`查看经验：${recalledExperienceId}`,{reviewTool:'dsh_memory_experience_read',verify:data=>{assert.equal(data.sources[0].session_title,'测试：经验来源与回填');assert.ok(data.sources[0].body.includes(action));}}],
    ['刚才的经验有用',{includes:['useful','recorded']}],
    ['刚才的经验无用',{includes:['unhelpful','recorded']}],
    ['查看刚才经验反馈',{reviewTool:'knowledge_maintenance',verify:data=>assert.deepEqual(data.map(x=>x.feedback),['unhelpful','useful'])}],
    ['这条经验不适用',{includes:['只在本会话跳过'] }],
    [paraphrase,{excludes:[marker,action]}],
    ['刚才参考了什么？',{includes:['已停用或本会话跳过']}],
    ['写个周报',{includes:['运营周报-旧版.md'],excludes:['旧数字不能复制','幂等键']}],
    ['查看本项目记忆状态',{status:2}],
    ['遇到队列重复入队了，帮我分析。这次不要记。',{excludes:[marker,action]}],
   ]],['pause',work,[
    ['假设同一条消息被投递了两遍',{excludes:[marker,action]}],
    ['同一条消息是我们主动重放才投递了两遍',{excludes:[marker,action]}],
    [paraphrase,{includes:[marker],excludes:[action]}],
    ['刚才的经验已弃用？',{excludes:['DSH 经验反馈结果']}],
    [()=>`经验反馈：已弃用 ${recalledExperienceId}`,{includes:['deprecated', 'paused'],captureExperienceId:true}],
   ]],['isolated',other,[[paraphrase,{excludes:[marker,action]}],
    [()=>`经验反馈：已弃用 ${recalledExperienceId}`,{includes:['本项目没有可明确指向的经验']}],
    ['查看本项目经验维护',{reviewTool:'knowledge_maintenance',verify:data=>assert.deepEqual(data,[])}]]]]);
   await phase([['reopen',work,[
    [paraphrase,{excludes:[marker,action]}],
    [()=>`恢复经验：${recalledExperienceId}`,{includes:['已恢复该经验']}],
    [paraphrase,{includes:[marker],excludes:[action],read:action}],
    ['刚才的经验不相关',{includes:['irrelevant','session_only_skip']}],
    [paraphrase,{excludes:[marker,action]}],
   ]],['still-available',work,[
     [paraphrase,{includes:[marker],excludes:[action,'测试：经验来源与回填','candidate_draft']}],
     [()=>`忘掉：${recalledSourceId}`,{includes:['已停用指定记忆']}],
     [()=>`查看经验：${recalledExperienceId}`,{reviewTool:'dsh_memory_experience_read',verify:data=>assert.deepEqual(data,{error:'not_found'})}],
     ['查看本项目经验维护',{reviewTool:'knowledge_maintenance',verify:data=>assert.ok(data.length===1&&data[0].type==='candidate_draft'&&data[0].memorySourceId!==recalledSourceId)}],
     [paraphrase,{excludes:[marker,action,'测试：经验来源与回填']}],
    ]],['teach-sensitive-title',other,[[coached,{waitForExperience:1,waitForDrafts:true,verifyDrafts:entries=>assert.equal(entries[0].source.sessionTitle,null)}]]]]);
   await phase([['after-forget',work,[[paraphrase,{excludes:[marker,action]}]]]]);
   console.log(JSON.stringify({pass:true,desktopRuntime:true,packageLinked:process.env.DSH_MEMORY_INSTALLED==='1',defaultEnabled:true,freshAgentAndStore:true,networkModel:false,modelRequests:observations}));
   return;
  }
  if(experienced){
   await phase([['teach',work,[
    ['修一下页面回填脚本',{}],
    ['不要用固定延时，先等目标控件可交互。',{waitForExperience:true}],
   ]]]);
   await phase([['fresh',work,[
    ['这个也录成脚本',{experience:'positive'}],
    ['换了一页再试',{experience:'negative'}],
    ['按刚才看到的状态查一下',{experience:'tool'}],
   ]],['isolated',other,[['这个也录成脚本',{experience:'isolated'}]]]]);
   console.log(JSON.stringify({pass:true,desktopRuntime:true,experienceCycle:true,freshAgentAndStore:true,networkModel:false,modelRequests:observations}));
   return;
  }
  await phase([['teach',work,[
   ['写个周报',{includes:['运营周报-旧版.md'],excludes:['旧数字不能复制']}],
   ['本项目周报默认按 `运营周报-旧版.md` 的格式',{includes:['已保存所声明范围的记忆']}],
   ['周报以后用三个栏目：进展、风险、计划。',{includes:['已保存所声明范围的记忆']}],
   ['修一下页面回填脚本',{}],
   ['不要用固定延时，先等列表加载完成，再核对条数。',{includes:['未验证的项目纠正线索']}],
   ['保存任务进度：A17',{checkpoint:true}]
  ]]]);
  await phase([['fresh',work,[
   ['查看本项目知识',{inventory:[['experience','candidate'],['rule','active'],['template','active']]}],
   ['列出本项目经验',{inventory:[['experience','candidate']]}],
   ['写个周报',{includes:['运营周报-旧版.md','三个栏目'],excludes:['旧数字不能复制','固定延时']}],
   ['给页面补个浏览器回填脚本',{includes:['固定延时'],excludes:['运营周报-旧版.md','三个栏目','A17']}],
   ['继续上次：A17',{includes:['字段核对','空列表行为']}],
   ['轮胎有哪些品牌',{excludes:['运营周报-旧版.md','固定延时','字段核对']}],
  ]],['isolated',other,[
   ['查看本项目知识',{inventory:[]}],
   ['写个周报',{excludes:['运营周报-旧版.md','三个栏目']}],
   ['给页面补个浏览器回填脚本',{excludes:['固定延时']}]
  ]]]);
  await phase([['degraded',work,[['写个周报',{}]]]],root);
  console.log(JSON.stringify({pass:true,desktopRuntime:true,packageLinked:process.env.DSH_MEMORY_INSTALLED==='1',freshAgentAndStore:true,networkModel:false,modelRequests:observations,coverage:['workspace isolation','report discovery and confirmed template','implicit browser correction','task checkpoint','typed knowledge inventory','irrelevant task','storage failure']}));
 }finally{
  if(path.dirname(root)===os.tmpdir()&&path.basename(root).startsWith('dsh-recall-test-'))fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e.stack);process.exitCode=1;});



