"use strict";
/* LiveCG Studio v1.7.0 — broadcast.js (방송송출·장면 목록·PVW/PGM)
   방송송출 DeckLink Fill/Key 제어, TAKE·화면 비우기·자동 넘김, PVW/PGM 미리보기,
   장면 목록 렌더링·썸네일·빠른 수정·내보내기, composeBroadcast 합성을 담는다. */
function sceneTitle(scene){
  const f=scene.fields||{};
  const raw=f.nTitle||f.fText||f.tTitle||f.ovTickerText||"";
  let t=raw.split("\n")[0].trim();
  if(!t&&Array.isArray(scene.elements)){
    const te=scene.elements.find(e=>e&&e.kind==="text"&&String(e.text||"").trim());
    if(te)t=String(te.text).split("\n")[0].trim();
  }
  return t||(scene.tpl==="blank"?"빈 페이지":SCENE_DEFS[scene.type].label);
}
function sceneKindName(scene){
  if(!scene)return "";
  if(scene.tpl==="blank")return "빈 페이지";
  return (SCENE_DEFS[scene.type]||{label:""}).label;
}
function snapshotScene(type,opts){
  const tpl=type==="news"?state.newsTpl:type==="fun"?state.funTpl:type==="scroll"?state.scrollTpl:state.thumb.pos;
  const sc={id:newSceneId(),type,tpl,fields:collectFields(SCENE_DEFS[type].fields)};
  if(opts&&opts.elements)sc.elements=JSON.parse(JSON.stringify(opts.elements));
  else if(opts&&opts.includeDraft&&(type==="news"||type==="fun"||type==="thumb"))sc.elements=JSON.parse(JSON.stringify(currentElements(type)));
  return sc;
}
function sceneLayout(scene){
  const L=scene&&scene.layout;
  return {dx:+(L&&L.dx)||0,dy:+(L&&L.dy)||0,scale:Math.max(0.2,(L&&+L.scale)||1)};
}
function setSceneLayout(scene,patch){
  if(!scene)return;
  const L=Object.assign(sceneLayout(scene),patch||{});
  scene.layout={dx:Math.round(L.dx),dy:Math.round(L.dy),scale:Math.round(L.scale*1000)/1000};
}
function snapshotAll(){
  return {news:snapshotScene("news"),fun:snapshotScene("fun"),thumb:snapshotScene("thumb"),scroll:snapshotScene("scroll")};
}
function restoreAll(k){
  if(!k)return;
  applyScene(k.news);applyScene(k.fun);applyScene(k.thumb);applyScene(k.scroll);
}
function sceneThumb(scene){
  const key=JSON.stringify(scene);
  const hit=sceneThumbCache.get(key);
  if(hit!==undefined)return hit;
  if(!$("page-broadcast").classList.contains("on"))return "";
  let url="";
  try{
    const base=renderSceneFinal(scene,null);
    const c=mkCanvas(320,180),x=c.getContext("2d");
    x.fillStyle="#101722";x.fillRect(0,0,320,180);
    x.drawImage(base,0,0,320,180);
    url=c.toDataURL("image/jpeg",0.75);
  }catch(e){url="";}
  while(sceneThumbCache.size>600)sceneThumbCache.delete(sceneThumbCache.keys().next().value);
  sceneThumbCache.set(key,url);
  return url;
}
function scheduleThumbFill(){
  if(thumbFillTimer)return;
  thumbFillTimer=setTimeout(fillPendingThumbs,24);
}
function fillPendingThumbs(){
  thumbFillTimer=null;
  if(typeof isPageOn==="function"&&!isPageOn("broadcast"))return;
  const box=$("sceneList");if(!box)return;
  const pend=[...box.querySelectorAll("img.thumb[data-pending]")];
  if(!pend.length)return;
  // 입력 중에는 잠시 멈춰 편집을 방해하지 않는다
  const ae=document.activeElement;
  const editing=state.editingScene>=0||(ae&&(ae.tagName==="INPUT"||ae.tagName==="TEXTAREA"||ae.tagName==="SELECT"||ae.isContentEditable));
  if(editing){thumbFillTimer=setTimeout(fillPendingThumbs,150);return;}
  let n=0;
  for(const img of pend){
    if(n++>=THUMB_FILL_PER_TICK)break;
    const i=+img.dataset.i;const scene=state.scenes[i];
    img.removeAttribute("data-pending");
    if(!scene)continue;
    const url=sceneThumb(scene);
    if(url)img.src=url;
  }
  if(pend.length>THUMB_FILL_PER_TICK)scheduleThumbFill();
}
/* 목록 20~30줄: 목록 높이에 맞춰 한 줄 높이를 조절한다 (모니터 크기 비례 · 24줄 기준) */
function monitorScale(){
  const m=document.body.dataset.monitor||"fhd";
  return m==="uhd"?1.8:m==="qhd"?1.22:m==="small"?0.86:1;
}
function fitSceneRows(){
  const box=$("sceneList");
  if(!box||!box.clientHeight||box.classList.contains("thumbview"))return;
  const k=monitorScale();
  const minH=Math.round(26*k),maxH=Math.round(46*k);
  const h=Math.max(minH,Math.min(maxH,Math.floor((box.clientHeight-2*minH)/24)));
  box.style.setProperty("--scene-row-h",h+"px");
  box.classList.toggle("compact",h<Math.round(30*k));
  const lh=$("lhThumb");
  if(lh)lh.style.width=((h-8)*16/9)+"px";
}
function ensureQuickLoaded(i){
  const sc=state.scenes[i];if(!sc)return;
  if(state.quickLoaded===i&&state.quickLoadedId===sc.id)return;
  const prev=state.editingScene;
  state.editingScene=-1;              // 불러오는 동안 자동저장 리스너가 끼지 않게
  applyScene(sc);
  state.editingScene=i;state.quickLoaded=i;state.quickLoadedId=sc.id;
  if(!(Array.isArray(sc.elements)&&sc.elements.some(e=>e&&e.id===state.selEl)))state.selEl=null;
  if(typeof updateAttrPanel==="function")updateAttrPanel();
}
function quickInput(e){
  const i=state.cgCursor,scene=state.scenes[i];
  if(!scene)return;
  ensureQuickLoaded(i);
  scene.fields[e.target.dataset.field]=e.target.value;
  persistScenes();
  const ed=$(e.target.dataset.field);
  if(ed&&ed.type!=="checkbox")ed.value=e.target.value;
  $("quickName").textContent=(i+1)+"번 · "+sceneTitle(scene);
  drawCgPvw(true);                    // PVW/PGM에 입력 즉시 반영
  clearTimeout(quickTimer);
  quickTimer=setTimeout(()=>{
    renderScenes();
    if(state.cgRunning&&sceneIsPgm(scene)&&state.scenes[i]){
      if(!state.cgBusy&&performance.now()>=state.cgFadeUntil){
        try{sendCgFrame(composeBroadcast(state.scenes[i]),0,state.scenes[i].type).then(cgStatusText).catch(()=>{});}
        catch(err){state.cgLastError=String(err&&err.message||err);}
      }
    }
  },180);
}
function renderQuickEdit(){
  const box=$("quickFields");if(!box)return;
  const i=state.cgCursor||0,scene=state.scenes[i];
  $("quickName").textContent=scene?(i+1)+"번 · "+sceneTitle(scene):"선택 장면 없음";
  const key=scene?scene.id+":"+scene.type:"";
  if(key===quickBuiltFor&&box.children.length){
    box.querySelectorAll("[data-field]").forEach(el=>{
      if(document.activeElement!==el)el.value=scene.fields[el.dataset.field]||"";
    });
    return;
  }
  quickBuiltFor=key;box.innerHTML="";
  if(!scene){
    box.style.gridTemplateColumns="1fr";
    box.innerHTML='<p class="hint" style="display:block;margin:4px 0">왼쪽 [템플릿으로 페이지 추가]나 뉴스자막·예능자막 탭에서 [방송송출 목록에 추가]하면 페이지가 생깁니다.</p>';
    return;
  }
  const defs=QUICK_FIELDS[scene.type]||QUICK_FIELDS.news;
  box.style.gridTemplateColumns="repeat(12,minmax(0,1fr))";
  for(const [field,label,span] of defs){
    const wrap=document.createElement("div");wrap.className="qfield";
    wrap.style.gridColumn="span "+(span||3);
    const lab=document.createElement("label");lab.textContent=label;
    const el=document.createElement(
      ["nTitle","fText","tTitle","ovTickerText"].includes(field)?"textarea":"input");
    if(el.tagName==="INPUT")el.type="text";
    el.id="q-"+field;el.dataset.field=field;
    el.value=scene.fields[field]||"";
    el.addEventListener("focus",()=>ensureQuickLoaded(i));
    el.addEventListener("input",quickInput);
    wrap.append(lab,el);box.appendChild(wrap);
  }
}
/* PVW/미리보기 작업창 클릭 → 지금 선택한 장면의 대표 글자 입력칸으로 바로 포커스 */
function focusQuickMain(){
  const i=state.cgCursor||0,scene=state.scenes[i];
  if(!scene)return false;
  ensureQuickLoaded(i);
  renderQuickEdit();
  const field=QUICK_MAIN_FIELD[scene.type]||"nTitle";
  const el=$("q-"+field)||document.querySelector('#quickFields [data-field]');
  if(el){el.focus();if(el.select)try{el.select();}catch(e){}return true;}
  return false;
}
function focusProdText(type){
  const id={news:"nTitle",fun:"fText",scroll:"nsText",thumb:"tTitle"}[type]||"nTitle";
  const el=$(id);if(el){el.focus();if(el.select)try{el.select();}catch(e){}return true;}
  return false;
}
function standbyScene(i,announce){
  if(!state.scenes[i])return;
  setCgCursor(i);setCgPreview(i);
  if(state.sel!=="clock"&&state.sel!=="logo"&&state.sel!=="weather")state.sel="cg";
  renderScenes();drawCgPvw();
  if(announce)toast("스탠바이 — "+(i+1)+"번 장면 PVW ("+(typeof shortcutDisplay==="function"?shortcutDisplay("take"):"Space")+"를 누르면 TAKE 송출)");
}
function renderScenes(){
  const box=$("sceneList");
  if(box)box.classList.toggle("thumbview",state.sceneView==="thumb");
  fitSceneRows();
  $("sceneCount").textContent=state.scenes.length+"장";
  if(typeof renderQuickEdit==="function")renderQuickEdit();
  if(typeof refreshTplPick==="function")refreshTplPick();
  if(typeof renderCgScenes==="function")renderCgScenes();
  if(typeof updateAttrPanel==="function")updateAttrPanel();
  if(typeof renderProdLists==="function")renderProdLists();
  /* v1.8.2: 로고송출 탭 [📜 스크롤 송출] 목록은 ↔ 스크롤 탭에서 만든 state.scenes 를 그대로 따라간다 */
  if(typeof renderLogoScrollPanel==="function")renderLogoScrollPanel();
  if(!box)return;
  box.innerHTML="";
  if(!state.scenes.length){
    box.innerHTML='<p class="hint" style="display:block">아직 페이지가 없습니다. 뉴스자막·예능자막 탭에서 템플릿을 고르고 [방송송출 목록에 추가]를 누르거나, 위 [템플릿으로 페이지 추가]를 쓰세요.</p>';
    return;
  }
  let thumbBudget=THUMB_SYNC_BUDGET;
  state.scenes.forEach((scene,i)=>{
    const isPvw=sceneIsPvw(scene)||(state.cgPreviewId==null&&i===state.cgPreview);
    const isPgm=sceneIsPgm(scene)||(state.cgPgmId==null&&i===state.cgPgm);
    const isCursor=i===(state.cgCursor||0);
    const row=document.createElement("div");
    row.dataset.i=String(i);
    row.draggable=true;
    row.className="scene draggable"+(isPvw?" on":"")+(isPgm?" pgmrow":"")+(isCursor?" cursor":"");
    row.title="클릭 = PVW 스탠바이 · 두 번 누르면 바로 TAKE · ✎ = 제작 탭에서 편집 · 마우스로 끌어 순서 변경";
    const srow=document.createElement("div");srow.className="srow";
    const num=document.createElement("b");num.textContent=String(i+1).padStart(3,"0");
    const img=document.createElement("img");img.className="thumb";img.alt="";img.dataset.i=String(i);
    let thumbUrl="";
    const hitThumb=sceneThumbCache.get(JSON.stringify(scene));
    if(hitThumb!==undefined)thumbUrl=hitThumb;
    else if(thumbBudget>0){thumbBudget--;thumbUrl=sceneThumb(scene);}
    if(thumbUrl)img.src=thumbUrl;else img.dataset.pending="1";
    const info=document.createElement("div");info.className="sinfo";
    const title=document.createElement("div");title.className="stitle";
    title.textContent=sceneTitle(scene);
    const kind=document.createElement("div");kind.className="skind";
    const kindLabel=document.createElement("span");kindLabel.className="kindlabel";
    kindLabel.textContent=sceneKindName(scene)+
      (scene.cue?" · "+scene.cue:"");kind.appendChild(kindLabel);
    if(isPgm){const b=document.createElement("span");b.className="badge pgm";b.textContent="● PGM 송출 중";kind.appendChild(b);}
    if(isPvw){const b=document.createElement("span");b.className="badge pvw";b.textContent="PVW 스탠바이";kind.appendChild(b);}
    info.append(title,kind);
    srow.append(num,img,info);
    const btns=document.createElement("div");btns.className="sbtns";
    for(const [label,cls,fn,tip] of [["스탠바이","standby",()=>standbyScene(i,true),"PVW 스탠바이로 올리기 (클릭)"],
        ["▶ TAKE","play",()=>takeScene(i),"이 장면 바로 송출 (TAKE)"],
        ["✎","",()=>editScene(i),"제작 탭에서 자세히 편집"]]){
      const b=document.createElement("button");b.textContent=label;b.title=tip;
      if(cls)b.className=cls;
      b.addEventListener("click",e=>{e.stopPropagation();fn();});
      btns.appendChild(b);
    }
    srow.appendChild(btns);
    row.appendChild(srow);
    row.addEventListener("click",()=>standbyScene(i,false));
    row.addEventListener("dblclick",()=>takeScene(i));
    box.appendChild(row);
    if(isCursor)row.scrollIntoView({block:"nearest"});
  });
  if(box.querySelector("img.thumb[data-pending]"))scheduleThumbFill();
}
function takeScene(i){
  setCgCursor(i);setCgPreview(i);renderScenes();drawCgPvw();return cgTake();
}
/* 편집 중·제작 중 참조를 id/객체 기준으로 다시 맞춘다 */
function recalcEditorRefs(prevEditingObj,prevProdObj){
  state.editingScene=prevEditingObj?state.scenes.indexOf(prevEditingObj):-1;
  if(state.prodEditing){
    const gi=prevProdObj?state.scenes.indexOf(prevProdObj):-1;
    if(gi>=0)state.prodEditing={index:gi,type:state.prodEditing.type};
    else state.prodEditing=null;
  }
}
function moveScene(i,dir){
  const j=i+dir;if(j<0||j>=state.scenes.length)return;
  const prevPgm=pgmScene();
  const editingObj=state.editingScene>=0?state.scenes[state.editingScene]||null:null;
  const prodObj=state.prodEditing?state.scenes[state.prodEditing.index]||null:null;
  [state.scenes[i],state.scenes[j]]=[state.scenes[j],state.scenes[i]];
  ensureSceneIds(state.scenes);
  syncCgState(prevPgm);                 // PGM/PVW/선택은 장면 id를 따라 이동한다
  recalcEditorRefs(editingObj,prodObj);
  state.quickLoaded=-1;
  persistScenes();renderScenes();drawCgPvw();
}
/* v1.6.7: 목록 마우스 드래그 앤 드롭 순서 변경 — id 기준 PVW/PGM/편집 참조 유지 */
function reorderScenes(from,to){
  const n=state.scenes.length;
  if(from<0||from>=n||!isFinite(from))return false;
  to=Math.max(0,Math.min(n-1,Math.round(+to)));
  if(to===from)return false;
  const prevPgm=pgmScene();
  const editingObj=state.editingScene>=0?state.scenes[state.editingScene]||null:null;
  const prodObj=state.prodEditing?state.scenes[state.prodEditing.index]||null:null;
  const moved=state.scenes[from];
  const [item]=state.scenes.splice(from,1);
  state.scenes.splice(to,0,item);
  ensureSceneIds(state.scenes);
  syncCgState(prevPgm);
  recalcEditorRefs(editingObj,prodObj);
  state.quickLoaded=-1;
  persistScenes();renderScenes();drawCgPvw();
  toast("목록 순서를 "+(to+1)+"번으로 옮겼습니다 — "+(moved?sceneTitle(moved):""));
  return true;
}
function dupScene(i){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  const prevPgm=pgmScene();
  const editingObj=state.editingScene>=0?state.scenes[state.editingScene]||null:null;
  const prodObj=state.prodEditing?state.scenes[state.prodEditing.index]||null:null;
  const copy=JSON.parse(JSON.stringify(state.scenes[i]));
  copy.id=newSceneId();                 // 복제본은 새 장면 id
  state.scenes.splice(i+1,0,copy);
  ensureSceneIds(state.scenes);
  syncCgState(prevPgm);
  recalcEditorRefs(editingObj,prodObj);
  state.quickLoaded=-1;
  persistScenes();renderScenes();drawCgPvw();
}
function delScene(i){
  const scene=state.scenes[i];if(!scene)return;
  const prevPgm=pgmScene();
  const wasPgm=sceneIsPgm(scene);
  const editingObj=state.editingScene>=0?state.scenes[state.editingScene]||null:null;
  const prodObj=state.prodEditing?state.scenes[state.prodEditing.index]||null:null;
  state.scenes.splice(i,1);
  ensureSceneIds(state.scenes);
  syncCgState(prevPgm);                 // 삭제한 장면이 PGM이면 송출 중일 때만 유지(held)
  recalcEditorRefs(editingObj===scene?null:editingObj,prodObj===scene?null:prodObj);
  state.quickLoaded=-1;
  persistScenes();renderScenes();drawCgPvw();
  if(wasPgm){
    if(state.cgRunning&&state.cgPgmHeld)
      toast("송출 중이던 장면을 목록에서 지웠습니다 — 화면은 그대로 유지되고 다음 TAKE·화면 비우기로 바뀝니다");
    else toast("송출 중이던 장면을 목록에서 지웠습니다 — PGM을 비웠습니다");
  }
}
function applyScene(scene){
  if(!scene)return;
  const prevApplying=state.applyingScene;
  state.applyingScene=true;
  try{
    if(scene.type==="news"){
      state.newsTpl=scene.tpl||"lower";
      renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
      const fields=Object.assign({},NEWS_DEFAULTS,scene.fields||{});
      applyFields(fields,true);
      // v1.6.4: 빈 페이지(blank) 등 장면 tpl을 자막 모양 선택값에도 정확히 반영
      if($("nShape")&&[...$("nShape").options].some(o=>o.value===state.newsTpl)&&document.activeElement!==$("nShape"))$("nShape").value=state.newsTpl;
      if(typeof updateNewsLogoPreview==="function")updateNewsLogoPreview();
    }else if(scene.type==="fun"){
      state.funTpl=scene.tpl;
      renderTplButtons("funTpl",FUN_TEMPLATES,scene.tpl);
      if(typeof renderFunPack==="function")renderFunPack(scene.tpl);
      const fields=Object.assign({},FUN_DEFAULTS,scene.fields||{});
      applyFields(fields,true);
    }else if(scene.type==="scroll"){
      state.scrollTpl=scene.tpl||"scroll_lower";
      renderTplButtons("scrollTpl",SCROLL_TEMPLATES,state.scrollTpl);
      const fields=Object.assign({},scrollFieldsFromTemplate(scrollTemplate(scene.tpl)),scene.fields||{});
      applyFields(fields,true);
    }else if(scene.type==="thumb"){
      state.thumb.pos=scene.tpl;
      document.querySelectorAll("#tPos button").forEach(x=>x.classList.toggle("on",x.dataset.pos===scene.tpl));
      applyFields(Object.assign({},THUMB_DEFAULTS,scene.fields||{}),true);
    }
    if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  }finally{state.applyingScene=prevApplying;}
}
function editScene(i){
  const scene=state.scenes[i];if(!scene)return;
  setCgCursor(i);state.editingScene=-1;applyScene(scene);
  state.editingScene=i;state.quickLoaded=i;
  if(!(Array.isArray(scene.elements)&&scene.elements.some(e=>e&&e.id===state.selEl)))state.selEl=null;
  state.prodEditing={index:i,type:scene.type};
  const tab=scene.type==="scroll"?"scroll":scene.type==="fun"?"fun":scene.type==="thumb"?"thumb":"news";
  const tb=document.querySelector('#tabs button[data-page="'+tab+'"]');
  if(tb)tb.click();
  if(typeof syncElementInspector==="function"&&(scene.type==="news"||scene.type==="fun"))syncElementInspector(scene.type);
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  if(typeof updateNewsLogoPreview==="function")updateNewsLogoPreview();
  renderScenes();drawCgPvw(true);
  toast((i+1)+"번 장면을 제작 탭에서 편집 중 — 고치면 자동 저장됩니다");
}
function addScene(type){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  const scene=snapshotScene(type,{includeDraft:true});
  scene.id=newSceneId();
  state.scenes.push(scene);
  ensureSceneIds(state.scenes);
  const i=state.scenes.length-1;
  state.editingScene=-1;                // v1.6.4: 새 페이지의 요소를 편집하도록 제작 목록과 연결
  state.prodEditing={index:i,type};
  state.quickLoaded=-1;state.selEl=null;
  setCgCursor(i);setCgPreview(i);
  persistScenes();renderScenes();renderProdLists();drawCgPvw(true);
  if(typeof syncElementInspector==="function")syncElementInspector(type);
  toast("📡 방송송출 "+(i+1)+"번 페이지로 추가했습니다 — 계속 다음 자막을 만들어 넘기세요");
}
/* v1.6.4: 템플릿 없이 빈 캔버스 페이지 추가 — 바로 텍스트·도형·이미지로 디자인 */
function addBlankScene(type){
  type=type==="fun"?"fun":"news";
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  let fields;
  if(type==="news"){
    fields=Object.assign({},NEWS_DEFAULTS,{nLabel:"",nTitle:"",nSub:"",nName:"",nRole:"",nTrans:true,nPhoto:false});
  }else{
    fields=Object.assign({},FUN_DEFAULTS,{fText:"",fPhoto:false});
  }
  const scene={id:newSceneId(),type,tpl:type==="news"?"blank":(state.funTpl||"runningman"),fields,elements:[]};
  state.scenes.push(scene);
  ensureSceneIds(state.scenes);
  const i=state.scenes.length-1;
  state.editingScene=-1;state.quickLoaded=-1;state.prodEditing={index:i,type};state.selEl=null;
  setCgCursor(i);setCgPreview(i);
  applyScene(scene);
  persistScenes();renderScenes();renderProdLists();drawCgPvw(true);
  if(typeof drawAll==="function")drawAll();
  if(typeof syncElementInspector==="function")syncElementInspector(type);
  toast("📄 빈 페이지를 "+(i+1)+"번으로 추가했습니다 — 오른쪽 [＋ 텍스트/사각형/이미지]로 꾸미세요");
}
function clearListDragMarks(){
  document.querySelectorAll(".drag-insert-before,.drag-insert-after,.dragging").forEach(el=>el.classList.remove("drag-insert-before","drag-insert-after","dragging"));
}
function renderSceneCanvas(scene,now,out){
  const def=SCENE_DEFS[scene.type];
  const rf=sceneFieldsForRender(scene);
  let cw=def.w,ch=def.h;
  if(scene.type==="thumb"){const rr=(typeof thumbRatio==="function")?thumbRatio(rf&&rf.tRatio):null;if(rr){cw=rr.w;ch=rr.h;}}
  const c=out||mkCanvas(cw,ch);
  /* v1.8.4: out 캔버스를 주면 새로 만들지 않고 그 위에 다시 그린다(스크롤 미리보기 rAF 핫패스) */
  if(out){const xo=c.getContext("2d");xo.setTransform(1,0,0,1,0,0);xo.globalAlpha=1;xo.clearRect(0,0,cw,ch);}
  /* v1.7.0: 장면 데이터 객체에서 직접 그린다 — 예전엔 applyScene(scene)으로 편집 입력칸에 값을 적었다가
     snapshotAll/restoreAll 로 되돌려, 백그라운드 composeBroadcast/썸네일 갱신 때 사용자가 입력 중인
     입력칸의 커서가 끝으로 튀었다. 이제 DOM 편집 입력칸을 읽지도 쓰지도 않는다. */
  const prevOverride=state._renderElsOverride;
  const prevSpans=state._renderSpansOverride;
  const prevFields=(typeof window!=="undefined")?window.__lcgRenderFields:null;
  const prevTpl=(typeof window!=="undefined")?window.__lcgRenderTpl:null;
  state._renderElsOverride=sceneEls(scene);   // 이 장면 자신의 디자인 요소만 그린다 (선택 상자·세이프가드 없음)
  state._renderSpansOverride=(scene&&scene.spans&&typeof scene.spans==="object")?scene.spans:{};
  if(typeof window!=="undefined"){
    window.__lcgRenderFields=rf;
    window.__lcgRenderTpl=(scene&&scene.tpl!=null)?String(scene.tpl):null;
  }
  try{
    if(scene.type==="news")drawNews(c,true);
    else if(scene.type==="fun")drawFun(c,true);
    else if(scene.type==="scroll")drawScrollScene(c,now,{sceneId:scene.id,fields:scene.fields||{}});
    else drawThumb(c);
  }finally{
    state._renderElsOverride=prevOverride;state._renderSpansOverride=prevSpans;
    if(typeof window!=="undefined"){window.__lcgRenderFields=prevFields;window.__lcgRenderTpl=prevTpl;}
  }
  return c;
}
function renderSceneFinal(scene,now,out){
  const c=out||mkCanvas(1920,1080),x=c.getContext("2d");
  /* v1.7.0: renderSceneCanvas 가 DOM을 건드리지 않으므로 snapshotAll/restoreAll 을 뺐다 */
  const base=renderSceneCanvas(scene,now,out?scrollScratchCanvas("base"):undefined);
  const L=sceneLayout(scene);
  if(out){x.setTransform(1,0,0,1,0,0);x.globalAlpha=1;x.clearRect(0,0,1920,1080);}
  x.save();x.translate(960+L.dx,540+L.dy);x.scale(L.scale,L.scale);
  x.drawImage(base,-960,-540,1920,1080);
  x.restore();
  return c;
}
/* v1.8.4: 미리보기 rAF·송출 페이서용 1920×1080 스크래치 캔버스 — 스크롤 장면 프레임을 만들 때마다
   캔버스 3장(각 8MB)을 새로 할당하지 않는다. 결과 캔버스는 호출한 그 자리에서 바로 화면·전송으로 복사해 쓴다. */
