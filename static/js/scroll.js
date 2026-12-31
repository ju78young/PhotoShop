"use strict";
/* LiveCG Studio v1.7.0 — scroll.js (스크롤 띠자막)
   스크롤 송출 시퀀스(대기 lead → 재생 playing → 자동 아웃 out), drawScrollScene,
   스크롤 템플릿·제작 탭 미리보기를 담는다. */
function scrollTemplate(id){return SCROLL_TEMPLATES.find(t=>t.id===id)||SCROLL_TEMPLATES[0];}
function scrollFieldsFromTemplate(t){
  t=t||SCROLL_TEMPLATES[0];
  return Object.assign({},SCROLL_DEFAULTS,{scLabel:t.label,scAccent:t.accent,ovTickerText:t.text,scSpeed:String(t.speed),
    scDir:t.dir,scBg:t.bg,scColor:t.color,scSize:String(t.size),scRepeat:String(t.repeat||2)});
}
function scrollSceneFromTemplate(t){
  t=t||SCROLL_TEMPLATES[0];
  return {id:newSceneId(),type:"scroll",tpl:t.id,fields:scrollFieldsFromTemplate(t)};
}
function prodScrollPreview(){
  const g=id=>{const e=$(id);return e?e.value:"";};
  const c=id=>{const e=$(id);return !!(e&&e.checked);};
  return {label:g("nsLabel"),accent:g("nsAccent"),text:g("nsText"),speed:+g("nsSpeed")||5,dir:g("nsDir")||"left",
    bg:g("nsBg")||"#0a1a33",color:g("nsColor")||"#ffffff",size:+g("nsSize")||56,repeat:+g("scRepeat")||2,font:g("scFont")||"Pretendard",
    bold:c("scBold"),italic:c("scItalic"),shadow:c("scShadow"),line:g("scLine")||"#101820",stroke:+g("scStroke")||0,
    spacing:+g("scSpacing")||0,align:g("scAlign")||"left"};
}
/* =====================================================================
   v1.8.5: ↔ 스크롤 탭 — 편집 중에는 정지 미리보기, [확인]을 누를 때만 재생
   · 예전엔 스크롤 탭 rAF 루프가 drawScrollPreview()를 매 프레임 그려 문구가　계속 흘러
     편집 중에 정신이 없었다. 이제 편집 중에는 문구 첫머리를 정지 상태로 보여 주고,
     [✔ 확인]을 눌러 저장할 때만 반복 횟수만큼 재생한 뒤 다시 정지한다.
   · 실제 송출(state.scrollSeq · PGM/PVW · 로고송출 [스크롤 ON])과는 완전히 별개다.
   ===================================================================== */
