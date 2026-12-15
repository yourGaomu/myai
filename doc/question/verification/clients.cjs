// Offline regression checks for the mobile and tablet run/history reducers.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const root=path.resolve(__dirname,'../../..');
const ts=require(require.resolve('typescript',{paths:[path.join(root,'tabilepie'),path.join(root,'mobile')]}));
require.extensions['.ts']=(mod,filename)=>mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},fileName:filename}).outputText,filename);
const originalLoad=Module._load;
const react={useCallback:fn=>fn,useRef:current=>({current}),useState:value=>[value,()=>{}],useMemo:fn=>fn()};
function load(client){Module._load=function(name,...args){return name==='react'?react:originalLoad.call(this,name,...args)};const src=path.join(root,client,'src');try{return{...require(path.join(src,'hooks/useAgentRunState.ts')),...require(path.join(src,'hooks/useChatMessages.ts')),...require(path.join(src,'hooks/useRemoteMessageHandler.ts')),...require(path.join(src,'utils/chatRenderItems.ts'))}}finally{Module._load=originalLoad}}
const start='2026-12-15T01:02:03Z',end='2026-12-15T01:02:05Z';
function run(id,status='running',extra={}){return{id,session_id:'s',request_id:id,kind:'chat',status,started_at:start,...(status==='running'?{}:{finished_at:end}),...extra}}
function fixture(lib){const messages=lib.useChatMessages(),runs=lib.useAgentRunState(),calls=[];const remote=lib.useRemoteMessageHandler(new Proxy({...messages,...runs,getSessionRuns:runs.getSessionRuns,acceptAgentRunList:()=>true,requestAgentRuns:id=>calls.push(id),activeRequestIDRef:{current:'r'},requestSessionMapRef:{current:{r:'s'}},sessionIDRef:{current:'s'},relayScopeRef:{current:{pairingID:'p',connectionID:'c'}}},{get:(target,key)=>target[key]??(()=>undefined)}));return{messages,runs,calls,remote,chat:()=>messages.getSessionChat('s'),snapshot:(items,reconciled=[])=>remote({type:'agent_run_list_result',session_id:'s',request_id:'read',payload:{session_id:'s',runs:items,reconciled_run_ids:reconciled}})}}
for(const client of ['mobile','tabilepie']){
 const lib=load(client),h=fixture(lib),bg={session_id:'s',turn_id:'bg',run_id:'bg'};
 h.remote({type:'background_turn_event',session_id:'s',request_id:'bg',payload:{...bg,kind:'started',run:run('bg'),sequence:1}});
 h.remote({type:'background_turn_event',session_id:'s',request_id:'bg',payload:{...bg,kind:'delta',content:'partial',sequence:2}});
 h.snapshot([{run:run('bg','failed',{error_message:'interrupted'}),events:[]}]);
 assert.equal(h.chat().messages.find(m=>m.requestID==='bg')?.status,'error',client+' failed background run must close its chat row');
 const plan=fixture(lib);plan.messages.setSessionPendingRequest('s','r');
 const planner=run('planner','succeeded',{kind:'plan',request_id:'r',reason:'autonomous planning for execution'});
 plan.remote({type:'agent_run_completed',session_id:'s',request_id:'r',payload:{run:planner}});
 plan.snapshot([{run:planner,events:[{type:'answer',id:'pa',message_id:'answer',content:'plan',sequence:1}]}]);
 assert.equal(plan.chat().pendingRequestID,'r',client+' planner handoff must not finish the request');
 const executor=run('executor','running',{kind:'plan',request_id:'r',parent_run_id:'planner'});
 plan.remote({type:'agent_run_started',session_id:'s',request_id:'r',payload:{run:executor}});
 plan.snapshot([{run:planner,events:[]},{run:executor,events:[]}]);
 assert.equal(plan.chat().pendingRequestID,'r',client+' running executor must keep the turn active');
 const finished=run('executor','succeeded',{kind:'plan',request_id:'r',parent_run_id:'planner'});
 plan.snapshot([{run:planner,events:[]},{run:finished,events:[{type:'answer',id:'ea',message_id:'exec-answer',content:'execution result',sequence:1}]}]);
 assert.equal(plan.chat().pendingRequestID,'',client+' executor completion must settle the request');
 const many=fixture(lib);many.runs.applyRunStarted({run:run('older')});many.snapshot(Array.from({length:50},(_,i)=>({run:run('later-'+i,'succeeded'),events:[]})),many.runs.getRunningRunIDs('s'));
 const stale=many.runs.getSessionRuns('s').some(snapshot=>snapshot.run.status==='running');
 const card=lib.buildChatTurns([{id:'answer',historyID:'answer',role:'assistant',status:'done',text:'done',createdAt:end}],[{run:run('r','succeeded',{title:'New chat-2026-12-14'}),events:[{id:'a',type:'answer',message_id:'answer',sequence:1}]}]).find(turn=>turn.type==='agent_turn');
 assert.equal(card?.model,undefined,client+' run title must not be shown as model');
 const multiple=fixture(lib),notify=(kind,sequence,info)=>multiple.remote({type:'background_turn_event',request_id:'bg',session_id:'s',payload:{kind,sequence,turn_id:'bg',request_id:'queued',session_id:'s',run:info,run_id:info?.id,status:info?.status}});
 const phase={request_id:'bg',kind:'plan'};notify('started',1,run('plan','running',phase));notify('started',2,run('exec','running',{...phase,parent_run_id:'plan'}));notify('started',3,run('step','running',{...phase,parent_run_id:'exec',step_id:'step-1'}));
 notify('run_completed',4,run('plan','succeeded',phase));notify('run_completed',5,run('step','succeeded',{...phase,parent_run_id:'exec',step_id:'step-1'}));notify('run_completed',6,run('exec','succeeded',{...phase,parent_run_id:'plan'}));
 const orphan=multiple.runs.getSessionRuns('s').filter(snapshot=>snapshot.run.status==='running').map(snapshot=>snapshot.run.id);
 assert.deepEqual(orphan,[],client+' per-run completion event must close each run');
 assert.equal(stale,false,client+' explicit reconciliation must clear an old missing run');
 console.log(client,'run recovery regressions passed');
}