const _scrollScratch={base:null,out:null,out2:null};
function scrollScratchCanvas(which){
  let c=_scrollScratch[which];
  if(!c){c=document.createElement("canvas");c.width=1920;c.height=1080;_scrollScratch[which]=c;}
  return c;
}
async function exportScenes(each){
  if(!state.scenes.length){toast("내보낼 장면이 없습니다");return;}
  const fmt=$("sceneFmt").value,ext=fmt==="jpeg"?"jpg":fmt;
  const keep={editing:state.editingScene};
  const files=[];
  try{
    for(let i=0;i<state.scenes.length;i++){
      const scene=state.scenes[i];
      const pct=(i+1)/state.scenes.length;
      const bar=$("sceneProg");bar.style.display="block";
      bar.firstElementChild.style.width=Math.round(pct*100)+"%";
      $("sceneStatus").textContent="내보내는 중… "+(i+1)+" / "+state.scenes.length;
      let c=renderSceneCanvas(scene);
      if(fmt==="jpeg"&&scene.type!=="thumb")c=composite(c,"#ffffff");
      const name=String(i+1).padStart(3,"0")+"_"+SCENE_DEFS[scene.type].label+"."+ext;
      if(each){
        download(await canvasBlob(c,fmt),name);
        await new Promise(r=>setTimeout(r,400));
      }else{
        files.push({name,data:new Uint8Array(await (await canvasBlob(c,fmt)).arrayBuffer())});
      }
    }
    if(!each)download(makeZip(files),"장면_"+state.scenes.length+"장.zip");
    $("sceneStatus").textContent="전부 내보냈습니다 ("+state.scenes.length+"장)";
    toast("장면 "+state.scenes.length+"장 내보내기 완료");
  }finally{
    state.editingScene=keep.editing;drawAll();renderScenes();drawCgPvw(true);
    setTimeout(()=>{$("sceneProg").style.display="none";},800);
  }
}
function renderCgScenes(){
  const pv=pvwScene();
  const pvw=$("cgPvwName"),pgm=$("cgPgmName");
  if(pvw)pvw.textContent=pv?(state.cgPreview+1)+"번 · "+sceneTitle(pv):"장면 없음";
  if(pgm){
    const pg=pgmScene();
    pgm.textContent=pg?(state.cgPgm>=0?(state.cgPgm+1)+"번 · "+sceneTitle(pg):"송출 유지 · "+sceneTitle(pg)):"없음";
  }
}
/* PGM을 안전하게 합성한다. 예외가 나면 null을 돌려주고 마지막 정상 화면을 유지한다. */
function composeBroadcastSafe(scene,now,opts){
  try{return opts?composeBroadcastOpts(scene,now,opts):composeBroadcast(scene,now);}
  catch(err){state.cgLastError=String(err&&err.message||err);return null;}
}
function composeBroadcast(scene,now){return composeBroadcastOpts(scene,now,null);}
function composeBroadcastOpts(scene,now,opts){
  /* v1.8.4: opts.scratch && 스크롤 장면 — 스크래치 캔버스에 바로 그려 캔버스 할당 비용을 없앤다
     ("pvw" 면 PVW 전용 out2, 그 외 true 면 PGM 용 out — PVW·PGM 이 같은 장면이어도 서로 덮지 않는다) */
  const scratch=!!(opts&&opts.scratch)&&scene&&scene.type==="scroll";
  const c=scratch?scrollScratchCanvas(opts.scratch==="pvw"?"out2":"out"):mkCanvas(1920,1080),x=c.getContext("2d");
  const t=now==null?Date.now():now;   // 라이브 스크롤·시계는 지금 시각으로 그린다
  if(scratch){
    x.setTransform(1,0,0,1,0,0);x.globalAlpha=1;x.clearRect(0,0,1920,1080);
    const base=renderSceneCanvas(scene,t,scrollScratchCanvas("base"));
    const L=sceneLayout(scene);
    x.save();x.translate(960+L.dx,540+L.dy);x.scale(L.scale,L.scale);
    x.drawImage(base,-960,-540,1920,1080);
    x.restore();
  }else if(scene){x.drawImage(renderSceneFinal(scene,t),0,0);}
  drawBroadcastOverlay(x,1920,1080,t);
  return c;
}
function isPageOn(name){const p=$("page-"+name);return !!(p&&p.classList.contains("on"));}
/* ---------- 가운데 PVW / PGM 모니터 (송출 중심) · 선택·드래그 ---------- */
function getSelName(scene){
  if(state.sel==="clock")return "시계 레이어";
  if(state.sel==="weather")return "날씨 레이어";
  if(!scene)return "선택 없음";
  const d=SCENE_DEFS[scene.type];
  return (scene.type==="scroll"?"스크롤 띠자막":d.label+" 자막");
}
function getSelBBox(scene){
  if(state.sel==="clock"){
    if(!$("ovClockOn").checked)return null;
    const r=getOverlayRect("clock",1920,1080);return {x:r.x,y:r.y,w:r.w,h:r.h};
  }
  if(state.sel==="weather"){
    if(!$("ovWeatherOn")||!$("ovWeatherOn").checked)return null;
    const r=getOverlayRect("weather",1920,1080);return {x:r.x,y:r.y,w:r.w,h:r.h};
  }
  if(!scene)return null;
  const L=sceneLayout(scene);
  return {x:L.dx-960*(L.scale-1),y:L.dy-540*(L.scale-1),w:1920*L.scale,h:1080*L.scale};
}
function drawStudioBg(x){
  // v1.6.4: 송출 화면과 같은 검정(#000) 모니터 배경. 매 프레임 clearRect + 검정 채우기.
  x.save();
  x.setTransform(1,0,0,1,0,0);
  x.globalAlpha=1;
  x.clearRect(0,0,1920,1080);
  x.fillStyle="#000";x.fillRect(0,0,1920,1080);
  x.strokeStyle="rgba(120,160,210,.07)";x.lineWidth=2;
  for(let gx=240;gx<1920;gx+=240){x.beginPath();x.moveTo(gx,0);x.lineTo(gx,1080);x.stroke();}
  for(let gy=270;gy<1080;gy+=270){x.beginPath();x.moveTo(0,gy);x.lineTo(1920,gy);x.stroke();}
  x.restore();
}
function drawPvwSelection(x,scene){
  if(state.selEl&&scene&&sceneEls(scene).some(e=>e&&e.id===state.selEl))return;  // 요소 선택 중이면 요소 상자만
  const bb=getSelBBox(scene);if(!bb)return;
  x.save();
  x.strokeStyle="rgba(0,0,0,.55)";x.lineWidth=10;x.setLineDash([]);x.strokeRect(bb.x,bb.y,bb.w,bb.h);
  x.strokeStyle="#3ec6ff";x.lineWidth=5;x.setLineDash([18,10]);x.strokeRect(bb.x,bb.y,bb.w,bb.h);
  x.setLineDash([]);
  const hs=34,hx=bb.x+bb.w-hs/2,hy=bb.y+bb.h-hs/2;
  x.fillStyle="#3ec6ff";x.fillRect(hx,hy,hs,hs);
  x.strokeStyle="#06121f";x.lineWidth=3;x.strokeRect(hx,hy,hs,hs);
  const label=state.sel==="clock"?getSelName(scene)+" · 시간/날짜 글자 끌어 이동 · 휠 크기 · 모서리 박스":getSelName(scene)+" · 끌어 이동 / 모서리 크기";
  x.font=`900 26px ${fontFamily("Pretendard")}`;
  const tw=x.measureText(label).width+28;
  const lx=Math.max(6,Math.min(1920-tw-6,bb.x));const ly=Math.max(6,bb.y-44);
  x.fillStyle="rgba(7,16,28,.88)";rr(x,lx,ly,tw,34,7);x.fill();
  x.fillStyle="#7fd0ff";x.textAlign="left";x.textBaseline="middle";x.fillText(label,lx+14,ly+18);
  x.restore();
}
function updateCenterSel(){
  const el=$("centerSel");if(!el)return;
  const scene=state.scenes[state.cgCursor||0];
  el.textContent="선택: "+getSelName(scene);
  const an=$("attrSelName");if(an)an.textContent=getSelName(scene);
}
function drawCgPgm(){return drawCgPgmWith(false);}
function drawCgPgmWith(fast){
  const cv=$("cvCgPgm");if(!cv)return;
  const scene=pgmScene();
  const x=cv.getContext("2d");
  if(cv.width!==1920)cv.width=1920;if(cv.height!==1080)cv.height=1080;
  // v1.6.4: PGM 도 매 프레임 clearRect + 검정 배경으로 완전히 새로 그린다 (잔상·중복 표시 0)
  drawStudioBg(x);
  if(!scene){
    state.cgPgmLast=null;state.cgPgmLastId=null;
    x.fillStyle="#6d7f95";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";x.textBaseline="middle";
    x.fillText("PGM 없음 — TAKE를 누르면 여기로 나갑니다",960,540);
    try{drawBroadcastOverlay(x,1920,1080);}catch(err){state.cgLastError=String(err&&err.message||err);}
    try{drawPvwSelection(x,null);}catch(err){}
    try{drawElementSelection(x,[],sceneLayout(null),1920,1080);}catch(err){}
    drawSafeAreaGuide(x,1920,1080);
    return;
  }
  // v1.6.3: 합성 중 예외가 나도 PGM 화면을 비우지 않는다 — 마지막 정상 프레임 유지
  const frame=composeBroadcastSafe(scene,undefined,fast?{scratch:true}:undefined);
  if(frame){
    state.cgPgmLast=frame;
    /* v1.8.4: 방금 합성한 PGM 프레임을 자체 엔진 송출 페이서(cgFramePump)가 다시 합성 없이 바로 쓴다 */
    state.cgPgmLastAt=performance.now();state.cgPgmLastId=scene.id;
    state.cgPgmLastSeq=(+state.cgPgmLastSeq||0)+1;
    x.drawImage(frame,0,0);
  }else if(state.cgPgmLast){
    x.drawImage(state.cgPgmLast,0,0);
  }else{
    x.fillStyle="#ffb3b3";x.font="700 40px "+fontFamily("Pretendard");x.textAlign="center";x.textBaseline="middle";
    x.fillText("PGM 화면을 그리지 못했습니다 — 잠시 같은 화면을 유지합니다",960,540);
  }
  try{drawPvwSelection(x,scene);}catch(err){}
  try{drawElementSelection(x,sceneEls(scene),sceneLayout(scene),1920,1080);}catch(err){}
  drawSafeAreaGuide(x,1920,1080);
}
function drawCgPvw(light,fast){
  const scene=pvwScene(),cv=$("cvCgPvw");if(!cv)return;
  const x=cv.getContext("2d");
  if(cv.width!==1920)cv.width=1920;if(cv.height!==1080)cv.height=1080;
  drawStudioBg(x);
  if(!scene){
    state.cgPvwLast=null;
    x.fillStyle="#6d7f95";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";x.textBaseline="middle";
    x.fillText("뉴스자막·예능자막 탭에서 템플릿을 고르고 [방송송출 목록에 추가]하세요",960,540);
  }else{
    /* v1.8.4: rAF 미리보기 루프(fast)에서 스크롤 장면은 스크래치 캔버스에 바로 합성한다 */
    const frame=composeBroadcastSafe(scene,undefined,fast?{scratch:"pvw"}:undefined);    if(frame){state.cgPvwLast=frame;x.drawImage(frame,0,0);}
    else if(state.cgPvwLast)x.drawImage(state.cgPvwLast,0,0);
  }
  try{drawPvwSelection(x,scene);}catch(err){state.cgLastError=String(err&&err.message||err);}
  try{drawElementSelection(x,scene?sceneEls(scene):[],sceneLayout(scene),1920,1080);}catch(err){}
  drawSafeAreaGuide(x,1920,1080);
  if(fast)drawCgPgmWith(true);else drawCgPgm();
  if(!light)drawAll();
  renderCgScenes();
  updateCenterSel();
}
/* PVW · PGM 모니터에서 직접 드래그: 자막 요소 · 시계 · 로고 위치 이동 / 모서리 핸들로 크기 조절
   v1.6.4: 방송송출 PVW 와 PGM 두 작업창 모두에서 요소를 선택·이동·크기 조절하고 즉시 동기화한다. */