function scrollPreviewIsPlaying(){
  return !!(state.scrollPreviewPlay&&state.scrollPreviewPlay.startedAt);
}
function scrollPreviewRepeats(f){
  return Math.max(1,Math.min(5,Math.round(+(((f&&f.repeat)!=null?f.repeat:2))||2)));
}
function scrollPreviewTiming(f){
  const {B}=scrollMetricsFor(f);
  const reps=scrollPreviewRepeats(f);
  const passMs=Math.max(150,(+B.span||1)/Math.max(20,B.speedPx||190)*1000);
  return {B,reps,passMs,totalMs:passMs*reps};
}
/* 편집 중인 스크롤 항목(제작 목록의 스크롤 초안 → 방송송출 목록의 스크롤 장면 순) */
function scrollEditingTarget(){
  const we=state.workEditing;
  if(we&&typeof workScene==="function"){const it=workScene(we.kind,we.index);if(it&&it.type==="scroll")return {where:"work",index:we.index,scene:it};}
  const pe=state.prodEditing;
  if(pe&&pe.type==="scroll"&&state.scenes[pe.index])return {where:"prod",index:pe.index,scene:state.scenes[pe.index]};
  return null;
}
/* 지금 입력칸 내용 그대로의 스크롤 필드 */
function scrollFormFields(){
  return Object.assign({},scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl||"scroll_lower")),collectProdScrollFields(),collectProdScrollStyle());
}
/* 편집 중인 항목과 입력칸이 달라졌으면 그 항목에 조용히 저장한다 — 어디로도 새지 않고 지워지지 않게 */
function scrollSaveTarget(silent){
  const tgt=scrollEditingTarget();if(!tgt)return null;
  const now=scrollFormFields();
  const snap=Object.assign({},tgt.scene,{tpl:state.scrollTpl||tgt.scene.tpl||"scroll_lower",fields:Object.assign({},tgt.scene.fields||{},now)});
  snap.id=tgt.scene.id||newSceneId();
  if(tgt.where==="work"){const list=workListOf(tgt.kind);list[tgt.index]=snap;saveWorkList(tgt.kind);}
  else{state.scenes[tgt.index]=snap;persistScenes();}
  state.scrollPreviewDirty=true;
  if(typeof renderProdLists==="function")renderProdLists();
  if(tgt.where==="prod"&&typeof renderScenes==="function")renderScenes();
  updateScrollEditUI();
  if(!silent)try{toast((tgt.index+1)+"번 스크롤을 저장했습니다 — "+sceneTitle(snap));}catch(e){}
  return snap;
}
function scrollAutoSaveEditing(silent){
  const tgt=scrollEditingTarget();if(!tgt)return false;
  const now=scrollFormFields(),prev=tgt.scene.fields||{};
  let changed=false;
  for(const k of Object.keys(now)){if(String(prev[k]==null?"":prev[k])!==String(now[k]==null?"":now[k])){changed=true;break;}}
  if(!changed)return false;
  scrollSaveTarget(true);
  if(!silent)try{toast((tgt.index+1)+"번 스크롤에 수정 내용을 저장했습니다 — "+sceneTitle(tgt.scene));}catch(e){}
  return true;
}
function drawScrollPreview(force){
  const cv=$("cvScroll");if(!cv)return;
  const f=prodScrollPreview();
  const p=state.scrollPreviewPlay;
  if(p&&p.startedAt){
    const {totalMs}=scrollPreviewTiming(f);
    if(Date.now()-p.startedAt>=totalMs){
      state.scrollPreviewPlay=null;state.scrollPreviewDirty=true;
      try{toast("▶ 미리보기 재생 완료 — 다시 편집하면 정지 상태로 돌아갑니다");}catch(e){}
      updateScrollEditUI();
    }
  }
  const playing=scrollPreviewIsPlaying();
  /* 정지 상태에서는 내용이 바뀌었을 때만 다시 그린다(rAF 루프가 불러도 캔버스 작업 0) */
  if(!playing&&!state.scrollPreviewDirty&&!force)return;
  state.scrollPreviewDirty=false;
  drawScrollScene(cv,Date.now(),{fields:f,preview:true,editStatic:!playing,editPlay:playing?state.scrollPreviewPlay:null});
}
function updateScrollEditUI(){
  const tgt=scrollEditingTarget();
  const playing=scrollPreviewIsPlaying();
  const st=$("scrollEditState"),who=$("scrollEditTarget"),cf=$("btnScrollConfirm");
  if(st){
    const txt=playing?"▶ 미리보기 재생 중 — 편집하면 정지":"편집 중 · 정지 미리보기";
    if(st.textContent!==txt)st.textContent=txt;
    st.dataset.state=playing?"playing":"paused";
  }
  if(who){
    const txt=tgt?((tgt.index+1)+"번 스크롤 수정 중 · "+sceneTitle(tgt.scene)):"새 스크롤 작성 중 — 라벨·문구를 입력하고 [✔ 확인]";
    if(who.textContent!==txt)who.textContent=txt;
    who.dataset.mode=tgt?"edit":"new";
  }
  if(cf){
    const txt=playing?"■ 미리보기 정지":(tgt?"✔ 확인 · 수정 저장하고 미리보기 재생":"✔ 확인 · 새 스크롤 저장하고 미리보기 재생");
    if(cf.textContent!==txt)cf.textContent=txt;
    cf.classList.toggle("playing",playing);
    cf.dataset.mode=tgt?"edit":"new";
  }
}
/* 입력칸이 바뀌면: 재생 중이던 미리보기는 즉시 멈추고 정지 미리보기만 다시 그린다 */
function scrollProdFieldChanged(){
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(state.scrollPreviewPlay)state.scrollPreviewPlay=null;
  state.scrollPreviewDirty=true;
  updateScrollEditUI();
  drawScrollPreview(true);
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
}
function scrollEditEnter(){
  /* ↔ 스크롤 탭을 열면 항상 정지 미리보기로 시작 */
  state.scrollPreviewPlay=null;state.scrollPreviewDirty=true;
  updateScrollEditUI();
  drawScrollPreview(true);
}
function scrollPreviewStart(){
  const f=prodScrollPreview();
  const t=scrollPreviewTiming(f);
  state.scrollPreviewPlay={startedAt:Date.now(),repeats:t.reps};
  state.scrollPreviewDirty=true;
  updateScrollEditUI();
  drawScrollPreview(true);
  try{toast("▶ 미리보기 재생 — "+t.reps+"회 흐른 뒤 정지합니다 ([확인]을 다시 누르면 정지)");}catch(e){}
}
function scrollPreviewStop(silent){
  if(!scrollPreviewIsPlaying())return false;
  state.scrollPreviewPlay=null;state.scrollPreviewDirty=true;
  updateScrollEditUI();drawScrollPreview(true);
  if(!silent)try{toast("■ 미리보기 정지 — 편집 상태로 돌아왔습니다");}catch(e){}
  return true;
}
/* ＋ 새 스크롤 추가: 편집 중이던 항목이 있으면 바뀐 내용을 먼저 저장하고 새 작성칸을 연다 */
function scrollNewStart(){
  try{if(scrollEditingTarget())scrollAutoSaveEditing(true);}catch(e){}
  state.prodEditing=null;
  const we=state.workEditing;
  if(we&&typeof workScene==="function"){const it=workScene(we.kind,we.index);if(it&&it.type==="scroll")state.workEditing=null;}
  state.scrollPreviewPlay=null;
  state.scrollTpl=state.scrollTpl||"scroll_lower";
  prodScrollFill(scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl)));
  markScrollTplButtons(state.scrollTpl);
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  state.scrollPreviewDirty=true;
  if(typeof renderProdLists==="function")renderProdLists();
  updateScrollEditUI();
  drawScrollPreview(true);
  const ta=$("nsText");if(ta){try{ta.focus();ta.select();}catch(e){}}
  try{toast("＋ 새 스크롤 추가 — 라벨·문구를 입력하고 [✔ 확인]을 누르면 목록에 저장되고 미리보기가 재생됩니다");}catch(e){}
  return true;
}
/* ✔ 확인: 편집 중이면 그 항목에 저장, 새 스크롤이면 목록에 추가 → 미리보기 재생 (재생 중이면 정지) */
function scrollConfirm(){
  if(scrollPreviewIsPlaying()){scrollPreviewStop();return true;}
  const tgt=scrollEditingTarget();
  if(tgt){
    scrollSaveTarget(false);
  }else{
    addProdScrollScene({fromConfirm:true});
  }
  state.scrollPreviewDirty=true;
  updateScrollEditUI();
  scrollPreviewStart();
  return true;
}
function collectProdScrollFields(){
  const g=id=>{const e=$(id);return e?e.value:"";};
  return {scLabel:g("nsLabel"),scAccent:g("nsAccent"),ovTickerText:g("nsText"),scSpeed:g("nsSpeed"),
    scDir:g("nsDir"),scBg:g("nsBg"),scColor:g("nsColor"),scSize:g("nsSize"),scRepeat:g("scRepeat")||"2"};
}
function collectProdScrollStyle(){
  return collectFields(["scFont","scBold","scItalic","scLine","scStroke","scShadow","scSpacing","scAlign"]);
}
function prodScrollFill(fields){
  if(!fields)return;
  for(const [id,f] of Object.entries(PROD_SCROLL_MAP)){
    const el=$(id);if(!el)continue;
    const v=fields[f];if(v===undefined||v===null)continue;
    if(el.type==="checkbox")el.checked=!!v;else el.value=v;
  }
  state.scrollPreviewDirty=true;
}
function markScrollTplButtons(current){
  document.querySelectorAll("#newsScrollTpl button").forEach(b=>b.classList.toggle("on",b.dataset.tpl===current));
}
function selectScrollTemplate(t){
  t=t||SCROLL_TEMPLATES[0];
  const curLabel=($("nsLabel")&&$("nsLabel").value)||"";
  const curText=($("nsText")&&$("nsText").value)||"";
  /* v1.8.5: 사용자가 입력한 라벨·문구는 템플릿 클릭으로 지우지 않는다.
     (문구가 비어 있거나, 템플릿 기본 샘플 그대로일 때만 템플릿 문구로 바꾼다) */
  const sampleTexts=SCROLL_TEMPLATES.map(x=>String(x.text||"").trim());
  const sampleLabels=SCROLL_TEMPLATES.map(x=>String(x.label||"").trim());
  const keepText=!!curText.trim()&&!sampleTexts.includes(curText.trim());
  const keepLabel=!!curLabel.trim()&&!sampleLabels.includes(curLabel.trim());
  state.scrollTpl=t.id;
  const fill=Object.assign({},scrollFieldsFromTemplate(t));
  if(keepLabel)fill.scLabel=curLabel;
  if(keepText)fill.ovTickerText=curText;
  prodScrollFill(fill);
  state.scrollPreviewPlay=null;state.scrollPreviewDirty=true;
  syncProdValLabels();
  markScrollTplButtons(t.id);
  updateScrollEditUI();
  drawScrollPreview(true);drawCgPvw(true);
  toast("스크롤 템플릿 '"+t.name+"' 적용"+(keepText||keepLabel?" — 입력한 문구·라벨은 그대로 유지합니다":" — 문구·스타일·속도를 고치고 [✔ 확인]을 누르세요"));
}
function addProdScrollScene(opts){
  opts=opts||{};
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return null;}
  /* v1.8.5: 수정하던 스크롤이 있으면 바뀐 내용을 먼저 그 항목에 저장해 둔다 —
     '수정하고 새 페이지로 목록 추가'를 눌러도 방금 고친 내용이 날아가지 않는다 */
  const tgt=scrollEditingTarget();
  if(tgt&&!opts.noAutoSave)scrollAutoSaveEditing(true);
  const tpl=state.scrollTpl||"scroll_lower";
  const scene={id:newSceneId(),type:"scroll",tpl:tpl,fields:scrollFormFields()};
  /* 원본 스크롤의 배치(layout)·부분 서식(spans)도 새 페이지에 그대로 복사 */
  if(tgt&&tgt.scene&&tgt.scene.layout)scene.layout=JSON.parse(JSON.stringify(tgt.scene.layout));
  if(tgt&&tgt.scene&&tgt.scene.spans&&typeof tgt.scene.spans==="object")scene.spans=JSON.parse(JSON.stringify(tgt.scene.spans));
  state.scenes.push(scene);
  ensureSceneIds(state.scenes);
  const i=state.scenes.length-1;
  state.editingScene=-1;state.quickLoaded=-1;
  /* v1.8.5: 제작 목록에서 불러온 스크롤 초안(workEditing)이 남아 있으면 [수정 저장]이 엉뚱한 곳으로 새므로 해제 */
  const we=state.workEditing;
  if(we&&typeof workScene==="function"){const it=workScene(we.kind,we.index);if(it&&it.type==="scroll")state.workEditing=null;}
  state.prodEditing={index:i,type:"scroll"};
  state.scrollPreviewPlay=null;state.scrollPreviewDirty=true;
  persistScenes();renderScenes();drawCgPvw(true);
  updateScrollEditUI();
  toast("↔ 방송송출 "+(i+1)+"번 페이지로 추가했습니다"+(opts.fromConfirm?"":" — 계속 고치면 [✔ 확인]으로 저장하세요"));
  return scene;
}
function scrollSeqOf(sceneId){
  const s=state.scrollSeq;
  if(s&&s.sceneId&&sceneId&&s.sceneId===sceneId)return s;
  return null;
}
/* 장면 fields(sc*)와 렌더 fields(label/text/speed…) 를 하나로 통일 */
function scrollFieldsFromAny(f){
  const src=f||{};
  const g=(...ks)=>{for(const k of ks){const v=src[k];if(v!==undefined&&v!==null&&v!=="")return v;}return undefined;};
  const num=(d,...ks)=>{const v=g(...ks);const n=+v;return isFinite(n)?n:d;};
  const bool=(...ks)=>{for(const k of ks){if(typeof src[k]==="boolean")return src[k];if(typeof src[k]==="string")return src[k]==="true"||src[k]==="1";}return false;};
  return {label:String(g("scLabel","label")||""),text:String(g("ovTickerText","text")??""),
    speed:num(5,"scSpeed","speed"),dir:g("scDir","dir")||"left",bg:g("scBg","bg")||"#0a1a33",
    color:g("scColor","color")||"#ffffff",accent:g("scAccent","accent")||"#0b4ea2",
    size:num(56,"scSize","size"),repeat:num(2,"scRepeat","repeat"),font:g("scFont","font")||"Pretendard",
    bold:bool("scBold","bold"),italic:bool("scItalic","italic"),shadow:bool("scShadow","shadow"),
    line:g("scLine","line")||"#101820",stroke:num(0,"scStroke","stroke"),spacing:num(0,"scSpacing","spacing"),
    align:g("scAlign","align")||"left"};
}
function scrollSceneRenderFields(scene){return scrollFieldsFromAny((scene&&scene.fields)||{});}
/* 단일 span 계산: 라벨 폭(실제 글꼴·굵기·italic·letterSpacing 포함) + 문구 폭 + 200px 간격 */
function scrollMeasureWithCtx(ctx,famName){
  const FF=fontFamily(famName);
  return (text,weight,fs,spacingPx,italic)=>{
    ctx.save();
    ctx.font=`${italic?"italic ":""}${weight} ${fs}px ${FF}`;
    try{ctx.letterSpacing=Math.max(-4,Math.min(20,spacingPx||0))+"px";}catch(e){}
    const w=ctx.measureText(String(text==null?"":text)).width;
    try{ctx.letterSpacing="0px";}catch(e){}
    ctx.restore();
    return w;
  };
}
function scrollMetricsFor(fRaw){
  const f=scrollFieldsFromAny(fRaw);
  if(!scrollScratch)scrollScratch=mkCanvas(8,8).getContext("2d");
  const B=scrollBandLayout(f,scrollMeasureWithCtx(scrollScratch,f.font));
  return {f,B};
}
function scrollSeqStatusOf(now){
  const s=state.scrollSeq;
  if(!s||!s.sceneId||s.phase==="idle")return scrollSeqStatusInfo(null,now,1,1);
  const scene=state.scenes.find(sc=>sc&&sc.id===s.sceneId);
  if(!scene)return scrollSeqStatusInfo({phase:s.phase==="out"?"out":"lead",repeats:s.repeats},now,1,1);
  const {B}=scrollMetricsFor(scene.fields||{});
  return scrollSeqStatusInfo(s,now==null?Date.now():now,B.span,B.speedPx);
}
function updateScrollSeqUI(now){
  const el=$("scrollSeqStatus"),btn=$("btnScrollStop");
  const info=scrollSeqStatusOf(now);
  if(el){
    const txt="스크롤: "+info.label;
    if(el.textContent!==txt)el.textContent=txt;
    if(el.dataset.phase!==info.phase)el.dataset.phase=info.phase;
  }
  if(btn){
    btn.disabled=!info.canStop;
    btn.classList.toggle("armed",!!info.canStop);
  }
  const bigStop=$("btnScrollStopBig"),bigPlay=$("btnScrollPlayBig");
  if(bigStop){bigStop.disabled=!info.canStop;bigStop.classList.toggle("armed",!!info.canStop);}
  if(bigPlay){
    const lead=info.phase==="lead";
    bigPlay.classList.toggle("armed",lead||info.phase==="playing");
    bigPlay.textContent=info.phase==="playing"?"▶ 스크롤 재생 중 (Space)":"▶ 스크롤 재생 (Space)";
  }
  return info;
}
/* v1.8.2: 스크롤 시퀀스 상태가 바뀌면 로고송출 출력(LOGO_OUT)도 새 프레임을 보내야 한다 */
function scrollNotifyLogoOut(){
  try{if(typeof logoOutInvalidate==="function")logoOutInvalidate();}catch(e){}
  /* v1.8.4: 새 스크롤 재생이면 로고 출력 프레임 간격을 최소(16ms)로 초기화해 바로 부드럽게 시작한다 */
  try{if(state.logoOut)state.logoOut.scrollInterval=16;state.logoOut.scrollNextAt=0;}catch(e){}
}
function scrollSeqBeginLead(scene){
  if(!scene)return;
  const reps=Math.max(1,Math.min(5,Math.round(+((scene.fields||{}).scRepeat||2))));
  state.scrollSeq={sceneId:scene.id,phase:"lead",startedAt:Date.now(),repeats:reps};
  updateScrollSeqUI();
  scrollNotifyLogoOut();
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
}
function scrollSeqPlay(){
  const pg=pgmScene(),pv=pvwScene();
  let scene=null,where="";
  if(pg&&pg.type==="scroll"){scene=pg;where="PGM";}
  else if(pv&&pv.type==="scroll"){scene=pv;where="PVW";}
  if(!scene){toast("재생할 스크롤 자막이 없습니다 — 스크롤 장면을 PVW/PGM에 올리세요");return false;}
  if(!scrollSeqOf(scene.id)||scrollSeqOf(scene.id).phase==="out"||scrollSeqOf(scene.id).phase==="idle"){
    const reps0=Math.max(1,Math.min(5,Math.round(+((scene.fields||{}).scRepeat||2))));
    state.scrollSeq={sceneId:scene.id,phase:"idle",startedAt:Date.now(),repeats:reps0};
  }
  const reps=Math.max(1,Math.min(5,Math.round(+((scene.fields||{}).scRepeat||state.scrollSeq.repeats||2))));
  const cur=scrollSeqOf(scene.id);
  if(cur&&cur.phase==="playing"){toast("이미 스크롤이 재생 중입니다");return true;}
  state.scrollSeq={sceneId:scene.id,phase:"playing",startedAt:Date.now(),repeats:reps};
  updateScrollSeqUI();
  scrollNotifyLogoOut();
  toast("▶ 스크롤 재생 — "+reps+"회 반복 후 자동으로 아웃됩니다 ("+where+")");
  drawCgPvw();
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
  return true;
}
/* v1.8.2: 🏷️ 로고송출 탭의 [📜 스크롤 송출] — ↔ 스크롤 탭에서 만든 스크롤 장면을 선택만 해서 바로 재생.
   방송송출(PGM/PVW + Space)과 같은 state.scrollSeq 를 쓰고, 반복(장면의 scRepeat, 없으면 2회)을 마치면
   자동 아웃 → idle 로 끝나 로고 출력·PGM 미리보기에서 깔끔히 빠진다. */