function focusFromPvw(){
  if(state.sel==="clock"||state.sel==="weather")return false;
  const ok=focusQuickMain();
  if(ok)toast("급한 수정 입력칸으로 이동했습니다 — 바로 타이핑해 고치세요");
  return ok;
}
function attachCgPointer(cv,role){
  if(!cv)return;
  let drag=null;
  const MIN={clock:{w:140,h:56},logo:{w:48,h:24},weather:{w:180,h:56}};
  const isPvw=role==="pvw";
  function pt(e){const r=cv.getBoundingClientRect();return {x:(e.clientX-r.left)*1920/Math.max(1,r.width),y:(e.clientY-r.top)*1080/Math.max(1,r.height)};}
  function targetScene(){return isPvw?state.scenes[state.cgPreview]:pgmScene();}
  function hitOverlay(p){
    const ck=$("ovClockOn").checked?getOverlayRect("clock",1920,1080):null;
    const wm=($("ovWeatherOn")&&$("ovWeatherOn").checked)?getOverlayRect("weather",1920,1080):null;
    if(ck&&p.x>=ck.x&&p.x<=ck.x+ck.w&&p.y>=ck.y&&p.y<=ck.y+ck.h)return "clock";
    if(wm&&p.x>=wm.x&&p.x<=wm.x+wm.w&&p.y>=wm.y&&p.y<=wm.y+wm.h)return "weather";
    return null;
  }
  function refreshFromCanvas(){
    drawCgPvw(true);
    if(state.cgRunning&&!state.cgBusy&&performance.now()>=state.cgFadeUntil){
      const pg=pgmScene();
      if(pg){try{sendCgFrame(composeBroadcast(pg),0,pg.type).then(cgStatusText).catch(()=>{});}catch(err){state.cgLastError=String(err&&err.message||err);}}
    }
  }
  function syncElUI(scene){
    if(typeof syncElementInspector==="function"&&scene&&(scene.type==="news"||scene.type==="fun"))syncElementInspector(scene.type);
  }
  cv.addEventListener("pointerdown",e=>{
    if(!$("page-broadcast").classList.contains("on"))return;
    if(e.button!==undefined&&e.button!==0)return;
    const scene=targetScene();
    const p=pt(e);
    const L=scene?sceneLayout(scene):{dx:0,dy:0,scale:1};
    const els=scene?sceneEls(scene):[];
    const q=canvasToSceneXY(p.x,p.y,L,1920,1080);
    // 1) 선택한 요소의 모서리 핸들 → 크기 조절
    const sel=els.find(x=>x&&x.id===state.selEl);
    if(sel){
      const hr=sceneToCanvasXY(sel.x+sel.w,sel.y+sel.h,L,1920,1080);
      if(Math.abs(p.x-hr.x)<46&&Math.abs(p.y-hr.y)<46){
        drag={mode:"el-resize",role,el:sel,startQ:q,orig:{x:sel.x,y:sel.y,w:sel.w,h:sel.h},moved:false,cx:e.clientX,cy:e.clientY};
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        cv.style.cursor="grabbing";
        e.preventDefault();return;
      }
    }
    // 2) 요소 클릭 → 선택 + 이동
    const hit=elementAt(els,q.x,q.y);
    if(hit){
      state.sel="cg";state.selEl=hit.id;
      drag={mode:"el-move",role,el:hit,startQ:q,orig:{x:hit.x,y:hit.y},moved:false,cx:e.clientX,cy:e.clientY};
      try{cv.setPointerCapture(e.pointerId);}catch(err){}
      cv.style.cursor="grabbing";
      syncElUI(scene);
      if(typeof updateAttrPanel==="function")updateAttrPanel();
      drawCgPvw(true);
      e.preventDefault();return;
    }
    // 2.5) 싱크자막 이름·직함 박스 직접 드래그 (뉴스 씬)
    if(scene&&scene.type==="news"&&(scene.fields||{}).nShape==="sync"&&syncNameHit(scene.fields,q)){
      state.sel="cg";state.selEl=null;
      drag={mode:"sync-name",role,sceneId:scene.id,startQ:q,orig:{dx:+scene.fields.nNameDx||0,dy:+scene.fields.nNameDy||0},moved:false,cx:e.clientX,cy:e.clientY};
      try{cv.setPointerCapture(e.pointerId);}catch(err){}
      cv.style.cursor="grabbing";
      syncElUI(scene);
      if(typeof updateAttrPanel==="function")updateAttrPanel();
      drawCgPvw(true);
      e.preventDefault();return;
    }
    // 3) 시계 · 로고 · 날씨 레이어 (모서리 핸들 = 박스 크기, 시계 글자 행 = 시간/날짜 개별 이동)
    const ov=hitOverlay(p);
    if(ov){
      state.sel=ov;state.selEl=null;
      const cur=getOverlayRect(ov,1920,1080);
      const cornerHit=Math.abs(p.x-(cur.x+cur.w))<52&&Math.abs(p.y-(cur.y+cur.h))<52;
      if(cornerHit){
        drag={mode:"resize",sel:ov,role,start:p,orig:Object.assign({},cur),moved:false,cx:e.clientX,cy:e.clientY};
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        cv.style.cursor="nwse-resize";
        if(typeof updateAttrPanel==="function")updateAttrPanel();
        drawCgPvw(true);
        e.preventDefault();return;
      }
      if(ov==="clock"&&$("ovClockOn").checked){
        const rr=hitClockRow(cur,p,Date.now());
        if(rr){
          const dxId=rr==="time"?"ovClockTimeDx":"ovClockDateDx",dyId=rr==="time"?"ovClockTimeDy":"ovClockDateDy";
          drag={mode:"clock-row",rowRole:rr,sel:ov,role,start:p,orig:{dx:+($(dxId)&&$(dxId).value)||0,dy:+($(dyId)&&$(dyId).value)||0},moved:false,cx:e.clientX,cy:e.clientY};
          try{cv.setPointerCapture(e.pointerId);}catch(err){}
          cv.style.cursor="move";
          if(typeof updateAttrPanel==="function")updateAttrPanel();
          drawCgPvw(true);
          e.preventDefault();return;
        }
      }
      drag={mode:"move",sel:ov,role,start:p,orig:Object.assign({},cur),moved:false,cx:e.clientX,cy:e.clientY};
      try{cv.setPointerCapture(e.pointerId);}catch(err){}
      cv.style.cursor="grabbing";
      if(typeof updateAttrPanel==="function")updateAttrPanel();
      drawCgPvw(true);
      e.preventDefault();return;
    }
    if(!isPvw){
      // PGM 빈 곳: 요소 선택만 해제
      if(state.selEl){state.selEl=null;syncElUI(scene);drawCgPvw(true);}
      return;
    }
    // 4) PVW: 자막 전체 이동/크기 (기존 동작)
    if(state.selEl){state.selEl=null;syncElUI(scene);}
    if(!scene){
      drag={mode:"none",start:p,moved:false,cx:e.clientX,cy:e.clientY};
      e.preventDefault();return;
    }
    const bb=getSelBBox(scene);
    if(bb&&Math.abs(p.x-(bb.x+bb.w))<52&&Math.abs(p.y-(bb.y+bb.h))<52){
      drag={mode:"resize",sel:state.sel,start:p,orig:Object.assign({},bb),moved:false,cx:e.clientX,cy:e.clientY};
    }else{
      state.sel="cg";
      const lay=sceneLayout(scene);
      drag={mode:"move",sel:"cg",start:p,orig:{dx:lay.dx,dy:lay.dy},moved:false,cx:e.clientX,cy:e.clientY};
    }
    try{cv.setPointerCapture(e.pointerId);}catch(err){}
    cv.style.cursor="grabbing";
    if(typeof updateAttrPanel==="function")updateAttrPanel();
    drawCgPvw(true);
    e.preventDefault();
  });
  function onMove(e){
    if(!drag)return;
    if(Math.abs(e.clientX-drag.cx)+Math.abs(e.clientY-drag.cy)>4)drag.moved=true;
    const p=pt(e);
    const scene=targetScene();
    if(drag.mode==="sync-name"){
      const sc=(scene&&scene.id===drag.sceneId)?scene:targetScene();
      if(sc){
        const L=sceneLayout(sc),q=canvasToSceneXY(p.x,p.y,L,1920,1080);
        const nx=Math.round(Math.max(-1000,Math.min(1000,drag.orig.dx+(q.x-drag.startQ.x))));
        const ny=Math.round(Math.max(-1000,Math.min(1000,drag.orig.dy+(q.y-drag.startQ.y))));
        sc.fields=Object.assign({},sc.fields||{},{nNameDx:String(nx),nNameDy:String(ny)});
        persistScenes();
        const loaded=sc===state.scenes[state.editingScene]||sc===state.scenes[state.quickLoaded];
        if(loaded){if($("nNameDx"))$("nNameDx").value=nx;if($("nNameDy"))$("nNameDy").value=ny;}
      }
      refreshFromCanvas();
      e.preventDefault();return;
    }
    if(drag.mode==="clock-row"){
      const cur=getOverlayRect("clock",1920,1080);
      const sx=300/Math.max(1,cur.w),sy=120/Math.max(1,cur.h);
      const ids=drag.rowRole==="time"?["ovClockTimeDx","ovClockTimeDy"]:["ovClockDateDx","ovClockDateDy"];
      const ndx=Math.round(Math.max(-300,Math.min(300,drag.orig.dx+(p.x-drag.start.x)*sx)));
      const ndy=Math.round(Math.max(-300,Math.min(300,drag.orig.dy+(p.y-drag.start.y)*sy)));
      if($(ids[0]))$(ids[0]).value=ndx;
      if($(ids[1]))$(ids[1]).value=ndy;
      saveOverlay();
      if(typeof updateAttrPanel==="function")updateAttrPanel();
      refreshFromCanvas();
      e.preventDefault();return;
    }
    if(drag.mode==="el-move"||drag.mode==="el-resize"){
      const el=drag.el;const L=scene?sceneLayout(scene):{dx:0,dy:0,scale:1};
      const q=canvasToSceneXY(p.x,p.y,L,1920,1080);
      if(drag.mode==="el-move"){
        el.x=Math.round(Math.max(-el.w+40,Math.min(1920-40,drag.orig.x+(q.x-drag.startQ.x))));
        el.y=Math.round(Math.max(-el.h+30,Math.min(1080-30,drag.orig.y+(q.y-drag.startQ.y))));
      }else{
        el.w=Math.max(24,Math.round(drag.orig.w+(q.x-drag.startQ.x)));
        el.h=Math.max(16,Math.round(drag.orig.h+(q.y-drag.startQ.y)));
      }
      if(scene)persistScenes();
      syncElUI(scene);
      refreshFromCanvas();
      e.preventDefault();return;
    }
    if(drag.sel==="cg"){
      if(!scene)return;
      if(isPvw){
        if(drag.mode==="move"){
          setSceneLayout(scene,{dx:Math.max(-1600,Math.min(1600,drag.orig.dx+(p.x-drag.start.x))),
            dy:Math.max(-900,Math.min(900,drag.orig.dy+(p.y-drag.start.y)))});
        }else{
          const newW=Math.max(240,p.x-drag.orig.x);
          const ns=Math.max(0.3,Math.min(2.5,newW/1920));
          setSceneLayout(scene,{dx:drag.orig.x+960*(ns-1),scale:ns});
        }
        persistScenes();
      }
    }else{
      const kind=drag.sel;
      const cur=getOverlayRect(kind,1920,1080);
      const mm=MIN[kind];
      if(drag.mode==="move"){
        setOverlayRect(kind,{x:Math.max(-cur.w+80,Math.min(1920-80,drag.orig.x+(p.x-drag.start.x))),
          y:Math.max(0,Math.min(1080-30,drag.orig.y+(p.y-drag.start.y))),w:cur.w,h:cur.h});
      }else{
        setOverlayRect(kind,{x:drag.orig.x,y:drag.orig.y,
          w:Math.max(mm.w,Math.min(1920-drag.orig.x,p.x-drag.orig.x)),
          h:Math.max(mm.h,Math.min(1080-drag.orig.y,p.y-drag.orig.y))});
      }
    }
    if(typeof updateAttrPanel==="function")updateAttrPanel();
    refreshFromCanvas();
    e.preventDefault();
  }
  function endDrag(e){
    if(!drag)return;
    const d=drag;drag=null;cv.style.cursor="grab";
    const scene=targetScene();
    if(d.moved){
      if(d.mode==="clock-row"){
        saveOverlay();
        toast((d.rowRole==="time"?"시간":"날짜")+" 위치를 저장했습니다 (자동 저장)");
      }else if(d.mode==="sync-name"){
        persistScenes();
        if(typeof renderScenes==="function")renderScenes();
        toast("이름·직함 위치를 저장했습니다");
      }else if(d.mode==="el-move"||d.mode==="el-resize"){
        if(typeof scheduleThumbRefresh==="function")scheduleThumbRefresh();
        toast(d.mode==="el-move"?"요소 위치를 저장했습니다":"요소 크기를 저장했습니다");
      }else if(isPvw&&d.sel==="cg"&&scene){
        persistScenes();
        if(typeof renderScenes==="function")renderScenes();
      }
      refreshFromCanvas();
    }else if(isPvw&&d.mode==="move"&&d.sel==="cg"){
      focusFromPvw();
    }
  }
  window.addEventListener("pointermove",onMove);
  window.addEventListener("pointerup",endDrag);
  window.addEventListener("pointercancel",endDrag);
  cv.addEventListener("wheel",e=>{
    if(!$("page-broadcast").classList.contains("on"))return;
    if(!$("ovClockOn").checked)return;
    const p=pt(e),ck=getOverlayRect("clock",1920,1080);
    if(p.x<ck.x||p.x>ck.x+ck.w||p.y<ck.y||p.y>ck.y+ck.h)return;
    const rr=hitClockRow(ck,p,Date.now());
    if(!rr)return;
    e.preventDefault();
    const dir=e.deltaY<0?1:-1,step=e.shiftKey?5:2;
    if(rr==="time"){
      const el=$("ovClockSize");if(!el)return;
      el.value=Math.max(14,Math.min(120,Math.round((+el.value||54)+dir*step)));
    }else{
      const el=$("ovClockDateSize");if(!el)return;
      let cur=+el.value||0;
      if(!cur){const pl=clockPlanForDesign(clockDesign(),Date.now()).plan,row=pl.rows.find(r=>r.role==="date");cur=Math.round(row?row.fontSize:26);}
      el.value=Math.max(8,Math.min(120,cur+dir*step));
    }
    state.sel="clock";
    saveOverlay();
    if(typeof updateAttrPanel==="function")updateAttrPanel();
    refreshFromCanvas();
    toast((rr==="time"?"시간":"날짜")+" 크기 "+($(rr==="time"?"ovClockSize":"ovClockDateSize").value)+"px — 자동 저장");
  },{passive:false});
  cv.addEventListener("dblclick",e=>{
    if(!$("page-broadcast").classList.contains("on"))return;
    if(!isPvw)return;
    if(state.sel==="clock"||state.sel==="weather")return;
    e.preventDefault();
    if(typeof openInlineFromCanvas==="function"&&openInlineFromCanvas(cv,"cgpvw",e))return;
    focusFromPvw();
  });
}
function cgPostTimeoutMs(path){return CG_POST_SHORT_PATHS[String(path||"").split("?")[0]]?CG_POST_SHORT_TIMEOUT_MS:CG_POST_TIMEOUT_MS;}
function fetchJsonWithTimeout(url,opts,ms){
  const ctrl=typeof AbortController==="function"?new AbortController():null;
  let timer=0;
  const run=(async()=>{
    const r=await fetch(url,Object.assign({},opts||{},ctrl?{signal:ctrl.signal}:{}));
    return await r.json();
  })();
  const timeout=new Promise(resolve=>{timer=setTimeout(()=>{try{if(ctrl)ctrl.abort();}catch(e){}resolve({ok:false,error:"timeout"});},Math.max(1,+ms||CG_POST_TIMEOUT_MS));});
  return Promise.race([run,timeout]).then(v=>{clearTimeout(timer);return v;},err=>{clearTimeout(timer);throw err;});
}
function frameHeaders(){return {"Content-Type":"application/octet-stream","X-Frame-Client":FRAME_CLIENT,"X-Frame-Seq":String(++frameSeq)};}
async function cgPost(path,body,timeoutMs){
  /* v1.8.3: 비우기 요청에 지금까지 만든 마지막 sync 순번(sync_seq)을 실어 보낸다 —
     서버 엔진이 이 순번 이하의 낡은 스냅샷을 무시하도록 기준선을 올린다. */
  if(/\/clear$/.test(path))body=Object.assign({},body,{client:FRAME_CLIENT,seq:++frameSeq,sync_seq:+_engineSyncSeq||0});
  const ms=timeoutMs==null?cgPostTimeoutMs(path):timeoutMs;
  try{
    return await fetchJsonWithTimeout(path,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify(body||{})},ms);
  }catch(err){
    if(String((err&&err.name)||"")==="AbortError")return {ok:false,error:"timeout"};
    throw err;
  }
}
function cgStatusText(d){
  if(!d)return;
  /* v1.8.2: casparcg_active 가 오면 송출 엔진 모드 기억 — CasparCG 는 로고 레이어(30)에 스크롤을 합성하지 않는다 */
  if("casparcg_active" in d)state.engineMode=d.casparcg_active?"casparcg":"native";
  const wasRunning=state.cgWasRunning;
  state.cgRunning=!!d.running;
  state.cgWasRunning=!!d.running;
  const err=String(d.last_error||d.error||"").trim();
  if(err)state.cgLastError=err;
  if(d.running)state.cgLastError="";
  const lamp=$("cgOnAir");
  if(lamp){lamp.textContent=d.running?"● ON AIR 송출 중":"송출 꺼짐";
    lamp.classList.toggle("live",!!d.running);}
  const pill=$("dlPill");
  if(pill){
    pill.classList.toggle("live",!!d.running);
    /* v1.8.1: CasparCG 모드(running=true · casparcg_active)면 DeckLink 대신 CasparCG 로 표시 */
    pill.innerHTML=d.running?(d.casparcg_active?"CasparCG <b>ON AIR</b>":"DeckLink <b>ON AIR</b>"):"DeckLink <b>OFF</b>";
    pill.title=d.running
      ?("Fill="+(d.fill||"")+" / Key="+(d.key||"")+" / "+(d.format||"")+(d.frames!=null?" · "+d.frames+"프레임":""))
      :("DeckLink Fill/Key 출력 꺼짐"+(err?" · 오류: "+err:""));
  }
  const st=$("cgStatus");
  if(st)st.textContent=d.running
    ?"● 송출 중 · Fill="+d.fill+" / Key="+d.key+" / "+d.format+" · "+d.frames+"프레임"+(err?" · 경고: "+err:"")
    :(wasRunning&&err?"● 송출 중단됨 · "+err:"송출 꺼짐"+(err?" · "+err:""));
  if(wasRunning&&!d.running&&err){
    try{toast("송출이 중단되었습니다 — "+err);}catch(e){}
  }
}
async function refreshCgStatus(){
  try{cgStatusText(await (await fetch("/api/cg/status")).json());}catch(e){}
}
function saveCgSettings(){
  saveStore("photoshop-cg",{ffmpeg:$("cgFfmpeg").value,fill:$("cgFill").value,
    key:$("cgKey").value,format:$("cgFormat").value,shaped:$("cgShaped").value,
    invert:$("cgInvert").checked,fade:$("cgFade").value});
}
async function sendCgFrame(canvas,fade,sceneType){
  const full=mkCanvas(1920,1080),x=full.getContext("2d",{willReadFrequently:true});
  x.drawImage(canvas,0,0,1920,1080);
  const img=x.getImageData(0,0,1920,1080);
  /* v1.8.1: scene_type — CasparCG 모드에서 서버가 스크롤 프레임(레이어 20 템플릿이 직접 그림)을 건너뛰게 한다 */
  const st=sceneType?"&scene_type="+encodeURIComponent(sceneType):"";
  const r=await fetch("/api/cg/frame?fade="+fade+st,{method:"POST",
    headers:frameHeaders(),body:img.data.buffer});
  return r.json();
}
function cgTakeBusyToast(){
  const now=performance.now();
  if(now-(state.cgBusyToastAt||0)<700)return;
  state.cgBusyToastAt=now;
  toast("TAKE 처리 중입니다… 잠시 후 다시 눌러 주세요");
}
async function cgTake(keepPgm,opts){
  if(state.cgBusy){cgTakeBusyToast();return false;}
  const target=keepPgm&&state.cgPgm>=0?state.cgPgm:state.cgPreview;
  const scene=state.scenes[target];
  if(!scene){toast("송출할 장면이 없습니다");return false;}
  const token=++cgTakeSeq;
  state.cgBusy=true;
  /* 스크롤은 첫 프레임을 만들기 전에 '대기'로 초기화 — 지난 '아웃' 상태면 빈 화면이 나간다 */
  const seqBefore=state.scrollSeq;
  let taken=false;
  try{
    if(scene.type==="scroll")scrollSeqBeginLead(scene);
    if(state.cgRunning){
      let c;
      try{c=composeBroadcast(scene);}
      catch(err){
        state.cgLastError=String(err&&err.message||err);
        toast("TAKE 실패 — 화면을 만들지 못했습니다: "+state.cgLastError);
        return false;
      }
      let d;
      try{d=await sendCgFrame(c,+$("cgFade").value,scene.type);}
      catch(err){
        state.cgLastError=String(err&&err.message||err);
        toast("TAKE 실패 — 송출로 보내지 못했습니다: "+state.cgLastError);
        return false;
      }
      if(token!==cgTakeSeq)return false;
      cgStatusText(d);
      if(!d||!d.ok){
        toast("TAKE 실패: "+((d&&(d.message||d.last_error))||"송출 상태를 확인하세요"));
        return false;
      }
      const fade=Math.max(0,+$("cgFade").value||0);
      state.cgFadeUntil=performance.now()+fade;
    }
    // await 동안 목록이 바뀌었을 수 있으니 id로 다시 찾는다
    let idx=sceneIndexById(scene.id);
    if(idx<0){toast("TAKE 중 장면이 목록에서 사라졌습니다");return false;}
    state.cgPgm=idx;state.cgPgmId=scene.id;state.cgPgmHeld=null;
    taken=true;
    /* v1.6.5: 스크롤 장면 TAKE → 앞 라벨/배경 바만 나온 대기(lead) 상태로 시작 */
    if(scene.type==="scroll"&&typeof scrollSeqBeginLead==="function")scrollSeqBeginLead(scene);
    else if(typeof scrollSeqReset==="function"&&state.scrollSeq&&state.scrollSeq.sceneId&&state.scrollSeq.sceneId!==scene.id)scrollSeqReset();
    if(!keepPgm&&target+1<state.scenes.length)state.cgPreview=target+1;
    if(!keepPgm)state.cgPreviewId=state.scenes[state.cgPreview]?state.scenes[state.cgPreview].id:null;
    else if(!state.cgPreviewId)state.cgPreviewId=state.scenes[state.cgPreview]?state.scenes[state.cgPreview].id:null;
    setCgCursor(state.cgPreview);   // 다음 스탠바이 장면으로 선택도 따라간다
    state.lastTakeAt=Date.now();
    renderScenes();drawCgPvw();
    toast("TAKE — "+(state.cgPgm+1)+"번 장면 PGM"+
      (state.cgRunning?" 송출 중":"에 올렸습니다 (송출 꺼짐)"));
    return true;
  }catch(err){
    state.cgLastError=String(err&&err.message||err);
    try{toast("TAKE 오류 — "+state.cgLastError);}catch(e){}
    return false;
  }finally{
    if(!taken&&scene.type==="scroll"){state.scrollSeq=seqBefore;updateScrollSeqUI();}
    state.cgBusy=false;
    try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
  }
}
/* 자막송출 키: ↑↓ 선택 · 엔터 = 스탠바이만 · 스페이스바 = TAKE 송출
   v1.6.3: 글자를 입력하는 칸(input·textarea·select·contentEditable)에 포커스가 있으면
   Enter·Space·Esc 같은 일반 키 단축키는 가로채지 않는다 (본문 입력 방해 금지).
   F7·F8 같은 펑션키 전역 토글만 별도 캡처 핸들러에서 동작한다. */
function isTextEntryTarget(t){
  if(!t)return false;
  const tag=(t.tagName||"").toLowerCase();
  return ["input","textarea","select"].includes(tag)||t.isContentEditable===true||!!(t.closest&&t.closest("[contenteditable='true'],[contenteditable='']"));
}
function autoTakeTick(){
  const sec=+$("autoTakeSec").value;
  if(!sec||!state.cgRunning||state.scenes.length<2)return false;
  if(state.cgBusy)return false;                   // 수동 TAKE 진행 중이면 겹치지 않는다
  if(Date.now()-state.lastTakeAt<sec*1000)return false;
  const sq=state.scrollSeq;                       // 스크롤 대기·재생 중에는 넘기지 않는다
  if(sq&&sq.sceneId&&sq.sceneId===state.cgPgmId&&(sq.phase==="lead"||sq.phase==="playing"))return false;
  if(state.cgPreview===state.cgPgm)setCgPreview((state.cgPgm+1)%state.scenes.length);
  state.lastTakeAt=Date.now();
  cgTake(false,{auto:true});                      // 수동 TAKE와 같은 잠금 경로
  return true;
}
/* ---------- 8) 방송 오버레이 합성 — v1.6.14: 시계·날씨를 🏷️ 로고송출 탭으로 완전 이관
   방송송출(PGM/자막 Fill·Key)에는 시계·날씨를 중복 합성하지 않는다(로고송출 출력에서 로고+시계+날씨 합성). ---------- */