function logoScrollStart(sceneId){
  const scene=(state.scenes||[]).find(sc=>sc&&sc.id===sceneId&&sc.type==="scroll");
  if(!scene){toast("재생할 스크롤이 없습니다 — ↔ 스크롤 탭에서 먼저 만드세요");return false;}
  const cur=state.scrollSeq||{};
  if(cur.sceneId===scene.id&&(cur.phase==="playing"||cur.phase==="lead")){toast("이미 스크롤이 재생 중입니다");return true;}
  const reps=Math.max(1,Math.min(5,Math.round(+(((scene.fields||{}).scRepeat)||2))));
  state.scrollSeq={sceneId:scene.id,phase:"playing",startedAt:Date.now(),repeats:reps,origin:"logo"};
  updateScrollSeqUI();
  scrollNotifyLogoOut();
  try{if(typeof renderLogoScrollPanel==="function")renderLogoScrollPanel();}catch(e){}
  try{if(typeof drawLogoStage==="function"&&isPageOn("logo"))drawLogoStage();}catch(e){}
  try{if(typeof drawCgPvw==="function")drawCgPvw(true);}catch(e){}
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
  toast("▶ 스크롤 ON — "+reps+"회 송출 후 자동으로 빠집니다");
  return true;
}
function logoScrollStop(){
  const s=state.scrollSeq;
  if(!s||!s.sceneId||s.phase==="idle"||s.phase==="out")return false;
  return scrollSeqAutoOut(s.sceneId,Date.now(),{force:true,manual:true});
}
/* 로고송출 탭에서 시작한 스크롤이 끝났을 때(out) 즉시 idle 로 마무리 */
function scrollLogoFinishOut(s){
  const reps=(s&&s.repeats)||2;
  state.scrollSeq={sceneId:null,phase:"idle",startedAt:0,repeats:reps};
  updateScrollSeqUI();
  scrollNotifyLogoOut();
  try{if(typeof renderLogoScrollPanel==="function")renderLogoScrollPanel();}catch(e){}
  try{if(typeof drawLogoStage==="function"&&isPageOn("logo"))drawLogoStage();}catch(e){}
}
function scrollSeqReset(){
  state.scrollSeq={sceneId:null,phase:"idle",startedAt:0,repeats:2};
  updateScrollSeqUI();
  scrollNotifyLogoOut();
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
}
/* 단일 자동 아웃 지점: tick(120ms)과 drawScrollScene(정확한 프레임 시각) 모두 이 함수를 거친다. */
function scrollSeqAutoOut(sceneId,now,opts){
  opts=opts||{};
  const s=state.scrollSeq;
  if(!s||!s.sceneId||(sceneId&&s.sceneId!==sceneId))return false;
  if(s.phase!=="playing"&&s.phase!=="lead")return false;
  if(s.phase==="playing"&&!opts.force){
    const scene=state.scenes.find(sc=>sc&&sc.id===s.sceneId);
    if(scene){
      const {B}=scrollMetricsFor(scene.fields||{});
      const st=scrollSeqStateAt(s,now==null?Date.now():now,B.span,B.speedPx);
      if(st.phase!=="out")return false;
    }
  }
  s.phase="out";s.endedAt=now==null?Date.now():now;
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
  scrollNotifyLogoOut();
  const isPgm=!!(s.sceneId&&state.cgPgmId===s.sceneId);
  if(isPgm){
    state.cgPgm=-1;state.cgPgmId=null;state.cgPgmHeld=null;state.cgPgmLast=null;
    if(state.cgRunning){try{cgPost("/api/cg/clear",{fade:+$("cgFade").value}).then(d=>{if(d)cgStatusText(d);}).catch(()=>{});}catch(e){}}
  }
  updateScrollSeqUI(now);
  /* v1.8.2: 로고송출 탭에서 시작한 스크롤(origin==="logo")은 반복 완료/정지 즉시 idle 로 끝난다 */
  if(s.origin==="logo"){
    scrollLogoFinishOut(s);
    try{if(isPgm)renderScenes();drawCgPvw(true);}catch(e){}
    try{toast(opts.manual||opts.force?"■ 스크롤 정지 — 로고송출에서 빠졌습니다":"스크롤 "+s.repeats+"회 재생 완료 — 자동으로 빠졌습니다");}catch(e){}
    return true;
  }
  if(!opts.fromDraw){
    if(isPgm){renderScenes();drawCgPvw();}
    else drawCgPvw(true);
  }
  try{
    if(opts.manual||opts.force)toast("■ 스크롤 즉시 아웃 — 화면을 비웠습니다");
    else if(isPgm)toast("스크롤 "+s.repeats+"회 재생 완료 — 자동 아웃(화면 비우기)");
  }catch(e){}
  return true;
}
function scrollSeqStopNow(){
  const s=state.scrollSeq;
  if(!s||!s.sceneId||s.phase==="idle"||s.phase==="out"){toast("재생 중인 스크롤 시퀀스가 없습니다");return false;}
  return scrollSeqAutoOut(s.sceneId,Date.now(),{force:true,manual:true});
}
function scrollSeqTick(now){
  const s=state.scrollSeq;
  updateScrollSeqUI(now);
  /* v1.8.2: 서버 이벤트(engineApplyEvents)로 phase 가 out 이 된 로고송출 스크롤도 idle 로 마무리 */
  if(s&&s.origin==="logo"&&s.phase==="out"){scrollLogoFinishOut(s);return;}
  if(!s||s.phase!=="playing")return;
  scrollSeqAutoOut(s.sceneId,now==null?Date.now():now);
}
function drawScrollScene(cv,now,opts){
  /* v1.8.2: opts.ctx 를 주면 이미 그려진 캔버스(로고송출 출력·PGM 미리보기) 위에 지우지 않고 띠만 합성한다 */
  const layerCtx=(opts&&opts.ctx)||null;
  const x=layerCtx||cv.getContext("2d"),W=1920,H=1080;
  if(!layerCtx){
    if(cv.width!==W)cv.width=W;if(cv.height!==H)cv.height=H;
    x.clearRect(0,0,W,H);
    if(opts&&opts.preview){x.fillStyle="#000";x.fillRect(0,0,W,H);}
  }
  const el=id=>$(id);
  const rawF=(opts&&opts.fields)||{
    label:el("scLabel")?el("scLabel").value.trim():"",
    text:el("ovTickerText")?el("ovTickerText").value:"",
    speed:el("scSpeed")?+el("scSpeed").value:5, dir:el("scDir")?el("scDir").value:"left",
    bg:el("scBg")?el("scBg").value:"#0a1a33", color:el("scColor")?el("scColor").value:"#ffffff",
    accent:el("scAccent")?el("scAccent").value:"#0b4ea2", size:el("scSize")?+el("scSize").value:56,
    repeat:el("scRepeat")?+el("scRepeat").value:2,
    font:(el("scFont")&&el("scFont").value)||"Pretendard",
    bold:!!(el("scBold")&&el("scBold").checked), italic:!!(el("scItalic")&&el("scItalic").checked),
    shadow:!!(el("scShadow")&&el("scShadow").checked), line:(el("scLine")&&el("scLine").value)||"#101820",
    stroke:+((el("scStroke")||{}).value)||0, spacing:+((el("scSpacing")||{}).value)||0,
    align:(el("scAlign")&&el("scAlign").value)||"left",
  };
  const f=scrollFieldsFromAny(rawF);
  // 장면(방송송출/PVW/PGM/썸네일)인 경우 시퀀스 상태를 따른다
  const sceneId=opts&&opts.sceneId;
  /* v1.6.21: 목록 썸네일·PNG 내보내기처럼 시각(now)을 넘기지 않는 정지 미리보기에서는
     대기(lead) 장면이어도 스크롤 문구를 보이게 그린다 — 종전엔 라벨 띠만 빈 채로 나왔다. */
  const staticShot=!!(sceneId&&now==null);
  /* v1.8.5: ↔ 스크롤 탭 편집 미리보기 — 편집 중에는 editStatic(문구 첫머리 정지 표시),
     [확인] 후 editPlay 동안만 scrollSeqStateAt 타임라인으로 흐른다. 실제 송출(sceneId)과는 별개. */
  const editStatic=!!(opts&&opts.editStatic);
  const editPlay=(opts&&opts.editPlay)||null;
  let seq=null;
  if(sceneId)seq=scrollSeqOf(sceneId);
  if(sceneId&&(!seq||seq.phase==="idle")){seq=Object.assign({phase:"lead",startedAt:Date.now(),repeats:Math.max(1,Math.min(5,+f.repeat||2))},{_local:true});}
  if(sceneId&&seq&&seq.phase==="out"&&!staticShot)return;   // 아웃: 스크롤 레이어 오프(투명)
  const famName=f.font||"Pretendard";
  const FF=fontFamily(famName),single=!MULTIWEIGHT_FONTS.has(famName);
  const st={bold:!!f.bold,italic:!!f.italic,shadow:!!f.shadow,line:f.line,stroke:+f.stroke||0,spacing:+f.spacing||0,align:f.align||"left"};
  // 단일 span 계산 — scrollSeqTick 과 완전히 같은 함수/같은 입력으로 계산한다
  const B=scrollBandLayout(f,scrollMeasureWithCtx(x,famName));
  let offset=0;
  if(sceneId&&seq&&seq.phase==="playing"){
    const ts=now==null?Date.now():now;
    const ss=scrollSeqStateAt(seq,ts,B.span,B.speedPx);
    if(ss.phase==="out"){scrollSeqAutoOut(sceneId,ts,{fromDraw:true});return;}   // 정확히 out 이 되는 순간 자동 아웃
    offset=ss.offset;
  }else if(!(sceneId&&seq)){
    if(editPlay&&editPlay.startedAt){
      const ts=now==null?Date.now():now;
      const st=scrollSeqStateAt({phase:"playing",startedAt:editPlay.startedAt,
        repeats:Math.max(1,Math.min(5,Math.round(+editPlay.repeats||f.repeat||2)))},ts,B.span,B.speedPx);
      offset=st.phase==="playing"?st.offset:0;
    }else if(editStatic){
      offset=0;
    }else{
      const base=(state.overlay&&state.overlay.tickerStart)?state.overlay.tickerStart:Date.now();
      const elapsed=(now!=null?(now-base):1500);
      offset=((elapsed/1000*B.speedPx)%B.span+B.span)%B.span;
    }
  }
  const prelay=(!layerCtx&&cv&&cv.id==="cvScroll"&&!sceneId)?previewLayoutFor("scroll"):null;
  if(prelay)previewTransform(x,prelay);
  const bandH=B.bandH,y=B.y,labW=B.labW,label=B.label;
  x.fillStyle=f.bg;x.fillRect(0,y,W,bandH);
  x.fillStyle="rgba(255,255,255,.18)";x.fillRect(0,y,W,4);
  x.fillStyle="rgba(0,0,0,.25)";x.fillRect(0,y+bandH-4,W,4);
  try{x.letterSpacing=B.spacing+"px";}catch(e){}
  x.font=`900 ${B.labelFs}px ${fontFamily(famName)}`;
  x.fillStyle=f.accent;x.fillRect(0,y,labW,bandH);
  x.fillStyle="rgba(255,255,255,.22)";x.fillRect(labW-4,y,4,bandH);
  x.fillStyle="#ffffff";x.textAlign="center";x.textBaseline="middle";
  x.fillText(label,labW/2,y+bandH/2+2);
  if(staticShot||editStatic||!(sceneId&&seq&&seq.phase==="lead")){
    x.save();x.beginPath();x.rect(labW,y,W-labW,bandH);x.clip();
    try{x.letterSpacing=B.spacing+"px";}catch(e){}
    x.font=`${st.italic?"italic ":""}${B.weight} ${B.size}px ${FF}`;x.textAlign="left";x.textBaseline="middle";
    let tx;
    if(staticShot||editStatic)tx=labW+28;                 // 정지 미리보기: 문구 첫머리가 라벨 오른쪽에서 시작
    else if(f.dir==="right")tx=labW-B.tw+offset;
    else tx=W-offset;
    paintStyledText(x,B.text,tx,y+bandH/2+2,st,{size:B.size,fill:f.color||"#ffffff",single});
    try{x.letterSpacing="0px";}catch(e){}
    x.restore();
  }
  // 대기 안내 배지 (편집 미리보기/PVW에만, 송출 프레임에는 안 찍힘)
  if(sceneId&&seq&&seq.phase==="lead"&&opts&&opts.showHint){
    x.save();x.font=`800 26px ${fontFamily("Pretendard")}`;
    const hint="▶ 스크롤 재생 대기 — 반복 "+(seq.repeats||2)+"회";
    const hw=x.measureText(hint).width+36;
    x.fillStyle="rgba(7,16,28,.82)";rr(x,W-hw-24,y-bandH+12,hw,38,8);x.fill();
    x.fillStyle="#9fe3ff";x.textAlign="left";x.textBaseline="middle";x.fillText(hint,W-hw-6,y+12);x.restore();
  }
  /* v1.8.5: 편집 정지 미리보기 안내 배지 (↔ 스크롤 탭 캔버스에만) */
  if(editStatic&&opts&&opts.preview&&!layerCtx){
    x.save();x.font=`800 26px ${fontFamily("Pretendard")}`;
    const hint="편집 중 · 정지 미리보기 — [확인]을 누르면 재생";
    const hw=x.measureText(hint).width+36;
    x.fillStyle="rgba(7,16,28,.86)";rr(x,W-hw-24,18,hw,40,8);x.fill();
    x.fillStyle="#9fe3ff";x.textAlign="left";x.textBaseline="middle";x.fillText(hint,W-hw-6,39);x.restore();
  }
  x.textAlign="left";x.textBaseline="alphabetic";
  if(prelay)previewTransformEnd(x,prelay);
  if(opts&&opts.preview&&!layerCtx)drawSafeAreaGuide(x,W,H);
}