function drawBroadcastOverlay(x,W,H,now){
  return;
}
function redrawForType(type){
  if(type==="fun")drawFun();
  else if(type==="thumb")drawThumb();
  else drawNews();
  if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
  if(typeof scheduleThumbRefresh==="function")scheduleThumbRefresh();
}
/* ---------- B3: 전체 비우기 / 화면 비우기 시 자동 넘김 즉시 끔 ---------- */
function stopAutoTake(){
  const sel=$("autoTakeSec");let stopped=false;
  if(sel&&String(sel.value)!=="0"){sel.value="0";stopped=true;}
  if(state.autoTimer){try{clearInterval(state.autoTimer);}catch(e){}state.autoTimer=null;}
  state.autoTakeEnabled=false;
  state.lastTakeAt=Date.now();
  return stopped;
}
async function cgClear(){
  stopAutoTake();
  /* v1.8.3: 비우기 화면 상태는 서버 응답을 기다리지 않고 지금 바로 반영한다.
     - Esc·[화면 비우기] 직후 PGM 표시가 서버·네트워크 지연만큼 늦게 비워지지 않는다.
     - 응답을 기다리는 사이 뒤이은 스크롤 TAKE 등 새 상태를 낡은 비우기 결과가 덮어쓰지 않는다. */
  state.cgPgm=-1;state.cgPgmId=null;state.cgPgmHeld=null;state.cgPgmLast=null;
  if(typeof scrollSeqReset==="function")scrollSeqReset();
  renderScenes();drawCgPvw();
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
  let d=null;
  try{d=await cgPost("/api/cg/clear",{fade:+$("cgFade").value});}
  catch(err){state.cgLastError=String(err&&err.message||err);}
  if(d)cgStatusText(d);
  toast("화면을 비웠습니다 (투명) — 자동 넘김도 꺼졌습니다");
}
/* v1.6.7: [⏹ 전체 비우기] — 이 탭(방송송출)의 자막 + F7 시계 + F8 날씨 + 스크롤을 한 번에 끄고 투명(검은) 화면
   v1.6.11: 로고송출은 별도 파이프라인이라 이 비우기가 건드리지 않는다 (🏷️ 로고송출 탭에서 따로 끈다). */
async function clearAllOutput(){
  const autoWasOn=stopAutoTake();
  const fade=+$("cgFade").value;
  let pushed=false;
  const clearReq=cgPost("/api/cg/clear",{fade}).then(d=>{if(d)cgStatusText(d);return d;}).catch(err=>{state.cgLastError=String(err&&err.message||err);return null;});
  state.cgPgm=-1;state.cgPgmId=null;state.cgPgmHeld=null;state.cgPgmLast=null;
  if(typeof scrollSeqReset==="function")scrollSeqReset();
  for(const id of ["ovClockOn","ovWeatherOn"]){
    const cb=$(id);if(cb&&cb.checked){cb.checked=false;}
  }
  try{syncLayerButtons();}catch(e){}
  try{saveOverlay();}catch(e){}
  try{updateOverlayDataStatusUI();}catch(e){}
  renderScenes();drawCgPvw();
  toast("⏹ 전체 비우기 — 자막·시계·날씨·스크롤을 모두 끄고 화면을 비웠습니다"+(autoWasOn?" · 자동 넘김도 꺼짐":"")+" (Alt+Esc · Ctrl+Shift+X)");
  let d=null;
  try{d=await clearReq;pushed=!!d;}catch(e){}
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
  return {ok:true,pushed,clock:false,weather:false,scroll:"idle",pgm:null,autoOff:true};
}

/* =====================================================================
   v1.7.0: 서버 송출 엔진(cg_engine.py) 상태 동기화 · 복원 · 폴링 (클라이언트)
   - 상태가 바뀔 때마다 가벼운 타임라인 스냅샷을 POST /api/engine/sync 로 보낸다(디바운스).
   - 새로고침·재접속 시 GET /api/cg/state · /api/logo-out/state 로 실제 송출 상태를 복원한다.
   - 600ms 폴링(GET /api/engine/state)은 생존 신호 겸, 브라우저가 없던 동안 서버가 진행한
     이벤트(scroll_out · auto_take · logo_advance)를 받아 화면에 반영한다.
   ===================================================================== */
const ENGINE_SYNC_DEBOUNCE_MS=120;
let _engineSyncTimer=0, _enginePollTimer=0, _enginePollBusy=false;
let _engineLastSeq=0, _engineInited=false, _engineApplying=false, _engineRestored=false, _engineActive=false;
/* v1.8.3: sync 스냅샷을 '만든 순서'대로 서버가 반영하도록 매 전송마다 +1 하는 클라이언트 순번.
   요청이 뒤바뀌어 도착해도 나중에 만든(더 새로운) 스냅샷만 엔진에 반영된다. */
let _engineSyncSeq=0;

function engineTrimValue(v){
  if(typeof v==="string"){ if(v.startsWith("data:")&&v.length>2048)return ""; return v.length>20000?v.slice(0,20000):v; }
  return v;
}
function engineTrimFields(f){
  const o={}; if(!f||typeof f!=="object")return o;
  for(const k of Object.keys(f)){const v=f[k]; o[k]=(typeof v==="string")?engineTrimValue(v):v;}
  return o;
}
function engineTrimElements(els){
  if(!Array.isArray(els))return [];
  return els.slice(0,80).map(e=>{
    if(!e||typeof e!=="object")return e;
    const d={};
    for(const k of Object.keys(e)){ d[k]=(k==="imgSrc"||k==="src"||k==="dataUrl")?engineTrimValue(e[k]):e[k]; }
    return d;
  });
}
function engineSceneMeta(sc){
  if(!sc)return null;
  return {id:sc.id,type:sc.type,tpl:sc.tpl||"",layout:sc.layout||null,fields:engineTrimFields(sc.fields||{})};
}
function engineSceneSnapshot(sc){
  if(!sc)return null;
  return {id:sc.id,type:sc.type,tpl:sc.tpl||"",layout:sc.layout||null,cue:sc.cue||"",
    fields:engineTrimFields(sc.fields||{}),elements:engineTrimElements(sc.elements||[]),
    spans:(sc.spans&&typeof sc.spans==="object")?sc.spans:{}};
}
function engineCgSnapshot(){
  const pg=pgmScene(), pgActive=(pg&&state.cgPgm>=0)?pg:null;
  const seq=state.scrollSeq||{};
  let span=0,speedPx=0;
  try{
    if(seq.sceneId){
      const s=state.scenes.find(x=>x&&x.id===seq.sceneId);
      if(s){const m=scrollMetricsFor(s.fields||{});span=m.B.span;speedPx=m.B.speedPx;}
    }
  }catch(e){}
  return {
    running:!!state.cgRunning,
    pgm_scene_id:pgActive?pgActive.id:(state.cgPgmId||null),
    pgm_scene:engineSceneSnapshot(pgActive||state.cgPgmHeld||null),
    pgm_index:(state.cgPgm!=null?state.cgPgm:-1),
    preview_id:state.cgPreviewId||null,
    scenes:(state.scenes||[]).slice(0,500).map(engineSceneMeta),
    fade_ms:+$("cgFade").value||0,
    auto_take:{sec:+$("autoTakeSec").value||0,last_take_at:state.lastTakeAt||0},
    scroll:{scene_id:seq.sceneId||null,phase:seq.phase||"idle",started_at:seq.startedAt||0,
      repeats:seq.repeats||2,span:span,speed_px:speedPx},
    clock_offset_ms:(state.overlay&&+state.overlay.clockOffset)||0,
    client_at:Date.now()
  };
}
function engineLogoOverlaySnapshot(){
  /* v1.8.1: CasparCG 레이어 40(시계·날씨) 템플릿용 — 위치·디자인·날씨 항목까지 보낸다 */
  const o={clockOffset:(state.overlay&&+state.overlay.clockOffset)||0,clockSource:(state.overlay&&state.overlay.clockSource)||""};
  try{
    o.clockRect=getOverlayRect("clock",1920,1080);
    o.weatherRect=getOverlayRect("weather",1920,1080);
    o.clockDesign=(typeof clockDesign==="function")?clockDesign():{};
    o.weatherDesign=(typeof weatherDesign==="function")?weatherDesign():{};
    o.weatherMode=($("ovWeatherMode")&&$("ovWeatherMode").value)||"rotate";
    o.weatherCity=($("ovWeatherCity")&&$("ovWeatherCity").value)||"ulsan";
    try{o.weatherCityName=(typeof currentWeatherCity==="function")?(currentWeatherCity().name||""):"";}catch(e){o.weatherCityName="";}
    o.weatherRotateSec=(state.logoStyle&&+state.logoStyle.weatherRotateSec)||4;
    const list=(typeof weatherVisibleCities==="function")?weatherVisibleCities():[];
    const fr=(typeof weatherFreshnessNow==="function")?weatherFreshnessNow():null;
    o.weatherItems=list.map(function(c){
      const v=(typeof weatherViewFor==="function")?weatherViewFor(c,fr):null;
      return [c.name||"", v?v.tempText:(c.temp==null?"--℃":c.temp+"℃"), v?v.label:(c.label||""), v?v.icon:(c.icon||"--")];
    });
  }catch(e){}
  return o;
}
function engineLogoSnapshot(){
  const lo=state.logoOut||{}, pl=state.logoPlay||{};
  return {
    on_air:!!lo.onAir, running:!!lo.running, force_air:!!lo.forceAir,
    output_state:lo.outputState||"off", master:state.logoMaster!==false,
    overlap:!!state.logoOverlap, overlap_cleared:!!state.logoOverlapCleared,
    pgm_id:state.logoPgmId||null, selected_id:state.logoSelected||null,
    items:(state.logoItems||[]).slice(0,80).map(it=>({id:it.id,name:it.name||"",on:!!it.on,
      duration:+it.duration||0,kind:it.kind||"image",clock:!!it.clock,live:!!it.live,
      x:+it.x||0,y:+it.y||0,w:+it.w||0,h:+it.h||0,blank:!!it.blank})),
    playlist:{playing:!!pl.playing,idx:(pl.idx!=null?pl.idx:-1),cur_id:pl.curId||null,
      started_at:pl.startedAt||0,last_tick_at:pl.lastTickAt||0,loop:!!pl.loop,
      mode:pl.mode||"all",section_ids:Array.isArray(pl.sectionIds)?pl.sectionIds:null,manual:!!pl.manual},
    edit_mode:!!state.logoEditMode, edit_target:state.logoEditTarget||"logo",
    crossfade_sec:(state.logoCrossfadeSec!=null?+state.logoCrossfadeSec:0.45),
    clock_on:!!(typeof logoClockLayerOn==="function"&&logoClockLayerOn()),
    weather_on:!!(typeof logoWeatherLayerOn==="function"&&logoWeatherLayerOn()),
    overlay:engineLogoOverlaySnapshot(),
    client_at:Date.now()
  };
}
async function engineSyncNow(keepalive){
  if(_engineApplying)return null;
  try{
    const payload={client_id:FRAME_CLIENT,seq:++_engineSyncSeq,cg:engineCgSnapshot(),logo:engineLogoSnapshot()};
    const opts={method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)};
    if(keepalive)opts.keepalive=true;   // 새로고침·창 닫힘 직전 마지막 상태를 서버 엔진에 남긴다
    const r=await fetch("/api/engine/sync",opts);
    const d=await r.json();
    if(d&&d.ok){
      _engineActive=true;
      if(typeof d.server_seq==="number"&&d.server_seq>_engineLastSeq)_engineLastSeq=d.server_seq;
    }
    return d;
  }catch(e){return null;}
}
function engineSyncSoon(delay){
  if(_engineApplying)return;
  /* (v1.8.3) 디바운스 타이머는 하나만 유지 — 호출 시점이 아니라 실제 전송 시점에 스냅샷과 순번을 만든다 */
  clearTimeout(_engineSyncTimer);
  _engineSyncTimer=setTimeout(()=>{engineSyncNow();},delay==null?ENGINE_SYNC_DEBOUNCE_MS:delay);
}
/* 서버가 브라우저 없이 진행한 이벤트를 클라이언트 화면·상태에 반영 */
function engineApplyEvents(events){
  let needCg=false, sendCg=false, needLogo=false;
  for(const ev of events||[]){
    if(!ev||typeof ev!=="object")continue;
    if(ev.type==="scroll_out"){
      if(state.scrollSeq&&state.scrollSeq.sceneId===ev.scene_id){
        state.scrollSeq.phase="out";state.scrollSeq.endedAt=ev.at||Date.now();try{updateScrollSeqUI();}catch(e){}
      }
      if(ev.pgm&&state.cgPgmId===ev.scene_id){
        state.cgPgm=-1;state.cgPgmId=null;state.cgPgmHeld=null;state.cgPgmLast=null;
      }
      needCg=true;
    }else if(ev.type==="auto_take"){
      const idx=sceneIndexById(ev.scene_id);
      if(idx>=0){
        const sc=state.scenes[idx];
        state.cgPgm=idx;state.cgPgmId=sc.id;state.cgPgmHeld=null;state.lastTakeAt=ev.at||Date.now();
        state.cgPreview=(idx+1)%state.scenes.length;
        state.cgPreviewId=state.scenes[state.cgPreview]?state.scenes[state.cgPreview].id:null;
        setCgCursor(state.cgPreview);
        if(sc.type==="scroll"&&typeof scrollSeqBeginLead==="function")scrollSeqBeginLead(sc);
        else if(typeof scrollSeqReset==="function"&&state.scrollSeq&&state.scrollSeq.sceneId!==sc.id)scrollSeqReset();
        needCg=true;sendCg=true;
      }
    }else if(ev.type==="logo_advance"){
      if(ev.cur_id){state.logoPgmId=ev.cur_id;state.logoPlay.curId=ev.cur_id;if(ev.idx!=null)state.logoPlay.idx=ev.idx;state.logoSelected=ev.cur_id;}
      if(ev.ended){state.logoPlay.playing=false;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;}
      needLogo=true;
    }
  }
  if(needCg){try{renderScenes();drawCgPvw(true);}catch(e){}}
  if(sendCg&&state.cgRunning){
    const pg=pgmScene();
    if(pg){try{sendCgFrame(composeBroadcast(pg),0,pg.type).catch(()=>{});}catch(e){}}
  }
  if(needLogo){
    try{updateLogoRemoteUI();renderLogoList();drawLogoStage();}catch(e){}
    if(state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir){try{logoOutPush(0);}catch(e){}}
  }
  try{engineSyncSoon(60);}catch(e){}
}
async function pollEngineState(){
  if(_enginePollBusy)return;
  _enginePollBusy=true;
  try{
    const d=await (await fetch("/api/engine/state?since="+(+_engineLastSeq||0))).json();
    if(d&&d.ok&&typeof d.server_seq==="number"&&d.server_seq>_engineLastSeq){
      const evs=(d.events||[]).filter(e=>e&&e.seq>_engineLastSeq);
      _engineLastSeq=d.server_seq;
      if(evs.length)engineApplyEvents(evs);
    }
  }catch(e){}
  _enginePollBusy=false;
}
/* 새로고침·재접속 복원: 서버 송출 상태 → 클라이언트 state/DOM */
async function restoreEngineState(){
  let cgD=null,lgD=null;
  try{cgD=await (await fetch("/api/cg/state")).json();}catch(e){}
  try{lgD=await (await fetch("/api/logo-out/state")).json();}catch(e){}
  const maxSeq=Math.max(+((cgD&&cgD.server_seq)||0),+((lgD&&lgD.server_seq)||0));
  if(maxSeq>_engineLastSeq)_engineLastSeq=maxSeq;
  if(!(cgD&&cgD.ok&&cgD.updated_at)&&!(lgD&&lgD.ok&&lgD.updated_at))return false;
  _engineApplying=true;
  try{
    if(cgD&&cgD.ok&&cgD.cg&&cgD.updated_at){
      if(cgD.output)try{cgStatusText(cgD.output);}catch(e){}
      const cg=cgD.cg;
      let idx=-1;
      if(cg.pgm_scene_id){
        idx=sceneIndexById(cg.pgm_scene_id);
        if(idx<0&&cg.pgm_scene){
          const sc=Object.assign({},cg.pgm_scene);
          if(!sc.id)sc.id=cg.pgm_scene_id;
          if(!Array.isArray(sc.elements))sc.elements=[];
          state.scenes.push(sc);ensureSceneIds(state.scenes);sceneIdSeqInit();
          idx=state.scenes.length-1;
        }
        if(idx>=0){
          state.cgPgm=idx;state.cgPgmId=state.scenes[idx].id;state.cgPgmHeld=null;
          state.cgPreview=(idx+1)%state.scenes.length;
          state.cgPreviewId=state.scenes[state.cgPreview]?state.scenes[state.cgPreview].id:null;
          state.cgCursor=state.cgPreview;state.cgCursorId=state.cgPreviewId;
        }
      }
      const ss=cgD.scroll;
      if(ss&&ss.scene_id){
        state.scrollSeq={sceneId:ss.scene_id,phase:ss.phase||"lead",startedAt:+ss.started_at||Date.now(),repeats:+ss.repeats||2};
        if(ss.phase==="out")state.scrollSeq.endedAt=Date.now();
      }
      if(cgD.auto_take){
        const sec=+cgD.auto_take.sec||0, sel=$("autoTakeSec");
        if(sel&&[...sel.options].some(o=>o.value===String(sec)))sel.value=String(sec);
        state.lastTakeAt=+cgD.auto_take.last_take_at||Date.now();
      }
      if(cgD.clock&&isFinite(+cgD.clock.offset_ms)){state.overlay=state.overlay||{};state.overlay.clockOffset=+cgD.clock.offset_ms||0;}
      if(idx>=0||(ss&&ss.scene_id)){
        try{renderScenes();drawCgPvw(true);updateScrollSeqUI();}catch(e){}
        const pg=pgmScene();
        if(pg&&state.cgRunning){try{sendCgFrame(composeBroadcast(pg),0,pg.type).catch(()=>{});}catch(e){}}
      }
    }
    if(lgD&&lgD.ok&&lgD.logo&&lgD.updated_at){
      const lg=lgD.logo;
      if(lgD.output)try{logoOutApplyStatus(lgD.output);}catch(e){}
      state.logoMaster=lg.master!==false;
      state.logoOverlap=!!lg.overlap;const oc=$("logoOverlapOn");if(oc)oc.checked=state.logoOverlap;
      state.logoOverlapCleared=!!lg.overlap_cleared;
      const hasId=id=>id&&(state.logoItems||[]).some(it=>it&&it.id===id);
      state.logoPgmId=hasId(lg.pgm_id)?lg.pgm_id:null;
      if(hasId(lg.selected_id))state.logoSelected=lg.selected_id;
      const pl=lg.playlist||{};
      state.logoPlay=Object.assign({},state.logoPlay,{playing:!!pl.playing,idx:(pl.idx!=null?pl.idx:-1),
        curId:pl.cur_id||null,startedAt:+pl.started_at||0,lastTickAt:+pl.last_tick_at||0,
        loop:!!pl.loop,mode:pl.mode||"all",sectionIds:Array.isArray(pl.section_ids)?pl.section_ids:null,manual:!!pl.manual});
      const outRunning=!!(lgD.output&&lgD.output.running);
      state.logoOut.running=outRunning||(!!lg.force_air);
      state.logoOut.forceAir=!!lg.force_air&&!outRunning;
      state.logoOut.onAir=!!lg.on_air&&(outRunning||state.logoOut.forceAir);
      state.logoOut.outputState=outRunning?"decklink":(state.logoOut.forceAir?"preview":(lg.output_state==="error"?"error":"off"));
      state.logoOut.dirty=true;
      const co=$("ovClockOn"),wo=$("ovWeatherOn");
      if(co)co.checked=!!lg.clock_on;if(wo)wo.checked=!!lg.weather_on;
      if(lg.overlay){state.overlay=state.overlay||{};state.overlay.clockOffset=+lg.overlay.clockOffset||0;state.overlay.clockSource=lg.overlay.clockSource||state.overlay.clockSource||"";}
      try{syncLayerButtons();}catch(e){}
      try{updateLogoRemoteUI();renderLogoList();drawLogoStage();}catch(e){}
      if(state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir){try{logoOutPush(0);}catch(e){}}
    }
    _engineRestored=true;
    try{engineSyncSoon(40);}catch(e){}
    return true;
  }finally{_engineApplying=false;}
}
function initCgEngineClient(){
  if(_engineInited)return;
  _engineInited=true;
  setTimeout(()=>{restoreEngineState().catch(()=>{}).finally(()=>{engineSyncSoon(80);});},60);
  if(!_enginePollTimer)_enginePollTimer=setInterval(()=>{pollEngineState();},600);
  /* 새로고침·창 닫힘 직전 마지막 상태를 keepalive 로 밀어 둔다 — 재접속 복원이 최신이 되게 */
  try{
    window.addEventListener("pagehide",()=>{try{clearTimeout(_engineSyncTimer);engineSyncNow(true);}catch(e){}});
  }catch(e){}
}
