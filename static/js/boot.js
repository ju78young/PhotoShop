"use strict";
/* LiveCG Studio v1.7.0 — boot.js (시작·배선)
   기존 static/app.js 의 최상위 실행문(상수·상태 초기화, 이벤트 리스너, 타이머, 첫 그리기)을
   원래 순서 그대로 모아 두었다. 앞선 core/editor/broadcast/scroll/logo 모듈이 모두 로드된 뒤 실행된다. */
/* PhotoShop 앱 동작 */
let FONT='"Pretendard","Malgun Gothic","Apple SD Gothic Neo",sans-serif';
const state={
  img:null,          // 원본 HTMLCanvasElement
  work:null,         // 누끼 작업 캔버스
  name:"image",
  undo:[],
  bg:"transparent",
  pass:{x:0,y:0,bg:"#ffffff"},
  thumb:{x:0,y:0,pos:"left"},
  newsTpl:"lower", funTpl:"runningman", scrollTpl:"scroll_lower", cutQueue:[], scenes:[], editingScene:-1,
  sel:"cg", sceneView:"list", quickLoaded:-1, applyingScene:false,
  newsEdit:"news",      // 뉴스자막 탭 제작 종류: "news" | "scroll"(하단 스크롤 띠자막)
  prodEditing:null,     // 제작 탭 왼쪽 목록에서 불러온 항목 {index,type}
  scrollPreviewPlay:null,   // v1.8.5: ↔ 스크롤 탭 미리보기 재생 상태 {startedAt,repeats} — [확인]을 누를 때만
  scrollPreviewDirty:true,  // v1.8.5: 정지 미리보기를 다시 그려야 할 때만 true
  cgPgmId:null, cgPreviewId:null, cgCursorId:null, cgPgmHeld:null,   // v1.6.3: 장면 id 기준 PVW/PGM/선택 추적
  cgBusy:false, cgFadeUntil:0, cgLastError:"", cgWasRunning:false, cgPgmLast:null, cgPvwLast:null,
};
/* v1.6.4: 자막 디자인 요소(텍스트·도형·이미지) · 세이프가드 · 클립보드 복사/붙여넣기 */
state.draftEls={news:[],fun:[]};
state.selEl=null;
              // 선택한 디자인 요소 id
state.safeGuide=(function(){try{return localStorage.getItem("photoshop-safe-guide")!=="0";}catch(e){return true;}})();
state.clipEl=null;
             // Ctrl+C 로 복사한 요소
state.clipImg="";
              // Ctrl+C 로 복사한 누끼 이미지(dataURL)
state._renderElsOverride=null;
 // 장면 렌더링 중 요소 배열 임시 지정
/* ---------- v1.6.3 장면 고유 id · PGM/PVW 상태 재계산 ----------
   배열 인덱스는 정렬·삭제·불러오기로 바뀌므로, 실제 선택/PVW/PGM은 장면 id로 따라간다.
   기존 저장 목록(v1.6.2 이하)에 id가 없으면 불러올 때 자동으로 붙인다. */
let sceneIdSeq=0;
/* ---------- v1.6.2/v1.6.3 PNG / GIF(움짤) 그리기: ImageDecoder + 숨김 img 폴백 ----------
   Chromium 계열(Edge WebView2 포함)의 ImageDecoder로 GIF 프레임을 디코드해
   지연시간에 맞춰 캔버스에 순환 재생한다. 지원하지 않는 브라우저는 <img> 애니메이션과
   인터벌 재그리기로 계속 움직이게 한다.
   v1.6.3: 캐시 개수·메모리 상한, 프레임 수·파일 크기 제한, 디코딩 실패 폴백,
           교체/축출 시 ImageBitmap.close()로 비트맵 명시 해제. */
const GIF_LIMITS={maxEntries:8,maxBytes:48*1024*1024,maxFrames:240,maxSrcBytes:20*1024*1024,evictGraceMs:1200};
const GIF_STATES=new Map();
const GIF_CACHE_STATS={closed:0,evicted:0,decodeErrors:0,fallbacks:0};
let gifFallbackToastAt=0;
/* ---------- 저장 경로 (보이게) ---------- */
(function savePath(){
  const input=$("saveDir");
  let saved="";try{saved=localStorage.getItem("photoshop-save-dir")||"";}catch(e){}
  if(saved)input.value=saved;
  async function loadDefault(force){
    try{
      const d=await (await fetch("/api/save-dir")).json();
      if(d.ok&&(force||!input.value)){
        input.value=d.dir;
        try{localStorage.setItem("photoshop-save-dir",d.dir);}catch(e){}
      }
    }catch(e){}
  }
  input.addEventListener("input",()=>{
    try{localStorage.setItem("photoshop-save-dir",input.value.trim());}catch(e){}
  });
  input.addEventListener("change",()=>toast("저장 경로: "+(input.value.trim()||"기본 경로")));
  $("btnSaveDirDefault").addEventListener("click",async()=>{
    await loadDefault(true);toast("저장 경로: "+input.value);
  });
  loadDefault(false);
})();
$("tabs").addEventListener("click",e=>{
  const b=e.target.closest("button[data-page]");if(!b)return;
  openPage(b.dataset.page);
});
$("btnGoPassport").addEventListener("click",()=>showPage("passport"));
$("btnBackCut").addEventListener("click",()=>showPage("cut"));
(function monitorPreset(){
  const sel=$("monitorPreset");
  if(!sel)return;
  function apply(v){
    let mode=v;
    if(v==="auto")mode=monitorModeForWidth(window.innerWidth);
    document.body.dataset.monitor=mode;
    try{localStorage.setItem("photoshop-monitor",v);}catch(e){}
    const info=$("settingsMonitorInfo");
    if(info)info.textContent="현재 적용: "+({uhd:"4K UHD 3840×2160",qhd:"QHD 2560×1440",fhd:"1920×1080",small:"1366×768"}[mode]||mode)+
      (v==="auto"?" (자동 맞춤 · 창 "+window.innerWidth+"px)":"");
    setTimeout(()=>{if(typeof window.resetSplitterDefaults==="function")window.resetSplitterDefaults();
      if(typeof window.repositionSplitters==="function")window.repositionSplitters();
      if(typeof fitSceneRows==="function")fitSceneRows();
      if(typeof fitCgMonitors==="function")fitCgMonitors();},0);
  }
  let saved="auto";try{saved=localStorage.getItem("photoshop-monitor")||"auto";}catch(e){}
  if(![...sel.options].some(o=>o.value===saved))saved="auto";
  sel.value=saved;apply(saved);
  sel.addEventListener("change",()=>{
    apply(sel.value);drawAll();
    if(typeof drawCgPvw==="function"&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
    toast(sel.value==="uhd"?"4K UHD(3840×2160)에 맞췄습니다":
      sel.value==="qhd"?"QHD(2560×1440)에 맞췄습니다":
      sel.value==="fhd"?"1920×1080에 맞췄습니다":
      sel.value==="small"?"1366×768에 맞췄습니다":"화면에 자동으로 맞췄습니다");
  });
  window.addEventListener("resize",()=>{
    if(sel.value==="auto")apply("auto");
    setTimeout(()=>{if(typeof window.repositionSplitters==="function")window.repositionSplitters();
      if(typeof fitCgMonitors==="function")fitCgMonitors();},0);
  });
})();
window.fitProdStageCanvases=fitProdStageCanvases;
/* ---------- 간격 조절: 페이지 목록 폭 · 아래 패널 높이 (스플리터 + ◀ ▶ 버튼) ----------
   v1.6.2: CSS 클래스가 아니라 각 레이아웃 요소의 인라인 변수로 적용해
   방송송출(.layout.tornado) · 제작(.layout.prod3)에서도 실제로 조절된다. */
(function layoutSplitters(){
  const KEY="photoshop-layout-size";
  let saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||"{}");}catch(e){}
  function save(){try{localStorage.setItem(KEY,JSON.stringify(saved));}catch(e){}}
  const SPECS=[
    {sel:"#tornadoLayout", name:"tornado", wVar:"--playlistw", wKey:"playlistw",
     hVar:"--bcast-bottomh", hKey:"bcastBottomh",
     wMin:280,wMax:1300,wReserve:620,hMin:120,hMax:1100,
     panelSel:".t-left", bottomSel:".bottombar"},
    /* v1.6.16: 🏷️ 로고송출 탭에도 방송송출과 똑같은 미리보기 크기 조절(경계 드래그 + ◀ 좁게/넓게 ▶) */
    {sel:"#logoLayout", name:"logo", wVar:"--playlistw", wKey:"logoplaylistw",
     hVar:"--bcast-bottomh", hKey:"logobcastbottomh",
     wMin:280,wMax:1300,wReserve:620,hMin:120,hMax:1100,
     panelSel:".t-left", bottomSel:".bottombar"},
    {sel:".layout.prod3", name:"prod3", wVar:"--prodlistw", wKey:"prodlistw",
     hVar:"--prodbottomh", hKey:"prodbottomh",
     wMin:260,wMax:1000,wReserve:520,hMin:120,hMax:900,
     panelSel:".plist-panel", bottomSel:".bottombar"},
    {sel:".layout:not(.prod3):not(.tornado):not(.settings-layout)", name:"basic", wVar:"--panelw", wKey:"panelw",
     hVar:"--bottomh", hKey:"bottomh",
     wMin:220,wMax:820,wReserve:380,hMin:110,hMax:700,
     panelSel:":scope>.panel", bottomSel:":scope>.bottombar"},
  ];
  const items=[];
  window.listWidthAPI={};
  for(const spec of SPECS){
    document.querySelectorAll(spec.sel).forEach(layout=>{
      if(saved[spec.wKey]&&isFinite(+saved[spec.wKey]))layout.style.setProperty(spec.wVar,+saved[spec.wKey]+"px");
      if(saved[spec.hKey]&&isFinite(+saved[spec.hKey]))layout.style.setProperty(spec.hVar,+saved[spec.hKey]+"px");
      const sv=document.createElement("div");sv.className="split-v";
      sv.title="끌어서 목록 폭 조절 · 두 번 누르면 기본값";
      const sh=document.createElement("div");sh.className="split-h";
      sh.title="끌어서 아래 패널 높이 조절 · 두 번 누르면 기본값";
      layout.append(sv,sh);
      const panel=layout.querySelector(spec.panelSel);
      const bottom=layout.querySelector(spec.bottomSel);
      const item={layout,spec,sv,sh,panel,bottom,defaultW:spec.wMin,defaultH:spec.hMin};
      items.push(item);
      function refreshDefaults(){
        // CSS 프리셋(모니터 해상도)이 바뀌면 기본값을 다시 읽는다
        for(const [key,v] of [[spec.wKey,spec.wVar],[spec.hKey,spec.hVar]]){
          if(!(saved[key]&&isFinite(+saved[key])))layout.style.removeProperty(v);
        }
        const cs=getComputedStyle(layout);
        item.defaultW=parseFloat(cs.getPropertyValue(spec.wVar))||spec.wMin;
        item.defaultH=parseFloat(cs.getPropertyValue(spec.hVar))||spec.hMin;
      }
      item.refreshDefaults=refreshDefaults;
      const isBcastLike=()=>spec.name==="tornado"||spec.name==="logo";
      function reserveW(lr){
        if(isBcastLike())return Math.max(spec.wReserve,Math.round(Math.min(620,lr.width*0.45)));
        return spec.wReserve;
      }
      function centerMinHeight(lr,listW){
        const gap=parseFloat(getComputedStyle(layout).columnGap)||8;
        const centerW=Math.max(0,lr.width-listW-gap);
        const colW=Math.max(90,(centerW-12-8)/2);
        return 54+Math.round(colW*9/16);   // mbar + 결과 띠 + 캔버스 16:9
      }
      function maxWFor(lr){
        return Math.max(spec.wMin,Math.min(spec.wMax,Math.floor(lr.width-reserveW(lr))));
      }
      function maxHFor(lr,listW){
        const cs=getComputedStyle(layout);
        let reserve=180;
        if(isBcastLike()){
          const tbar=parseFloat(cs.getPropertyValue("--tbarh"))||0;
          const gap=parseFloat(cs.rowGap)||8;
          reserve=tbar+gap*2+Math.round(centerMinHeight(lr,listW)*0.86);
        }else if(spec.name==="prod3"){
          reserve=210;   // v1.6.4: 상단 3단(목록·작업창·템플릿 패널) 최소 높이 확보
        }
        return Math.max(spec.hMin,Math.min(spec.hMax,Math.floor(lr.height-reserve)));
      }
      /* v1.6.3: 저장된 폭/높이(또는 프리셋 기본값)를 지금 창 크기에서 허용되는 범위로 제한한다.
         창을 줄여도 목록·아래 패널이 가운데 PVW/PGM을 너무 좁히지 않는다. */
      function clampToFit(lr){
        const desiredW=isFinite(+saved[spec.wKey])?+saved[spec.wKey]:item.defaultW;
        const maxW=maxWFor(lr);
        const w=Math.max(spec.wMin,Math.min(maxW,Math.round(desiredW)));
        if(Math.abs(parseFloat(layout.style.getPropertyValue(spec.wVar))-w)>0.5||!layout.style.getPropertyValue(spec.wVar))
          layout.style.setProperty(spec.wVar,w+"px");
        const desiredH=isFinite(+saved[spec.hKey])?+saved[spec.hKey]:item.defaultH;
        const maxH=maxHFor(lr,w);
        const h=Math.max(spec.hMin,Math.min(maxH,Math.round(desiredH)));
        if(Math.abs(parseFloat(layout.style.getPropertyValue(spec.hVar))-h)>0.5||!layout.style.getPropertyValue(spec.hVar))
          layout.style.setProperty(spec.hVar,h+"px");
        return {w,h};
      }
      const reposition=()=>{
        const lr=layout.getBoundingClientRect();
        if(lr.width<2||lr.height<2)return;   // 숨겨진 탭은 건너뜀
        clampToFit(lr);
        if(panel&&sv){const pr=panel.getBoundingClientRect();
          sv.style.left=(pr.right-lr.left)+"px";sv.style.top=(pr.top-lr.top)+"px";
          sv.style.height=pr.height+"px";sv.style.bottom="auto";}
        if(bottom&&sh){const br=bottom.getBoundingClientRect();
          sh.style.top=(br.top-lr.top)+"px";sh.style.left=(br.left-lr.left)+"px";
          sh.style.width=br.width+"px";sh.style.right="auto";}
        if(spec.name==="tornado")fitCgMonitors($("bcastCenter"));
        else if(spec.name==="logo")fitCgMonitors($("logoCenter"));
        if(typeof fitProdStageCanvases==="function")fitProdStageCanvases();
      };
      item.reposition=reposition;
      function setW(px,commit){
        const lr=layout.getBoundingClientRect();
        const max=maxWFor(lr);
        const w=Math.max(spec.wMin,Math.min(max,Math.round(px)));
        layout.style.setProperty(spec.wVar,w+"px");saved[spec.wKey]=w;if(commit)save();
        reposition();
        if(typeof fitSceneRows==="function")fitSceneRows();
        return w;
      }
      function setH(px,commit){
        const lr=layout.getBoundingClientRect();
        const cw=clampToFit(lr).w;
        const max=maxHFor(lr,cw);
        const h=Math.max(spec.hMin,Math.min(max,Math.round(px)));
        layout.style.setProperty(spec.hVar,h+"px");saved[spec.hKey]=h;if(commit)save();
        reposition();
        return h;
      }
      layout._psSetListWidth=setW;layout._psSetBottomH=setH;
      layout._psListWidth=()=>Math.round(panel?panel.getBoundingClientRect().width:0);
      if(window.ResizeObserver)new ResizeObserver(reposition).observe(layout);
      function drag(handle,axis){
        handle.addEventListener("pointerdown",e=>{
          if(e.button!==undefined&&e.button!==0)return;
          e.preventDefault();
          try{handle.setPointerCapture(e.pointerId);}catch(err){}
          handle.classList.add("drag");
          const startX=e.clientX,startY=e.clientY;
          const startW=panel?panel.getBoundingClientRect().width:0;
          const startH=bottom?bottom.getBoundingClientRect().height:0;
          const move=ev=>{
            if(axis==="v")setW(startW+(ev.clientX-startX),false);
            else setH(startH+(startY-ev.clientY),false);
          };
          const up=()=>{
            handle.classList.remove("drag");save();reposition();
            handle.removeEventListener("pointermove",move);
            handle.removeEventListener("pointerup",up);
            handle.removeEventListener("pointercancel",up);
          };
          handle.addEventListener("pointermove",move);
          handle.addEventListener("pointerup",up);
          handle.addEventListener("pointercancel",up);
        });
        handle.addEventListener("dblclick",()=>{
          const key=axis==="v"?spec.wKey:spec.hKey;
          const v=axis==="v"?spec.wVar:spec.hVar;
          delete saved[key];layout.style.removeProperty(v);save();refreshDefaults();reposition();
          if(typeof fitSceneRows==="function")fitSceneRows();
          toast("기본 간격으로 되돌렸습니다");
        });
      }
      drag(sv,"v");drag(sh,"h");
      refreshDefaults();
      reposition();
      if(spec.name==="tornado")window.listWidthAPI.tornado=layout;
      if(spec.name==="logo")window.listWidthAPI.logo=layout;
      if(spec.name==="prod3"&&!window.listWidthAPI.prod3)window.listWidthAPI.prod3=layout;
    });
  }
  window.repositionSplitters=()=>{items.forEach(it=>it.reposition());};
  window.resetSplitterDefaults=()=>{items.forEach(it=>{it.refreshDefaults();it.reposition();});
  };
  window.addEventListener("resize",()=>window.repositionSplitters());
  document.querySelectorAll("#tabs button[data-page]").forEach(b=>{
    b.addEventListener("click",()=>setTimeout(()=>window.repositionSplitters(),30));
  });
  // 페이지 목록 · 로고 목록 상단 ◀ 좁게 / 넓게 ▶ 빠른 폭 조절
  function nudgeList(kind,delta){
    const layout=window.listWidthAPI[kind];if(!layout||!layout._psListWidth)return;
    const w=layout._psSetListWidth(layout._psListWidth()+delta,true);
    if(kind==="tornado"&&typeof fitSceneRows==="function")fitSceneRows();
    if(kind==="logo"&&typeof drawLogoStage==="function"&&$("page-logo")&&$("page-logo").classList.contains("on"))drawLogoStage();
    toast((kind==="logo"?"로고 목록":"페이지 목록")+" 폭 "+w+"px — PVW/PGM 미리보기 크기가 조절됩니다");
    try{localStorage.setItem(KEY,JSON.stringify(saved));}catch(e){}
  }
  const nb=$("btnListNarrow"),wb=$("btnListWide");
  if(nb)nb.addEventListener("click",()=>nudgeList("tornado",-60));
  if(wb)wb.addEventListener("click",()=>nudgeList("tornado",60));
  const lnb=$("btnLogoListNarrow"),lwb=$("btnLogoListWide");
  if(lnb)lnb.addEventListener("click",()=>nudgeList("logo",-60));
  if(lwb)lwb.addEventListener("click",()=>nudgeList("logo",60));
})();
/* ---------- 아래 기본 설정메뉴로 색상·폰트·크기 이동 ---------- */
(function moveToBottom(){
  function group(bottomId,el){
    if(!el)return;
    const box=$(bottomId).querySelector(".cols");
    const wrap=document.createElement("div");
    let prev=el.previousElementSibling;
    // 라벨이 바로 앞에 있으면 같이 옮긴다 (행 전체가 한 묶음이면 행을 옮긴다)
    if(el.classList&&el.classList.contains("row")&&prev&&prev.tagName==="LABEL"){
      wrap.append(prev,el);
    }else if(prev&&prev.tagName==="LABEL"){
      wrap.append(prev,el);
    }else wrap.append(el);
    box.appendChild(wrap);
  }
  // 누끼: 배경색·저장·여러 장·여권사진은 아래 메뉴로
  group("bottomCut",$("bgSwatches"));group("bottomCut",$("outW").closest(".row"));
  group("bottomCut",$("fmt"));group("bottomCut",$("btnSaveCut"));
  group("bottomCut",$("btnBatch"));group("bottomCut",$("btnSaveAllCut"));
  group("bottomCut",$("cutQueue"));group("bottomCut",$("btnGoPassport"));
  // 여권: 배경색·확대·기울기
  group("bottomPass",$("passBg"));group("bottomPass",$("zoom"));group("bottomPass",$("rot"));
  group("bottomPass",$("btnPassOne"));group("bottomPass",$("btnPassSheet"));
  // v1.6.4: 뉴스·예능은 처음부터 하단 세부 설정 공간(detail-cols)에 모든 설정이 배치되어 있다
  if(!document.querySelector("#bottomNews .cols.detail-cols")){
    group("bottomNews",$("nShape"));group("bottomNews",$("nFont"));
    group("bottomNews",$("nAccent").closest(".row"));group("bottomNews",$("nSize"));
    group("bottomNews",$("btnNewsPng").closest(".row"));group("bottomNews",$("btnNewsScene"));
  }
  if(!document.querySelector("#bottomFun .cols.detail-cols")){
    group("bottomFun",$("fFont"));group("bottomFun",$("fSize"));group("bottomFun",$("fStroke"));
    group("bottomFun",$("fFill").closest(".row"));group("bottomFun",$("fX"));group("bottomFun",$("fY"));group("bottomFun",$("fRot"));
    group("bottomFun",$("btnFunPng").closest(".row"));group("bottomFun",$("btnFunScene"));
  }
  // 썸네일: 폰트·크기·색상·위치
  group("bottomThumb",$("tFont"));group("bottomThumb",$("tSize"));
  group("bottomThumb",$("tFill").closest(".row"));group("bottomThumb",$("tPos"));
  group("bottomThumb",$("btnThumb"));group("bottomThumb",$("btnThumbPng"));group("bottomThumb",$("btnThumbScene"));
  // 방송송출 아래 메뉴: 덱링크 설정과 TAKE를 나란히
  const cgBox=$("cgSettingsBox"),cols=$("bottomBroadcast").querySelector(".cols");
  if(cgBox&&cols){
    const takeBox=document.createElement("div");
    let node=[...cgBox.children].find(el=>el.tagName==="H3"&&el.textContent.trim()==="TAKE");
    while(node){const next=node.nextElementSibling;takeBox.appendChild(node);node=next;}
    // 덱링크 설정도 두 칸으로 나눠 아래 메뉴가 넘치지 않게
    const cgBox2=document.createElement("div");
    let node2=[...cgBox.children].find(el=>el.tagName==="LABEL"&&el.textContent.trim()==="방송 포맷");
    while(node2){const next=node2.nextElementSibling;cgBox2.appendChild(node2);node2=next;}
    cols.append(cgBox2,takeBox);
  }
})();
bindDrop("dropCut","fileCut",true);
bindDrop("dropPass","filePass");
bindDrop("dropThumb","fileThumb");
document.addEventListener("dragover",e=>e.preventDefault());
document.addEventListener("drop",e=>e.preventDefault());
/* 누끼: 배경 클릭 / 영역 긁어 남기기·지우기 */
(function cutPointer(){
  const cv=$("cvCut");let pts=null;
  function toCanvas(e){
    const r=cv.getBoundingClientRect();
    return [Math.floor((e.clientX-r.left)/r.width*cv.width),
            Math.floor((e.clientY-r.top)/r.height*cv.height)];
  }
  function clickRemove(x,y){
    const ctx=state.work.getContext("2d");
    const img=ctx.getImageData(0,0,state.work.width,state.work.height);
    const i=(y*state.work.width+x)*4;
    const target=[img.data[i],img.data[i+1],img.data[i+2]];
    state.undo.push(cloneCanvas(state.work));if(state.undo.length>10)state.undo.shift();
    removeColor(img.data,state.work.width,state.work.height,target,
      +$("tol").value*2.55,+$("fea").value*2.55,$("contig").checked,x,y);
    ctx.putImageData(img,0,0);drawCut();drawPass();
    toast("배경을 지웠습니다. 더 지우려면 또 클릭하세요");
  }
  function regionApply(mode){
    const w=state.work.width,h=state.work.height;
    const maskC=mkCanvas(w,h),mx=maskC.getContext("2d",{willReadFrequently:true});
    mx.beginPath();mx.moveTo(pts[0][0],pts[0][1]);
    for(const p of pts.slice(1))mx.lineTo(p[0],p[1]);
    mx.closePath();mx.fillStyle="#fff";mx.fill();
    const mp=mx.getImageData(0,0,w,h).data;
    const mask=new Uint8Array(w*h);
    for(let i=0;i<w*h;i++)mask[i]=mp[i*4+3];
    const ctx=state.work.getContext("2d");
    const img=ctx.getImageData(0,0,w,h);
    state.undo.push(cloneCanvas(state.work));if(state.undo.length>10)state.undo.shift();
    applyRegionMask(img.data,mask,mode);
    ctx.putImageData(img,0,0);drawCut();drawPass();
    toast(mode==="keep"?"긁은 영역만 남겼습니다":"긁은 영역을 지웠습니다");
  }
  cv.addEventListener("pointerdown",e=>{
    if(!state.work){toast("먼저 사진을 열어 주세요");return;}
    const mode=$("cutMode").value,[x,y]=toCanvas(e);
    if(mode==="click"){clickRemove(x,y);return;}
    pts=[[x,y]];cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener("pointermove",e=>{
    if(!pts)return;
    pts.push(toCanvas(e));
    drawCut();
    const ctx=cv.getContext("2d");
    ctx.save();ctx.strokeStyle="#d92d20";ctx.lineWidth=Math.max(2,cv.width/500);
    ctx.setLineDash([10,7]);ctx.beginPath();
    ctx.moveTo(pts[0][0],pts[0][1]);
    for(const p of pts.slice(1))ctx.lineTo(p[0],p[1]);
    ctx.closePath();ctx.stroke();
    ctx.fillStyle="rgba(217,45,32,.14)";ctx.fill();ctx.restore();
  });
  cv.addEventListener("pointerup",()=>{
    if(!pts)return;
    const mode=$("cutMode").value;
    if(pts.length>2)regionApply(mode);else drawCut();
    pts=null;
  });
})();
$("btnUndo").addEventListener("click",()=>{
  const prev=state.undo.pop();if(!prev){toast("되돌릴 게 없습니다");return;}
  state.work=prev;drawCut();drawPass();
});
$("btnReset").addEventListener("click",()=>{
  if(!state.img)return;state.work=cloneCanvas(state.img);state.undo=[];drawCut();drawPass();toast("원본으로 되돌렸습니다");
});
$("bgSwatches").addEventListener("click",e=>{
  const b=e.target.closest("button[data-bg]");if(!b)return;
  state.bg=b.dataset.bg;
  document.querySelectorAll("#bgSwatches button").forEach(x=>x.classList.toggle("on",x===b));
  drawCut();
});
$("btnSaveCut").addEventListener("click",async()=>{
  if(!state.work){toast("먼저 사진을 열어 주세요");return;}
  let out=composite(state.work,state.bg);
  const w=parseInt($("outW").value,10);
  if(w>0&&w!==out.width){
    const h=Math.max(1,Math.round(out.height*w/out.width));
    const c=mkCanvas(w,h);c.getContext("2d").drawImage(out,0,0,w,h);out=c;
  }
  const fmt=$("fmt").value;
  if((fmt==="jpeg")&&state.bg==="transparent")out=composite(out,"#ffffff");
  await saveCanvas(out,fmt,state.name+"_누끼");
});
$("btnBatch").addEventListener("click",()=>$("fileBatch").click());
$("fileBatch").addEventListener("change",e=>{
  const files=[...e.target.files];e.target.value="";
  if(files.length)processCutFiles(files);
});
dragMove($("cvPass"),()=>({x0:state.pass.x,y0:state.pass.y}),(x,y)=>{state.pass.x=x;state.pass.y=y;},()=>drawPass());
$("passBg").addEventListener("click",e=>{
  const b=e.target.closest("button[data-bg]");if(!b)return;
  state.pass.bg=b.dataset.bg;
  document.querySelectorAll("#passBg button").forEach(x=>x.classList.toggle("on",x===b));
  drawPass();
});
$("btnPassOne").addEventListener("click",async()=>{
  if(!state.img){toast("먼저 사진을 열어 주세요");return;}
  const c=mkCanvas(413,531);drawPass(c);await saveCanvas(c,"jpeg","여권사진");
});
$("btnPassSheet").addEventListener("click",async()=>{
  if(!state.img){toast("먼저 사진을 열어 주세요");return;}
  const one=mkCanvas(413,531);drawPass(one);
  const sheet=mkCanvas(1800,1200),x=sheet.getContext("2d");
  x.fillStyle="#fff";x.fillRect(0,0,1800,1200);
  const gapX=(1800-413*4)/5,gapY=(1200-531*2)/3;
  for(let r=0;r<2;r++)for(let col=0;col<4;col++)
    x.drawImage(one,gapX+col*(413+gapX),gapY+r*(531+gapY));
  await saveCanvas(sheet,"jpeg","여권사진_인화용8장");
});
let elIdSeq=0;
/* 변환 템플릿·배경틀 이미지 (templates/ 배경 PNG·JPG·썸네일 등) */
const bgImgCache=new Map();
/* ---------- 뉴스자막 (v1.6.2: 하단 제목바 · 싱크자막 · 로고/움짤 · 글자 스타일) ---------- */
const MULTIWEIGHT_FONTS=new Set(["Pretendard","Noto Sans KR","Nanum Gothic","SUIT","Spoqa Han Sans Neo","LINE Seed KR","Nanum Square Neo"]);
/* v1.6.6: 템플릿·프리셋 이미지(요소 imgSrc·로고)가 늦게 로드되면 현재 화면을 한 번 다시 그린다 */
let _designImgRedrawTimer=null;
$("nSwatches").addEventListener("click",e=>{
  const b=e.target.closest("button[data-c]");if(!b)return;$("nAccent").value=b.dataset.c;
  $("nAccent").dispatchEvent(new Event("input"));
});
$("btnNewsPng").addEventListener("click",()=>saveNews("png"));
$("btnNewsTga").addEventListener("click",()=>saveNews("tga"));
/* ---------- 예능자막 ---------- */
const FUN_STYLES={
  pop:{fill:"#ffe600",line:"#111111",bubble:false},
  bubble:{fill:"#14213d",line:"#14213d",bubble:true},
  shock:{fill:"#ffffff",line:"#d92d20",bubble:false},
  cute:{fill:"#ff5da2",line:"#ffffff",bubble:false},
  clean:{fill:"#ffffff",line:"#14213d",bubble:false},
  neon:{fill:"#39ffdc",line:"#3b0a6d",bubble:false},
};
$("btnFunPng").addEventListener("click",()=>saveFun("png"));
$("btnFunTga").addEventListener("click",()=>saveFun("tga"));
/* ---------- 썸네일 ---------- */
$("tPos").addEventListener("click",e=>{
  const b=e.target.closest("button[data-pos]");if(!b)return;
  state.thumb.pos=b.dataset.pos;
  document.querySelectorAll("#tPos button").forEach(x=>x.classList.toggle("on",x===b));
  drawThumb();
});
$("btnThumb").addEventListener("click",()=>{if(typeof saveThumbJpg==="function")return saveThumbJpg();});
$("btnThumbPng").addEventListener("click",()=>{if(typeof saveThumbPng==="function")return saveThumbPng();});
bindVal("tol","tolVal");
bindVal("fea","feaVal");
bindVal("zoom","zoomVal","%");
bindVal("rot","rotVal","°");
bindVal("nSize","nSizeVal");
bindVal("fSize","fSizeVal");
bindVal("fStroke","fStrokeVal");
bindVal("fX","fXVal","%");
bindVal("fY","fYVal","%");
bindVal("fRot","fRotVal","°");
bindVal("aiSens","aiSensVal");
bindVal("tZoom","tZoomVal","%");
bindVal("tDim","tDimVal","%");
bindVal("tSize","tSizeVal");
["zoom","rot"].forEach(id=>$(id).addEventListener("input",()=>drawPass()));
["nLabel","nTitle","nSub","nName","nRole","nNameDx","nNameDy","nAccent","nFill","nSize","nTrans","nPhoto","nShape","nFont",
 "nLogoPos","nLogoX","nLogoY","nLogoW","nBold","nItalic","nLine","nStroke","nShadow","nSpacing","nAlign"]
  .forEach(id=>{const el=$(id);if(el)el.addEventListener("input",()=>{drawNews();if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();});});
["fText","fSize","fStroke","fFill","fLine","fX","fY","fRot","fPhoto","fFont","fBold","fItalic","fShadow","fSpacing","fAlign"]
  .forEach(id=>{const el=$(id);if(el)el.addEventListener("input",()=>{drawFun();if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();});});
["tTitle","tBadge","tSize","tFill","tAccent","tZoom","tDim","tFont","tBold","tItalic","tShadow","tLine","tStroke","tSpacing","tAlign"]
  .forEach(id=>{const el=$(id);if(el)el.addEventListener("input",()=>drawThumb());});
/* ---------- 폰트 · 템플릿 ----------
   템플릿(프리셋)을 골라 글자만 바꾸고, 장면(페이지)을
   순서대로 쌓아 한꺼번에 내보내는 흐름으로 만들었다. */
/* v1.6.0 기본 탑재 한국어 폰트 42종 (OFL 등 무료 라이선스 · woff2 서브셋) — 카테고리별 드롭다운 + 미리보기 */
const FONTS=[
 {name:"Pretendard",category:"고딕 (기본)"},{name:"Noto Sans KR",category:"고딕 (기본)"},{name:"Nanum Gothic",category:"고딕 (기본)"},
 {name:"IBM Plex Sans KR",category:"고딕 (기본)"},{name:"Gowun Dodum",category:"고딕 (기본)"},{name:"Nanum Gothic Coding",category:"고딕 (기본)"},
 {name:"SUIT",category:"고딕 (기본)"},{name:"Spoqa Han Sans Neo",category:"고딕 (기본)"},{name:"LINE Seed KR",category:"고딕 (기본)"},
 {name:"Nanum Square Neo",category:"고딕 (기본)"},
 {name:"Noto Serif KR",category:"명조 · 바탕"},{name:"Nanum Myeongjo",category:"명조 · 바탕"},{name:"Gowun Batang",category:"명조 · 바탕"},
 {name:"Hahmlet",category:"명조 · 바탕"},{name:"Song Myung",category:"명조 · 바탕"},{name:"Diphylleia",category:"명조 · 바탕"},
 {name:"MaruBuri",category:"명조 · 바탕"},{name:"Black And White Picture",category:"명조 · 바탕"},{name:"Grandiflora One",category:"명조 · 바탕"},
 {name:"Black Han Sans",category:"제목 · 임팩트"},{name:"Do Hyeon",category:"제목 · 임팩트"},{name:"Bagel Fat One",category:"제목 · 임팩트"},
 {name:"Gasoek One",category:"제목 · 임팩트"},{name:"Orbit",category:"제목 · 임팩트"},{name:"Gugi",category:"제목 · 임팩트"},
 {name:"Stylish",category:"제목 · 임팩트"},{name:"Dokdo",category:"제목 · 임팩트"},{name:"Single Day",category:"제목 · 임팩트"},
 {name:"Moirai One",category:"제목 · 임팩트"},
 {name:"Jua",category:"손글씨 · 귀여움"},{name:"Nanum Pen Script",category:"손글씨 · 귀여움"},{name:"Nanum Brush Script",category:"손글씨 · 귀여움"},
 {name:"Cute Font",category:"손글씨 · 귀여움"},{name:"Poor Story",category:"손글씨 · 귀여움"},{name:"Yeon Sung",category:"손글씨 · 귀여움"},
 {name:"Gaegu",category:"손글씨 · 귀여움"},{name:"Dongle",category:"손글씨 · 귀여움"},{name:"Hi Melody",category:"손글씨 · 귀여움"},
 {name:"Gamja Flower",category:"손글씨 · 귀여움"},{name:"East Sea Dokdo",category:"손글씨 · 귀여움"},{name:"Kirang Haerang",category:"손글씨 · 귀여움"},
 {name:"Sunflower",category:"손글씨 · 귀여움"},
];
let USER_FONTS=[];
const FONT_CATS=["고딕 (기본)","명조 · 바탕","제목 · 임팩트","손글씨 · 귀여움","내가 추가한 폰트"];
window.addUserFontFiles=addUserFontFiles;
refreshFontSelects();
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>drawAll());
/* v1.6.2 뉴스 자막 템플릿: 방송사별 이름 대신 실제 방송 자막 '형태' 6종 (1열 버튼) */
const NEWS_TEMPLATES=[
 {id:"lower",name:"하단 제목바",accent:"#0d2658",fill:"#0d2658",shape:"lower",font:"Pretendard",label:"프라임뉴스",
  sampleTitle:"시, 인허가 난제 해결.. 현대차, 3천억 원 투입"},
 {id:"sync",name:"싱크자막",accent:"#0d2658",fill:"#0d2658",shape:"sync",font:"Pretendard",label:"프라임뉴스",
  sampleTitle:"이는 울산의 미래 모빌리티 제조 혁신, 그리고 미래차 생태계\n조성에 크게 기여하면서 지역 경제 전반에 큰 활력이 될 것입니다.",
  sampleName:"서남교",sampleRole:"울산시 행정부시장"},
 {id:"breaking",name:"속보 바",accent:"#d92d20",fill:"#ffffff",shape:"breaking",font:"Pretendard",label:"속보"},
 {id:"name",name:"이름자막",accent:"#0d2658",fill:"#ffffff",shape:"name",font:"Pretendard",label:"현장"},
 {id:"info",name:"정보 박스",accent:"#0b4ea2",fill:"#101c30",shape:"info",font:"Noto Sans KR",label:"정보"},
 {id:"tornado",name:"기본 하단바",accent:"#123a7d",fill:"#ffffff",shape:"tornado",font:"Pretendard",label:"뉴스"},
];
const FUN_TEMPLATES=[
 {id:"runningman",name:"런닝맨",fill:"#ffe600",line:"#111111",font:"Black Han Sans",size:170,stroke:20,rot:-3,bubble:false},
 {id:"1bak2il",name:"1박 2일",fill:"#ffffff",line:"#0b6e2f",font:"Jua",size:160,stroke:18,rot:-2,bubble:false},
 {id:"honjasan",name:"나 혼자 산다",fill:"#ffffff",line:"#14213d",font:"Do Hyeon",size:140,stroke:14,rot:0,bubble:true},
 {id:"youquiz",name:"유 퀴즈",fill:"#14213d",line:"#14213d",font:"Jua",size:130,stroke:0,rot:0,bubble:true},
 {id:"nolmyeon",name:"놀면 뭐하니?",fill:"#ff5da2",line:"#ffffff",font:"Black Han Sans",size:160,stroke:16,rot:-4,bubble:false},
 {id:"jeonchamsi",name:"전지적 참견 시점",fill:"#ffffff",line:"#d92d20",font:"Black Han Sans",size:150,stroke:18,rot:-2,bubble:false},
 {id:"misery",name:"미운 우리 새끼",fill:"#ffb6d9",line:"#5b2a86",font:"Jua",size:140,stroke:14,rot:2,bubble:false},
 {id:"solo",name:"나는 SOLO",fill:"#ffffff",line:"#0d4fa8",font:"Pretendard",size:140,stroke:16,rot:0,bubble:false},
 {id:"earth",name:"지구오락실",fill:"#39ffdc",line:"#3b0a6d",font:"Black Han Sans",size:160,stroke:18,rot:-3,bubble:false},
 {id:"blackwhite",name:"흑백요리사",fill:"#ffffff",line:"#000000",font:"Noto Sans KR",size:150,stroke:20,rot:0,bubble:false},
 {id:"tornado3d",name:"3D 입체 자막",fill:"#ffe600",line:"#123a7d",font:"Black Han Sans",size:180,stroke:22,rot:-3,bubble:false},
 {id:"pop",name:"노랑 팝",fill:"#ffe600",line:"#111111",font:"Black Han Sans",size:150,stroke:18,rot:-3,bubble:false},
];
for(const t of FUN_TEMPLATES)FUN_STYLES[t.id]={fill:t.fill,line:t.line,bubble:t.bubble};
/* v1.6.7: 예능 프로그램별 세부 스타일 묶음 (프로그램 선택 시 5종 카드 펼침 → 즉시 적용 · 세트 전체 목록 추가)
   대상 7개 프로그램: 런닝맨 · 1박 2일 · 나 혼자 산다 · 유 퀴즈 · 놀면 뭐하니? · 전지적 참견 시점 · 미운 우리 새끼 */
const FUN_PACK_META={
  runningman:{badge:"#런닝맨 · 촬영장",badgeBg:"#ffe600",badgeFg:"#111111",accent:"#ff3b30",nameBg:"#111111",nameFg:"#ffe600",
    name:"홍길동",role:"MC · 게스트",mtitle:"오늘의 미션",mbody:"★ 10개 성공!",reaction:"헉!!\n대박",reactRot:"-7"},
  "1bak2il":{badge:"#1박2일 · 여행지",badgeBg:"#0b6e2f",badgeFg:"#ffffff",accent:"#ffd166",nameBg:"#ffffff",nameFg:"#0b6e2f",
    name:"홍길동",role:"멤버 · 여행팀",mtitle:"1박 2일 미션",mbody:"복불복 도전 중",reaction:"우와~!",reactRot:"-5"},
  honjasan:{badge:"#나는 혼자 산다 · 집",badgeBg:"#14213d",badgeFg:"#ffffff",accent:"#ff5da2",nameBg:"#14213d",nameFg:"#ffffff",
    name:"홍길동",role:"출연자 · 일상",mtitle:"이번 주 미션",mbody:"냉장고 정리 완료",reaction:"완전 대박",reactRot:"-3"},
  youquiz:{badge:"#유 퀴즈 · 스튜디오",badgeBg:"#14213d",badgeFg:"#ffffff",accent:"#ffd166",nameBg:"#ffffff",nameFg:"#14213d",
    name:"홍길동",role:"퀴즈 도전자",mtitle:"오늘의 퀴즈",mbody:"정답은 ③번!",reaction:"정답!!",reactRot:"0"},
  nolmyeon:{badge:"#놀면 뭐하니 · 야외",badgeBg:"#ff5da2",badgeFg:"#ffffff",accent:"#ffe600",nameBg:"#ffffff",nameFg:"#ff5da2",
    name:"홍길동",role:"놀이 팀장",mtitle:"놀이 미션",mbody:"점수 90점 달성",reaction:"미쳤다!!",reactRot:"-6"},
  jeonchamsi:{badge:"#전지적 참견 시점 · 관찰",badgeBg:"#d92d20",badgeFg:"#ffffff",accent:"#ffd166",nameBg:"#ffffff",nameFg:"#d92d20",
    name:"홍길동",role:"출연자 · 매니저",mtitle:"관전 포인트",mbody:"점수 8점 / 10점",reaction:"어머!!",reactRot:"-4"},
  misery:{badge:"#미운 우리 새끼 · 거실",badgeBg:"#5b2a86",badgeFg:"#ffffff",accent:"#ffb6d9",nameBg:"#5b2a86",nameFg:"#ffb6d9",
    name:"홍길동",role:"아들 · 엄마",mtitle:"오늘의 점수",mbody:"칭찬 5개 획득",reaction:"깜짝!!",reactRot:"-2"}
};
const FUN_PACKS=_buildFunPacks();
if($("btnFunPackAll"))$("btnFunPackAll").addEventListener("click",()=>addFunPackAll($("btnFunPackAll").dataset.pack||state.funTpl));
/* 스크롤(하단 띠자막) 템플릿 — 상단 ↔ 스크롤 탭에서 편집 */
const SCROLL_TEMPLATES=[
 {id:"scroll_lower",name:"하단 스크롤",label:"UBC",accent:"#0b4ea2",bg:"#0a1a33",color:"#ffffff",speed:5,dir:"left",size:56,
  text:"UBC 울산방송입니다. 시청해 주셔서 감사합니다."},
 {id:"scroll_breaking",name:"속보 스크롤",label:"속보",accent:"#7a0f09",bg:"#c81e1e",color:"#fff3b0",speed:8,dir:"left",size:60,
  text:"속보 — 긴급 뉴스가 도착하는 대로 전해 드립니다."},
];
const SCROLL_FIELDS=["scLabel","scAccent","ovTickerText","scSpeed","scDir","scBg","scColor","scSize","scRepeat",
  "scFont","scBold","scItalic","scLine","scStroke","scShadow","scSpacing","scAlign"];
const SCROLL_DEFAULTS={scLabel:"UBC",scAccent:"#0b4ea2",ovTickerText:"",scSpeed:"5",scDir:"left",scBg:"#0a1a33",
  scColor:"#ffffff",scSize:"56",scRepeat:"2",scFont:"Pretendard",scBold:false,scItalic:false,scLine:"#101820",scStroke:"0",
  scShadow:false,scSpacing:"0",scAlign:"left"};
const NEWS_DEFAULTS={nLabel:"프라임뉴스",nTitle:"",nSub:"",nName:"",nRole:"",nNameDx:"0",nNameDy:"0",nAccent:"#0d2658",nFill:"#0d2658",nSize:"64",
  nShape:"lower",nFont:"Pretendard",nTrans:true,nPhoto:false,nBg:"",nPosX:"50",nPosY:"80",
  nLogoImg:"",nLogoPos:"leftblock",nLogoX:"64",nLogoY:"48",nLogoW:"200",
  nBold:false,nItalic:false,nLine:"#101c30",nStroke:"0",nShadow:false,nSpacing:"0",nAlign:"left"};
const FUN_DEFAULTS={fText:"",fSize:"150",fStroke:"18",fFill:"#ffe600",fLine:"#111111",fX:"50",fY:"78",fRot:"-3",
  fPhoto:false,fFont:"Black Han Sans",fBg:"",fBold:false,fItalic:false,fShadow:false,fSpacing:"0",fAlign:"center"};
const THUMB_DEFAULTS={tTitle:"",tBadge:"",tSize:"150",tFill:"#ffffff",tAccent:"#f5b301",tZoom:"100",tDim:"35",tFont:"Pretendard",
  tBold:false,tItalic:false,tShadow:false,tLine:"#0a101e",tStroke:"0",tSpacing:"0",tAlign:"left",
  tRatio:"16x9_720",tTemplate:"news",tBgMode:"gradient",tBg1:"#0b4ea2",tBg2:"#14213d",tBlur:"0",
  tSpeedLines:false,tSpeedColor:"#ffffff",tSpeedStrength:"55",tVignette:false};
renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
renderTplButtons("funTpl",FUN_TEMPLATES,state.funTpl);
if(typeof renderFunPack==="function")renderFunPack(state.funTpl);
$("newsTpl").addEventListener("click",e=>{
  const b=e.target.closest("button[data-tpl]");if(!b)return;
  const t=NEWS_TEMPLATES.find(x=>x.id===b.dataset.tpl);if(t)applyNewsTemplate(t);
});
$("funTpl").addEventListener("click",e=>{
  const b=e.target.closest("button[data-tpl]");if(!b)return;
  const t=FUN_TEMPLATES.find(x=>x.id===b.dataset.tpl);if(t){
    applyFunTemplate(t);
    /* v1.6.7: 프로그램을 고르면 그 아래 세부 스타일 카드 묶음이 보이도록 패널을 맞춰 스크롤 */
    const pb=$("funPackBox");
    if(pb&&pb.scrollIntoView)try{pb.scrollIntoView({block:"nearest"});}catch(err){}
  }
});
/* ---------- 설정 스냅샷 · 내 템플릿 저장 ---------- */
const NEWS_FIELDS=["nLabel","nTitle","nSub","nName","nRole","nNameDx","nNameDy","nAccent","nFill","nSize","nShape","nFont","nTrans","nPhoto",
  "nBg","nPosX","nPosY","nLogoImg","nLogoPos","nLogoX","nLogoY","nLogoW",
  "nBold","nItalic","nLine","nStroke","nShadow","nSpacing","nAlign"];
const FUN_FIELDS=["fText","fSize","fStroke","fFill","fLine","fX","fY","fRot","fPhoto","fFont","fBg",
  "fBold","fItalic","fShadow","fSpacing","fAlign"];
const THUMB_FIELDS=["tTitle","tBadge","tSize","tFill","tAccent","tZoom","tDim","tFont",
  "tBold","tItalic","tShadow","tLine","tStroke","tSpacing","tAlign",
  "tRatio","tTemplate","tBgMode","tBg1","tBg2","tBlur","tSpeedLines","tSpeedColor","tSpeedStrength","tVignette"];
/* v1.6.6: QuotaExceededError 를 조용히 삼키지 않고 사용자에게 토스트로 알린다 */
let storeQuotaWarnAt=0;
wireMyTpl("news");
wireMyTpl("fun");
/* ---------- AI 자동 누끼 (BiRefNet lite · MIT) ----------
   모델은 처음 한 번만 내려받아 브라우저 보관함에 두고 재사용한다.
   WebGPU가 있으면 768, 없으면 WASM 512로 돌린다. 사진은 밖으로 안 나간다. */
const AI_MODELS={
  webgpu:{size:768,url:"https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/main/birefnet_lite_768_fp16w.onnx"},
  wasm:{size:512,url:"https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/main/birefnet_lite_512_fp16w.onnx"},
};
let aiSessionPromise=null;
$("btnAiCut").addEventListener("click",async()=>{
  if(!state.img){toast("먼저 사진을 열어 주세요");return;}
  const btn=$("btnAiCut");btn.disabled=true;btn.textContent="🤖 AI 누끼 따는 중…";
  try{
    state.undo.push(cloneCanvas(state.work));if(state.undo.length>10)state.undo.shift();
    state.work=await autoCutCanvas(state.img);
    drawCut();drawPass();toast("AI 자동 누끼 완료");
  }finally{btn.disabled=false;btn.textContent="🤖 AI 자동 누끼";}
});
$("btnSaveAllCut").addEventListener("click",async()=>{
  for(let i=0;i<state.cutQueue.length;i++){
    aiProgress((i+1)/state.cutQueue.length,"하나하나 저장 중… "+(i+1)+" / "+state.cutQueue.length);
    await saveQueueItem(i);
    await new Promise(r=>setTimeout(r,450));
  }
  aiProgress(null,"전부 하나하나 저장했습니다 ("+state.cutQueue.length+"장)");
});
$("btnPageUrl").addEventListener("click",async()=>{
  const url=$("pageUrl").value.trim();
  if(!url){toast("웹페이지 주소를 입력하세요");return;}
  const btn=$("btnPageUrl");btn.disabled=true;
  try{
    aiProgress(0,"웹페이지에서 이미지 찾는 중…");
    const r=await fetch("/api/webpage",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({url})});
    const data=await r.json();
    if(!data.ok)throw new Error(data.error||"가져오지 못했습니다");
    if(!data.images.length){aiProgress(null,"이 페이지에서 이미지를 찾지 못했습니다");return;}
    aiProgress(0,"이미지 "+data.images.length+"장 발견 — AI 자동 누끼 시작");
    let done=0,failed=0;
    for(const imgUrl of data.images){
      aiProgress(done/data.images.length,"가져와서 AI 누끼 중… "+(done+1)+" / "+data.images.length);
      try{
        const resp=await fetch("/api/fetch?url="+encodeURIComponent(imgUrl));
        if(!resp.ok)throw new Error("fetch "+resp.status);
        const blob=await resp.blob();
        const name=decodeURIComponent((new URL(imgUrl).pathname.split("/").pop()||"web-image"));
        const c=await fileToCanvas(new File([blob],name,{type:blob.type}));
        if(c.width<40||c.height<40){failed++;done++;continue;} // 아이콘·추적 픽셀 제외
        if(!state.img)state.img=c;
        const result=await queueCutCanvas(c,name);
        if(done===0){state.work=result;drawCut();drawPass();}
      }catch(err){failed++;}
      done++;
    }
    aiProgress(null,"웹페이지 자동 누끼 완료: "+(done-failed)+"장"+(failed?" (건너뜀 "+failed+"장)":""));
    toast("자동 누끼 완료 "+(done-failed)+"장");
  }catch(err){aiProgress(null,"가져오기 실패: "+err.message);toast("가져오기 실패: "+err.message);}
  finally{btn.disabled=false;}
});
$("pageUrl").addEventListener("keydown",e=>{if(e.key==="Enter")$("btnPageUrl").click();});
document.addEventListener("paste",e=>{
  const files=[...((e.clipboardData&&e.clipboardData.files)||[])].filter(f=>f&&f.type&&f.type.startsWith("image/"));
  const page=(document.querySelector(".page.on")||{id:""}).id.replace("page-","");
  if(files.length){
    e.preventDefault();
    if(page==="news"||page==="fun"){
      // v1.6.4: 작업창에서 Ctrl+V → 누끼·복사한 이미지를 이미지 요소로 붙여 넣기
      const r=new FileReader();
      r.onload=()=>{addImageElementToType(page,r.result,true);};
      r.readAsDataURL(files[0]);
      return;
    }
    const named=files.map((f,i)=>new File([f],"캡처"+(files.length>1?String(i+1):"")+".png",{type:f.type}));
    processCutFiles(named);
    return;
  }
  // 이미지 파일이 없는 붙여넣기: 글자 입력칸에서는 평소처럼 글자만 붙여넣는다
  const ae=document.activeElement;
  const editable=ae&&(["input","textarea"].includes((ae.tagName||"").toLowerCase())||ae.isContentEditable);
  if(editable)return;
  if(page==="news"||page==="fun"){
    if(typeof state.clipImg==="string"&&state.clipImg){
      e.preventDefault();addImageElementToType(page,state.clipImg,true);return;
    }
    if(state.clipEl){e.preventDefault();if(typeof pasteElementCopy==="function")pasteElementCopy(page);}
  }
});
/* ---------- 장면 플레이리스트 (썸네일 목록, Play-Recoder 방식) ---------- */
const SCENE_MAX=500;
const SCENE_DEFS={
  news:{label:"뉴스자막",fields:NEWS_FIELDS,tab:"news",w:1920,h:1080},
  fun:{label:"예능자막",fields:FUN_FIELDS,tab:"fun",w:1920,h:1080},
  scroll:{label:"스크롤",fields:SCROLL_FIELDS,tab:"scroll",w:1920,h:1080},
  thumb:{label:"썸네일",fields:THUMB_FIELDS,tab:"thumb",w:1280,h:720},
};
var ATTR_TYPES={
  news:{font:"nFont", size:"nSize",  color:"nAccent", fill:"nFill", line:"nLine", stroke:"nStroke"},
  fun: {font:"fFont", size:"fSize",  color:"fFill",  stroke:"fStroke", line:"fLine"},
  thumb:{font:"tFont",size:"tSize",  color:"tFill", line:"tLine", stroke:"tStroke"},
  scroll:{font:"scFont",size:"scSize",color:"scColor", line:"scLine", stroke:"scStroke", accent:"scAccent"},
};
/* v1.6.2 글자 스타일 속성 매핑 (B·I·그림자·테두리·자간·정렬) */
var STYLE_FIELDS={
  news:{bold:"nBold",italic:"nItalic",shadow:"nShadow",fill:"nFill",line:"nLine",stroke:"nStroke",spacing:"nSpacing",align:"nAlign",font:"nFont",size:"nSize",accent:"nAccent"},
  fun:{bold:"fBold",italic:"fItalic",shadow:"fShadow",fill:"fFill",line:"fLine",stroke:"fStroke",spacing:"fSpacing",align:"fAlign",font:"fFont",size:"fSize",accent:""},
  thumb:{bold:"tBold",italic:"tItalic",shadow:"tShadow",fill:"tFill",line:"tLine",stroke:"tStroke",spacing:"tSpacing",align:"tAlign",font:"tFont",size:"tSize",accent:"tAccent"},
  scroll:{bold:"scBold",italic:"scItalic",shadow:"scShadow",fill:"scColor",line:"scLine",stroke:"scStroke",spacing:"scSpacing",align:"scAlign",font:"scFont",size:"scSize",accent:"scAccent"},
};
var ATTR_PALETTE=[["#ffffff","흰색"],["#000000","검정"],["#ffe600","노랑"],["#ffcc00","금색"],["#1f6fff","파랑"],["#0d2658","남색"],["#d92d20","빨강"],["#f26522","주황"],["#12805c","초록"],["#00b7c3","하늘"],["#ff5da2","분홍"],["#7a3fd0","보라"],["#8b98a8","회색"],["#101820","먹색"]];
var ATTR_COLOR_TARGETS={news:["fill","line","accent"],fun:["fill","line"],thumb:["fill","line","accent"],scroll:["fill","line","accent"]};
var SHORTCUT_DEFAULTS={standby:"Enter",take:"Space",clear:"Escape",clock:"F7",weather:"F8"};
var SHORTCUTS=Object.assign({},SHORTCUT_DEFAULTS);
var SHORTCUT_WARNINGS=[];
var SHORTCUT_ACTION_NAMES={standby:"스탠바이",take:"TAKE",clear:"화면 비우기",clock:"시계",weather:"날씨"};
/* v1.6.5: 기존 저장 단축키 마이그레이션 — 예전 기본값은 clock:F7 · logo:F8 이었다.
   v1.6.11: F9 로고 레이어를 방송송출에서 제거 — 예전 logo 키는 버리고 날씨(F8)만 옮긴다.
   v1.6.6: 중복 단축키를 검사해 자동으로 충돌을 풀고(fixed) 경고를 남긴다. */
try{
  const __sv=JSON.parse(localStorage.getItem("photoshop-shortcuts")||"{}");
  let __migrated=false;
  if(__sv&&typeof __sv==="object"){
    if(__sv.weather===undefined&&__sv.logo==="F8"){__sv.weather="F8";__migrated=true;}
    if("logo" in __sv){delete __sv.logo;__migrated=true;}
  }
  const __clean=(typeof sanitizeShortcuts==="function")?sanitizeShortcuts(__sv,SHORTCUT_DEFAULTS):{shortcuts:Object.assign({},SHORTCUT_DEFAULTS),fixed:[]};
  SHORTCUTS=Object.assign({},SHORTCUT_DEFAULTS,__clean.shortcuts);
  if(!SHORTCUTS.weather)SHORTCUTS.weather=SHORTCUT_DEFAULTS.weather;
  if(__clean.fixed&&__clean.fixed.length){
    SHORTCUT_WARNINGS=__clean.fixed.map(f=>(SHORTCUT_ACTION_NAMES[f.action]||f.action)+" "+(f.from||"-")+" → "+f.to);
    __migrated=true;
  }
  if(__migrated)localStorage.setItem("photoshop-shortcuts",JSON.stringify(SHORTCUTS));
}catch(e){}
setTimeout(()=>{if(SHORTCUT_WARNINGS.length){try{toast("⚠ 단축키 겹침을 자동으로 정리했습니다: "+SHORTCUT_WARNINGS.join(", "));}catch(err){}}},1200);
/* 장면 썸네일: 실제 자막을 작게 그려 캐시한다 (내용이 바뀐 장면만 다시 그림) */
const sceneThumbCache=new Map();
/* v1.6.3: 100장 이상 목록을 한 번에 불러올 때 한 프레임에 모든 썸네일을 그리면
   Chromium 렌더러가 버겁다. 위쪽 보이는 줄부터 먼저 그리고, 나머지는 작은 배치로
   나눠 이어 그린다. */
const THUMB_SYNC_BUDGET=24,THUMB_FILL_PER_TICK=12;
let thumbFillTimer=null;
if(document.fonts&&document.fonts.ready){
  document.fonts.ready.then(()=>{sceneThumbCache.clear();renderScenes();});
}
if(window.ResizeObserver)new ResizeObserver(()=>fitSceneRows()).observe($("sceneList"));
window.addEventListener("resize",fitSceneRows);
/* ---------- 급한 수정: 방송송출 화면에서 선택 장면을 바로 고친다 ---------- */
const QUICK_FIELDS={
  news:[["nLabel","라벨",3],["nTitle","제목",9],["nSub","부제",6],["nName","이름",3],["nRole","직함",3]],
  fun:[["fText","자막 글자",12]],
  scroll:[["scLabel","라벨",3],["ovTickerText","스크롤 문구",9]],
  thumb:[["tTitle","큰 제목",8],["tBadge","배지",4]],
};
const QUICK_MAIN_FIELD={news:"nTitle",fun:"fText",scroll:"ovTickerText",thumb:"tTitle"};
let quickBuiltFor="";
let quickTimer=null;
/* v1.6.7: 방송송출 · 제작 탭 · 로고 목록 공통 마우스 드래그 순서 변경 (삽입선 표시) */
let listDragInfo=null;
(function wireListDragReorder(){
  const ROW_SEL="#sceneList .scene, #newsSceneList .prow, #funSceneList .prow, #scrollSceneList .prow, #logoItemList .logo-item";
  const ZONE_SEL="#sceneList, #newsSceneList, #funSceneList, #scrollSceneList, #logoItemList";
  const zoneOf=el=>el&&el.closest?el.closest(ZONE_SEL):null;
  const rowOf=t=>t&&t.closest?t.closest(ROW_SEL):null;
  document.addEventListener("dragstart",e=>{
    const row=rowOf(e.target);if(!row)return;
    const zone=zoneOf(row);if(!zone)return;
    listDragInfo={zone,row,isLogo:zone.id==="logoItemList"};
    try{e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",row.dataset.i||row.dataset.id||"");}catch(err){}
    row.classList.add("dragging");
  });
  document.addEventListener("dragover",e=>{
    if(!listDragInfo)return;
    const over=rowOf(e.target);if(!over||zoneOf(over)!==listDragInfo.zone)return;
    e.preventDefault();
    try{e.dataTransfer.dropEffect="move";}catch(err){}
    document.querySelectorAll(".drag-insert-before,.drag-insert-after").forEach(el=>{if(el!==over)el.classList.remove("drag-insert-before","drag-insert-after");});
    const r=over.getBoundingClientRect();
    const after=+e.clientY>r.top+r.height/2;
    over.classList.toggle("drag-insert-before",!after);
    over.classList.toggle("drag-insert-after",after);
  });
  document.addEventListener("drop",e=>{
    if(!listDragInfo)return;
    const over=rowOf(e.target);
    if(!over||zoneOf(over)!==listDragInfo.zone){clearListDragMarks();listDragInfo=null;return;}
    e.preventDefault();
    const r=over.getBoundingClientRect();
    const after=+e.clientY>r.top+r.height/2;
    const info=listDragInfo;listDragInfo=null;
    info.row.classList.remove("dragging");
    const marks=document.querySelectorAll(".drag-insert-before,.drag-insert-after");
    marks.forEach(el=>{if(el!==over)el.classList.remove("drag-insert-before","drag-insert-after");});
    const overMark=over.classList.contains(after?"drag-insert-after":"drag-insert-before");
    clearListDragMarks();
    if(info.isLogo){
      const items=state.logoItems||[];
      const from=items.findIndex(x=>x&&x.id===info.row.dataset.id);
      const tj=items.findIndex(x=>x&&x.id===over.dataset.id);
      if(from<0||tj<0||from===tj)return;
      const to=after?(from<tj?tj:tj+1):(from<tj?tj-1:tj);
      if(to!==from){reorderLogoItems(from,to);toast("로고 슬롯 순서를 옮겼습니다 ("+(to+1)+"번)");}
      return;
    }
    const from=+info.row.dataset.i,tj=+over.dataset.i;
    if(!isFinite(from)||!isFinite(tj)||from===tj)return;
    const to=after?(from<tj?tj:tj+1):(from<tj?tj-1:tj);
    if(to!==from)reorderScenes(from,to);
  });
  document.addEventListener("dragend",()=>{clearListDragMarks();listDragInfo=null;});
})();
$("btnNewBlankPage").addEventListener("click",()=>addBlankScene("news"));
$("btnNewBlankFunPage").addEventListener("click",()=>addBlankScene("fun"));
$("btnNewsScene").addEventListener("click",()=>addScene("news"));
$("btnFunScene").addEventListener("click",()=>addScene("fun"));
$("btnThumbScene").addEventListener("click",()=>addScene("thumb"));
$("btnSceneDup").addEventListener("click",()=>{
  if(!state.scenes.length){toast("복제할 장면이 없습니다");return;}dupScene(state.cgCursor||0);
});
$("btnSceneUp").addEventListener("click",()=>moveScene(state.cgCursor||0,-1));
$("btnSceneDown").addEventListener("click",()=>moveScene(state.cgCursor||0,1));
$("btnSceneDel").addEventListener("click",()=>{
  if(state.scenes.length)delScene(state.cgCursor||0);
});
$("btnSceneClear").addEventListener("click",()=>{
  if(!state.scenes.length)return;
  if(!confirm("장면 "+state.scenes.length+"장을 전부 지울까요?"))return;
  const prevPgm=pgmScene(),wasPgm=state.cgPgm>=0;
  state.scenes=[];state.editingScene=-1;state.prodEditing=null;state.quickLoaded=-1;
  state.cgPreview=0;state.cgPreviewId=null;state.cgCursor=0;state.cgCursorId=null;
  state.cgPgm=-1;state.cgPgmId=null;
  state.cgPgmHeld=(state.cgRunning&&prevPgm&&wasPgm)?prevPgm:null;
  persistScenes();renderScenes();drawCgPvw();
});
/* 편집 중인 장면은 입력할 때마다 자동 저장 */
document.addEventListener("input",e=>{
  if(state.applyingScene)return;
  const i=state.editingScene;if(i<0||!state.scenes[i])return;
  const type=state.scenes[i].type;
  if(e.target&&SCENE_DEFS[type].fields.includes(e.target.id)){
    const prev=state.scenes[i];
    const snap=snapshotScene(type);
    snap.id=prev.id||newSceneId();     // v1.6.3: 편집해도 장면 id는 유지 (PGM/PVW 추적)
    if(prev.layout)snap.layout=prev.layout;
    if(prev.cue)snap.cue=prev.cue;
    if(Array.isArray(prev.elements))snap.elements=prev.elements;   // v1.6.4: 디자인 요소 유지
    if(prev.spans&&typeof prev.spans==="object")snap.spans=prev.spans;   // v1.6.5: 부분 서식 유지
    state.scenes[i]=snap;persistScenes();renderScenes();
  }
});
$("btnSceneExport").addEventListener("click",()=>exportScenes(false));
$("btnSceneExportEach").addEventListener("click",()=>exportScenes(true));
$("btnSceneSaveFile").addEventListener("click",()=>{
  download(new Blob([JSON.stringify({app:"PhotoShop",scenes:state.scenes},null,2)],
    {type:"application/json"}),"장면목록.json");
});
$("btnSceneLoadFile").addEventListener("click",()=>$("sceneFile").click());
$("sceneFile").addEventListener("change",async e=>{
  const f=e.target.files[0];e.target.value="";if(!f)return;
  await loadSceneListFile(f);
});
state.scenes=loadStore("photoshop-scenes",[]).filter(s=>s&&SCENE_DEFS[s.type]).slice(0,SCENE_MAX);
ensureSceneIds(state.scenes);
sceneIdSeqInit();
/* v1.8.6: 저장 실패 배너·서버 자동 백업/복구 초기 상태 — 첫 실행 샘플을 덮어쓰기 전에 서버 백업을 먼저 확인한다 */
state.storeFailedKeys=new Set();
state.scenesSavedAt=+(loadStore(SCENES_STAMP_KEY,0)||0);
state.bootScenesEmpty=!state.scenes.length;
state.storeBackupHold=true;
state.storeSaveFailed=false;state.storeBackupOk=false;state.storeBackupError="";
/* 첫 실행(저장된 목록 없음): 예시 페이지 3장(뉴스 UBC · 하단 스크롤 · 예능)을 넣어 둔다 */
try{
  if(localStorage.getItem("photoshop-scenes")===null&&!state.scenes.length){
    const t=NEWS_TEMPLATES.find(x=>x.id==="lower")||NEWS_TEMPLATES[0];
    state.newsTpl=(NEWS_TEMPLATES[0]&&NEWS_TEMPLATES[0].id)||"lower";
    applyFields(NEWS_DEFAULTS,true);
    $("nAccent").value=t.accent;$("nFill").value=t.fill||"#0d2658";$("nShape").value=t.shape;
    $("nFont").value=t.font;$("nLabel").value=t.label||"프라임뉴스";
    resetNewsExtras();
    $("nTitle").value="시, 인허가 난제 해결.. 현대차, 3천억 원 투입";$("nSub").value="울산시 · 현대차 투자 협약";
    $("nName").value="홍길동";$("nRole").value="기자";
    const s1=snapshotScene("news");
    const s2=scrollSceneFromTemplate(SCROLL_TEMPLATES[0]);
    if($("fBg"))$("fBg").value="";
    const s3={type:"fun",tpl:"runningman",fields:collectFields(FUN_FIELDS)};
    state.scenes=[s1,s2,s3];
    persistScenes();
  }
}catch(e){}
renderScenes();
/* v1.8.6: 로컬 장면이 비었거나 서버 백업이 더 최신이면 서버 백업에서 복구하고, 아니면 현재 목록을 백업에 반영한다 */
try{if(typeof initSceneBackupRestore==="function")initSceneBackupRestore();}catch(e){}
try{
  const __btnRestore=$("btnStoreRestore");
  if(__btnRestore)__btnRestore.addEventListener("click",()=>{restoreScenesFromServerBackup(true);});
}catch(e){}
$("btnTplAdd").addEventListener("click",()=>{
  const [kind,key]=($("tplPick").value||"news:ubc").split(":");
  let type="news";
  if(kind==="scroll"){
    const t=SCROLL_TEMPLATES.find(x=>x.id===key)||SCROLL_TEMPLATES[0];
    if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
    const scene=scrollSceneFromTemplate(t);
    state.scenes.push(scene);
    ensureSceneIds(state.scenes);
    const i=state.scenes.length-1;
    state.editingScene=i;state.quickLoaded=i;state.scrollTpl=t.id;persistScenes();
    standbyScene(i,false);updateAttrPanel();
    toast((i+1)+"번 페이지 추가 — "+t.name+" · 문구를 고치고 엔터 스탠바이, 스페이스바 TAKE");
    const q=$("q-ovTickerText");if(q){q.focus();q.select();}
    return;
  }
  if(kind==="news"){
    const t=NEWS_TEMPLATES.find(x=>x.id===key);if(t)applyNewsTemplate(t);
  }else if(kind==="fun"){
    type="fun";
    const t=FUN_TEMPLATES.find(x=>x.id===key);if(t)applyFunTemplate(t);
  }else{
    type=kind==="myfun"?"fun":"news";
    const t=loadStore("photoshop-"+type+"-templates",[])[+key];
    if(!t){toast("템플릿을 찾지 못했습니다");return;}
    if(type==="news"){state.newsTpl=t.tpl;renderTplButtons("newsTpl",NEWS_TEMPLATES,t.tpl);}
    else{state.funTpl=t.tpl;renderTplButtons("funTpl",FUN_TEMPLATES,t.tpl);}
    state.editingScene=-1;
    if(type==="news")resetNewsExtras();else if($("fBg"))$("fBg").value="";
    applyFields(t.fields);
  }
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  state.scenes.push(snapshotScene(type));
  ensureSceneIds(state.scenes);
  const i=state.scenes.length-1;
  state.editingScene=i;state.quickLoaded=i;persistScenes();
  standbyScene(i,false);
  toast("📡 방송송출 "+(i+1)+"번 페이지 추가 — 글자를 고치고 엔터 스탠바이, 스페이스바 TAKE");
  const q=$(type==="news"?"q-nTitle":"q-fText");
  if(q){q.focus();q.select();}
});
refreshTplPick();
$("btnCaptionImport").addEventListener("click",()=>$("captionFile").click());
$("captionFile").addEventListener("change",async e=>{
  const f=e.target.files[0];e.target.value="";if(!f)return;
  try{
    const buf=await f.arrayBuffer();
    let text=new TextDecoder("utf-8").decode(buf);
    if((text.match(/�/g)||[]).length>3)
      text=new TextDecoder("euc-kr").decode(buf);
    const cues=parseCaptionFile(f.name,text);
    if(!cues.length)throw new Error(
      "자막을 찾지 못했습니다. SRT·VTT·FCPXML·프리미어 XML 파일인지 확인하세요");
    const type=$("captionStyle").value==="fun"?"fun":"news";
    const room=SCENE_MAX-state.scenes.length;
    if(room<=0){toast("장면을 더 추가할 수 없습니다");return;}
    const first=state.scenes.length;
    for(const cue of cues.slice(0,room)){
      const scene=snapshotScene(type);
      const lines=cue.text.split("\n");
      if(type==="news"){
        scene.fields.nTitle=lines[0]||"";
        scene.fields.nSub=lines.slice(1).join(" ")||"";
      }else scene.fields.fText=cue.text;
      const t0=formatCueTime(cue.start),t1=formatCueTime(cue.end);
      if(t0)scene.cue=t0+(t1?"→"+t1:"");
      state.scenes.push(scene);
    }
    persistScenes();
    standbyScene(first,false);
    toast("자막 "+Math.min(cues.length,room)+"개를 페이지 목록에 넣었습니다"+
      (cues.length>room?" (목록이 가득 차 나머지는 제외)":"")+
      " — 엔터 스탠바이, 스페이스바 TAKE");
  }catch(err){toast("자막 불러오기 실패: "+err.message);}
});
/* ---------- 방송송출 (덱링크 Fill/Key 문자발생기) ---------- */
state.cgPreview=0;
state.cgPgm=-1;
state.cgRunning=false;
state.cgCursor=0;
state.quickLoaded=-1;
syncCgState(null);
$("sceneList").tabIndex=-1;
/* ---------- v1.6.0 방송 오버레이: [F7] 시계 · [F8] 로고 상시 레이어 (페이지가 바뀌어도 유지) ---------- */
state.overlay={clockOffset:0,clockSource:"",tickerStart:Date.now(),rects:{clock:null,weather:null}};
/* v1.6.6: 🏷️ 로고송출 탭 — 멀티 로고/공지 항목 · 플레이리스트 · 프로그램별 세트 프리셋
   v1.6.11: 로고는 방송송출(PGM)과 완전히 분리된 별도 DeckLink Fill/Key 출력에서만 송출한다. */
state.logoItems=(function(){const a=loadStore("photoshop-logo-items",[]);return Array.isArray(a)?a:[];})();
state.logoSelected=state.logoItems.length?state.logoItems[0].id:null;
state.logoPresets=(function(){const a=loadStore("photoshop-logo-presets",[]);return Array.isArray(a)?a:[];})();
/* v1.6.19: manual=true 는 마지막 조작이 수동(↑↓ 선택·Enter 스탠바이·Space TAKE·행 클릭)이었다는 뜻.
   LOGO 송출 ON 때 manual 이면 자동 플레이리스트를 시작하지 않고 PVW 스탠바이 로고를 PGM으로 송출한다. */
/* v1.6.20: curId(고유 ID 기준 현재 재생 항목) · lastTickAt(dt 클램핑용) · cmdSeq(수동 명령 세대)
   loop 기본값은 false — 마지막 항목에서 유지하고, 순환(반복)은 사용자가 명시적으로 켤 때만 동작한다. */
state.logoPlay={playing:false,idx:-1,curId:null,startedAt:0,lastTickAt:0,loop:loadStore("photoshop-logo-loop",false)===true,mode:"all",sectionIds:null,manual:false,cmdSeq:0};
/* v1.6.19: 로고 세트 우클릭 [✏️ 편집 (편집모드)] 로 편집 중인 세트 id — 편집 중 변경은 이 세트에 자동 반영된다 */
state.logoEditingPresetId=null;
state.logoMaster=loadStore("photoshop-logo-master",true)!==false;
/* v1.6.14: 송출모드(리모컨) / 편집모드 · 편집 대상(로고/시계/날씨) · 크로스페이드 상태 */
state.logoEditMode=loadStore("photoshop-logo-edit-mode",false)===true;
state.logoEditTarget=(function(){const t=loadStore("photoshop-logo-edit-target","logo");return (t==="clock"||t==="weather")?t:"logo";})();
state.logoFade=null;
state.logoFadeSeq=0;
state.logoPgmFadeSeq=0;
state.logoEditDirty=false;
state.logoTplEditKey=null;
state.logoTplDraft=null;
state.logoStyle=(function(){const s=loadStore("photoshop-logo-style",null);const o=(s&&typeof s==="object")?s:{};
  return {weatherLayout:(o.weatherLayout==="oneline"?"oneline":"ubc2col"),weatherRotateSec:Math.max(1,Math.min(60,Math.round(+o.weatherRotateSec||4)))};})();
/* v1.6.12: 기본은 단일 슬롯 PVW→PGM 절체 — 선택 슬롯(PVW)과 송출 슬롯(PGM)을 분리하고,
   겹침 표시(logoOverlap)는 명시적으로 켤 때만 사용한다. */
state.logoPgmId=null;
state.logoOverlap=loadStore("photoshop-logo-overlap",false)===true;
/* v1.6.20: 실제 송출 상태 분리 — outputState: "off" | "decklink" | "preview" | "error"
   decklink=DeckLink 실제 출력 성공 · preview=미리보기 전용(장치 미연결·미설정, 실제 출력 없음) ·
   error=출력 오류(DeckLink 시작 실패·출력 중단 — 실제로 송출되지 않음).
   running 은 송출 세션 활성(실제 DeckLink 또는 미리보기), forceAir 는 미리보기 전용 표시. */
state.logoOut={running:false,onAir:false,busy:false,toggling:false,sending:false,dirty:true,lastError:"",fill:"",key:"",format:"1080i59.94",nextAt:0,fadeUntil:0,forceAir:false,busyAt:0,togglingAt:0,lockSeq:0,busyToken:0,togglingToken:0,generation:0,
  outputState:"off",pushRev:0,pushSeq:0,pendingPush:null,onPending:false,statusSeq:0,statusApplied:0};
/* v1.8.2: 🏷️ 로고송출 탭 [📜 스크롤 송출] — ↔ 스크롤 탭에서 만든 스크롤 장면을 선택만 한다(데이터 중복 저장 없음) */
state.logoScrollSel=null;
state.logoScrollNextDraw=0;
/* v1.8.2: 송출 엔진 모드("native" | "casparcg") — 서버 상태(casparcg_active)로 갱신한다 */
state.engineMode="native";
/* v1.6.20: 전환(크로스페이드) 시간 — 기본 0.45초(기존 동작과 동일) · 0초~3초 조절 · localStorage 저장 */
const LOGO_XFADE_KEY="photoshop-logo-xfade-sec";
state.logoCrossfadeSec=(function(){const v=loadStore(LOGO_XFADE_KEY,null);if(v==null||v==="")return 0.45;const n=+v;return isFinite(n)?Math.max(0,Math.min(3,Math.round(n*20)/20)):0.45;})();
/* v1.6.16: PGM 미리보기 페이드(로고 송출 OFF·개별 페이드 전환) 상태와 RAF 핸들 */
state.logoPgmFade=null;
state.logoPgmFadeRaf=0;
/* v1.6.17: busy/toggling 잠금 방어 — 네트워크 요청이 응답 없이 멈춰 잠금이 굳어도
   잠금은 LOGO_LOCK_STALE_MS(8초)가 지나면 저절로 풀리고, LOGO 송출 OFF 는 잠금과 무관하게 우선 처리된다. */
const LOGO_LOCK_STALE_MS=8000;
["ovClockOn","ovClockPos"]
  .forEach(id=>$(id).addEventListener("input",()=>{
    if(id==="ovClockPos"&&$("ovClockPos").value!=="custom")clearOverlayRect("clock");
    if(id==="ovClockOn"&&$("ovClockOn").checked&&!state.overlay.clockSource)syncNaverClock(false);
    syncLayerButtons();saveOverlay();
    if(typeof updateAttrPanel==="function")updateAttrPanel();
  }));
$("btnClockSync").addEventListener("click",()=>syncNaverClock(true));
$("btnLayerClock").addEventListener("click",()=>toggleLayer("clock"));
$("btnLayerWeather").addEventListener("click",()=>toggleLayer("weather"));
/* F7·F8은 텍스트 입력칸에 포커스가 있어도 상시 레이어 토글로 동작 (캡처 단계에서 preventDefault)
   v1.6.14: 시계·날씨 컨트롤이 🏷️ 로고송출 탭으로 이관 — 방송송출·로고송출 어느 탭에서도 단축키 동작 */
window.addEventListener("keydown",e=>{
  if(!isPageOn("broadcast")&&!isPageOn("logo"))return;
  if(e.isComposing)return;
  // v1.6.8: Shift+Esc는 Edge/Chrome 작업 관리자 단축키와 겹치므로 Alt+Esc · Ctrl+Shift+X(아래 캡처 핸들러)로 변경
  if(typeof matchShortcut!=="function")return;
  const isClock=matchShortcut(e,"clock"),isWeather=matchShortcut(e,"weather");
  if(!isClock&&!isWeather)return;
  const k=isClock?"clock":"weather";
  const tag=(e.target.tagName||"").toLowerCase();
  const editable=["input","textarea","select"].includes(tag)||e.target.isContentEditable;
  const isFn=/^F\d{1,2}$/.test(SHORTCUTS[k]||"");
  if(editable&&!isFn)return;           // 글자 입력 중에는 일반 키 단축키를 가로채지 않음
  e.preventDefault();e.stopPropagation();
  if(!e.repeat)toggleLayer(k);
},true);
loadOverlay();
/* =====================================================================
   v1.8.4: 스크롤 부드러움 — 미리보기 rAF 루프 + 자체 엔진 송출 프레임 페이싱
   · 활성 스크롤(대기/재생) 또는 GIF·영상이 보이는 화면에서만 requestAnimationFrame 으로 미리보기를 갱신한다.
     스크롤은 rAF 주기(약 60fps)마다, GIF·영상만 있을 때는 약 30fps 상한으로 그린다.
   · 정지 화면이거나 창이 숨겨지면(document.hidden) 루프를 멈춘다 — 50ms 틱이 필요할 때 다시 깨운다.
   · 자체 엔진 송출은 sending 단일 비행을 유지하고, 스크롤 재생 중일 때는 이전 프레임이 끝나는 즉시
     16~50ms 적응 간격(실제 소요 시간 기반, 33ms 초과 과부하 시 후퇴)으로 다음 프레임을 보낸다.
   ===================================================================== */
state.scrollPreviewRaf=0;
state.scrollPreviewLastDraw=0;
function sceneMovingMedia(sc){
  return !!(sc&&sc.fields&&(isGifSrc(sc.fields.nLogoImg)||(typeof isVideoSrc==="function"&&isVideoSrc(sc.fields.nLogoImg))));
}
function scrollSeqSceneActive(id){
  if(!id)return false;
  const sq=scrollSeqOf(id);
  return !!(sq&&(sq.phase==="lead"||sq.phase==="playing"));
}
/* 0=정지(루프 없음) · 1=스크롤(매 rAF 프레임) · 2=GIF/영상만(약 30fps 상한) */
function previewSmoothMode(){
  if(document.hidden)return 0;
  if(isPageOn("broadcast")){
    const pg=pgmScene(),pv=pvwScene();
    const pgScr=!!(pg&&pg.type==="scroll"&&scrollSeqSceneActive(pg.id));
    const pvScr=!!(pv&&pv.type==="scroll"&&scrollSeqSceneActive(pv.id));
    if(pgScr||pvScr)return 1;
    if(sceneMovingMedia(pg)||sceneMovingMedia(pv))return 2;
    return 0;
  }
  if(isPageOn("logo")){
    if(typeof logoScrollActiveScene==="function"&&logoScrollActiveScene())return 1;
    if(typeof logoItemFastAnimated==="function"){
      const sel=(typeof logoSelected==="function")?logoSelected():null;
      let act=[];
      try{act=logoActiveList(Date.now())||[];}catch(e){}
      if((sel&&logoItemFastAnimated(sel))||act.some(logoItemFastAnimated))return 2;
    }
  }
  return 0;
}
function scrollPreviewRafLoop(ts){
  state.scrollPreviewRaf=0;
  const mode=previewSmoothMode();
  if(!mode){state.scrollPreviewLastDraw=0;return;}   // 정지 화면 — 루프를 되걸지 않는다(CPU 낭비 없음)
  const last=+state.scrollPreviewLastDraw||0;
  if(mode===1||ts-last>=29.5){
    state.scrollPreviewLastDraw=ts;
    if(isPageOn("broadcast")){
      /* PGM 에서 스크롤·GIF·영상이 움직이고 PVW 가 정지 화면이면 PGM 캔버스만 다시 그린다(합성 1회 절약) */
      const pg=pgmScene(),pv=pvwScene();
      const pgAnim=!!(pg&&sceneRafAnim(pg)),pvAnim=!!(pv&&sceneRafAnim(pv));
      if(pgAnim&&!pvAnim){try{drawCgPgmWith(true);}catch(err){state.cgLastError=String(err&&err.message||err);}}
      else{try{drawCgPvw(true,true);}catch(err){state.cgLastError=String(err&&err.message||err);}}
      try{cgFrameKick();}catch(e){}
    }else if(isPageOn("logo")){
      try{drawLogoStage();}catch(err){}
    }
  }
  state.scrollPreviewRaf=requestAnimationFrame(scrollPreviewRafLoop);
}
function scrollPreviewEnsure(){
  if(state.scrollPreviewRaf)return;
  if(!previewSmoothMode())return;
  state.scrollPreviewRaf=requestAnimationFrame(scrollPreviewRafLoop);
}
/* ---------- v1.8.4: 자체 엔진 송출 프레임 페이싱 ---------- */
const CG_FRAME_MIN_MS=16, CG_FRAME_IDLE_MS=50, CG_FRAME_OVERLOAD_MS=33;
state.cgFrameInterval=CG_FRAME_MIN_MS;
state.cgFrameFastPrev=false;
let cgFramePumpTimer=0;
/* 50ms 틱의 기존 '움직이는 장면' 판정(v1.6.3 그대로 — 스크롤 타입이면 다시 그린다) */
function cgSceneAnimated(sc){
  return !!(sc&&(sc.type==="scroll"||sceneMovingMedia(sc)));
}
/* rAF 미리보기 루프용 — 스크롤은 실제로 시퀀스가 대기/재생 중일 때만 움직인다 */
function sceneRafAnim(sc){
  if(!sc)return false;
  if(sc.type==="scroll")return scrollSeqSceneActive(sc.id);
  return sceneMovingMedia(sc);
}
function cgFrameScrollPlaying(pg){
  if(!pg||pg.type!=="scroll")return false;
  const sq=scrollSeqOf(pg.id);
  return !!(sq&&sq.phase==="playing");
}
function cgFrameSceneNow(){
  if(!state.cgRunning)return null;
  const pg=pgmScene();if(!pg)return null;
  /* CasparCG 모드 — 스크롤은 레이어 20 템플릿이 직접 흐르므로 스크롤 프레임은 보내지 않는다 */
  if(state.engineMode==="casparcg"&&pg.type==="scroll")return null;
  if(pg.type==="scroll")return cgFrameScrollPlaying(pg)?pg:null;
  return cgSceneAnimated(pg)?pg:null;
}
function cgFramePaceAfter(dur,fast){
  if(!fast){state.cgFrameInterval=CG_FRAME_IDLE_MS;return;}
  if(dur>CG_FRAME_OVERLOAD_MS)state.cgFrameInterval=Math.min(CG_FRAME_IDLE_MS,Math.max(state.cgFrameInterval*1.2,dur+4));
  else if(dur>CG_FRAME_MIN_MS)state.cgFrameInterval=Math.min(state.cgFrameInterval,dur);
  else state.cgFrameInterval=Math.max(CG_FRAME_MIN_MS,state.cgFrameInterval-2);
}
function cgFrameKick(){
  if(cgFramePumpTimer||state.cgSending)return;
  cgFramePump();
}
function cgFramePump(){
  if(cgFramePumpTimer){clearTimeout(cgFramePumpTimer);cgFramePumpTimer=0;}
  if(state.cgSending||state.cgBusy)return;
  if(performance.now()<state.cgFadeUntil)return;
  const pg=cgFrameSceneNow();if(!pg)return;
  const fast=pg.type==="scroll";
  if(fast&&!state.cgFrameFastPrev)state.cgFrameInterval=CG_FRAME_MIN_MS;
  state.cgFrameFastPrev=fast;
  if(!fast)state.cgFrameInterval=CG_FRAME_IDLE_MS;
  let frame=null,usedSeq=0;
  const t0=performance.now();
  /* v1.8.4: 방금 미리보기 루프(drawCgPgm)가 합성해 둔 PGM 프레임이 있으면 다시 합성하지 않고 그대로 보낸다 */
  if(state.cgPgmLast&&state.cgPgmLastId===pg.id&&(+state.cgPgmLastSeq||0)>(+state.cgFrameLastSeq||0)&&
     (performance.now()-(+state.cgPgmLastAt||0))<80){
    frame=state.cgPgmLast;usedSeq=+state.cgPgmLastSeq||0;
  }else{
    /* 스크롤 장면은 스크래치 캔버스에 바로 그린다 — sendCgFrame 이 그 자리에서 동기로 복사한다 */
    try{frame=composeBroadcastOpts(pg,undefined,pg.type==="scroll"?{scratch:true}:null);}catch(err){state.cgLastError=String(err&&err.message||err);frame=null;}
  }
  if(!frame)return;
  state.cgSending=true;
  sendCgFrame(frame,0,pg.type).then(d=>{if(d)cgStatusText(d);})
    .catch(err=>{state.cgLastError=String(err&&err.message||err);})
    .finally(()=>{
      state.cgSending=false;
      if(usedSeq)state.cgFrameLastSeq=Math.max(+state.cgFrameLastSeq||0,usedSeq);
      const dur=performance.now()-t0;
      cgFramePaceAfter(dur,fast);
      if(cgFrameSceneNow()&&!document.hidden){
        cgFramePumpTimer=setTimeout(cgFramePump,Math.max(0,state.cgFrameInterval-dur));
      }
    });
}
/* v1.6.3: 보이지 않는 탭·화면(및 숨김 창)은 GIF 루프를 그리지 않는다.
   송출 중 PGM 애니메이션 프레임은 화면과 상관없이 계속 갱신하되
   TAKE·페이드 진행 중에는 건드리지 않는다. */
setInterval(()=>{
  const hidden=document.hidden;
  // 뉴스자막 미리보기의 GIF 로고도 계속 재생 (뉴스자막 화면이 보일 때만)
  if(!hidden&&isPageOn("news")){
    const src=$("nLogoImg")?$("nLogoImg").value:"";
    if(src&&isGifSrc(src))drawNews();
  }
  /* v1.8.4: 활성 스크롤·GIF/영상이면 rAF 미리보기 루프를 깨운다(정지 화면이면 깨우지 않는다) */
  scrollPreviewEnsure();
  const rafOn=!!state.scrollPreviewRaf;
  // 1) 방송송출 PVW/PGM 미리보기 — rAF 루프가 도는 동안은 그쪽이 그리고, 정지 화면은 기존처럼 50ms 틱이 보완
  if(!hidden&&isPageOn("broadcast")&&!rafOn){
    const pg=state.cgRunning?pgmScene():null;
    const pv=pvwScene();
    const animated=sc=>cgSceneAnimated(sc);
    const anyAnimated=animated(pg);
    /* v1.6.21: 스크롤 시퀀스가 대기·재생 중이거나 PGM/PVW 에 움직이는 장면(스크롤·GIF·영상)이 있으면
       송출 상태와 무관하게 미리보기를 갱신한다. */
    const scrollSeqNow=state.scrollSeq||{};
    const scrollSeqActive=!!(scrollSeqNow.sceneId&&(scrollSeqNow.phase==="lead"||scrollSeqNow.phase==="playing")&&
      state.scenes.some(sc=>sc&&sc.id===scrollSeqNow.sceneId));
    const pgmAnim=animated(pgmScene());
    if(anyAnimated||animated(pv)||scrollSeqActive||pgmAnim)drawCgPvw(true);
  }
  /* v1.8.2: 로고송출 탭 활성 스크롤 미리보기 — rAF 루프가 없을 때만 12fps 보완 */
  if(!hidden&&isPageOn("logo")&&!rafOn&&typeof logoScrollActiveScene==="function"&&logoScrollActiveScene()&&performance.now()>=(+state.logoScrollNextDraw||0)){
    state.logoScrollNextDraw=performance.now()+80;
    try{drawLogoStage();}catch(err){}
  }
  // 2) v1.8.4: 자체 엔진 송출 프레임 페이싱 — 송출 중 움직이는 PGM 장면을 적응 간격으로 보낸다
  if(!cgFramePumpTimer&&!state.cgSending)cgFramePump();
  // 3) v1.6.11: 로고송출은 완전 별도 파이프라인 — 실행 중이면 로고 전용 프레임을 /api/logo-out/frame 으로 보낸다
  if(state.logoOut.running&&!state.logoOut.sending&&typeof logoOutTick==="function"){
    try{logoOutTick();}catch(err){state.logoOut.lastError=String(err&&err.message||err);}
  }
},50);
(function cgCanvasPointers(){
  attachCgPointer($("cvCgPvw"),"pvw");
  attachCgPointer($("cvCgPgm"),"pgm");
})();
/* v1.6.18: 서버가 응답 없이 멈춰도 요청이 영구 대기하지 않도록 AbortController 타임아웃을 건다.
   기본 8초, OFF 경로(/api/logo-out/clear·stop)는 3초로 더 짧게 기다리고 타임아웃 시 {ok:false,error:"timeout"}. */
const CG_POST_TIMEOUT_MS=8000;
const CG_POST_SHORT_TIMEOUT_MS=3000;
const CG_POST_SHORT_PATHS={"/api/logo-out/clear":1,"/api/logo-out/stop":1};
/* 프레임·비우기 요청 순번 — 서버는 같은 화면(client)의 지난 순번을 버린다 */
const FRAME_CLIENT="c"+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
let frameSeq=0;
$("btnCgDevices").addEventListener("click",async()=>{
  $("cgStatus").textContent="덱링크 장치 찾는 중…";
  try{
    const d=await cgPost("/api/cg/devices",{ffmpeg:$("cgFfmpeg").value.trim()});
    const list=$("cgDeviceList");list.innerHTML="";
    (d.devices||[]).forEach(name=>{const o=document.createElement("option");o.value=name;list.appendChild(o);});
    if(d.devices&&d.devices.length){
      if(!$("cgFill").value)$("cgFill").value=d.devices[0];
      if(!$("cgKey").value&&d.devices[1])$("cgKey").value=d.devices[1];
      $("cgStatus").textContent="장치 "+d.devices.length+"개 찾음: "+d.devices.join(", ");
    }else $("cgStatus").textContent=d.note||"장치를 찾지 못했습니다";
    saveCgSettings();
  }catch(err){$("cgStatus").textContent="장치 찾기 실패: "+err.message;}
});
(function loadCgSettings(){
  const s=loadStore("photoshop-cg",null);if(!s)return;
  $("cgFfmpeg").value=s.ffmpeg||"";$("cgFill").value=s.fill||"";$("cgKey").value=s.key||"";
  if(s.format)$("cgFormat").value=s.format;
  if(s.shaped)$("cgShaped").value=s.shaped;
  $("cgInvert").checked=!!s.invert;
  if(s.fade)$("cgFade").value=s.fade;
})();
["cgFfmpeg","cgFill","cgKey","cgFormat","cgShaped","cgInvert","cgFade"]
  .forEach(id=>$(id).addEventListener("input",saveCgSettings));
$("btnCgStart").addEventListener("click",async()=>{
  saveCgSettings();
  $("cgStatus").textContent="송출 켜는 중…";
  const d=await cgPost("/api/cg/start",{ffmpeg:$("cgFfmpeg").value.trim(),
    fill:$("cgFill").value.trim(),key:$("cgKey").value.trim(),
    format:$("cgFormat").value,shaped:$("cgShaped").value==="shaped",
    invert:$("cgInvert").checked});
  cgStatusText(d);
  toast(d.message||(d.ok?"송출을 켰습니다":"송출을 켜지 못했습니다"));
  if(d.ok&&state.cgPgm>=0)cgTake(true);
});
$("btnCgStop").addEventListener("click",async()=>{
  const d=await cgPost("/api/cg/stop",{});cgStatusText(d);toast("방송송출을 껐습니다");
});
/* v1.6.3 단일 전환 제어: 수동 TAKE·자동 TAKE·행 버튼 TAKE 모두 cgTake() 하나의
   잠금(transition lock) 경로를 타서 진행 중 중복 요청이 겹치지 않는다.
   예외가 나도 finally에서 반드시 잠금을 풀고, PGM은 마지막 정상 상태를 유지한다. */
let cgTakeSeq=0;
$("btnCgTake").addEventListener("click",()=>{cgTake();});
$("btnCgStandby").addEventListener("click",()=>standbyScene(state.cgCursor||0,true));
$("btnCgNext").addEventListener("click",()=>{
  if(!state.scenes.length||state.cgBusy)return;
  if(state.cgPgm>=0&&state.cgPreview<=state.cgPgm)
    setCgPreview((state.cgPgm+1)%state.scenes.length);
  renderScenes();drawCgPvw();cgTake();
});
$("btnCgClear").addEventListener("click",()=>{cgClear();});
$("btnCgClearAll").addEventListener("click",()=>{clearAllOutput();});
document.addEventListener("keydown",e=>{
  if(!$("page-broadcast").classList.contains("on"))return;
  if(e.isComposing||e.defaultPrevented)return;
  if(isTextEntryTarget(e.target))return;   // 입력칸 포커스 중에는 아무것도 가로채지 않음
  if(typeof isModalDialogOpen==="function"&&isModalDialogOpen())return;   // v1.8.6: 대화상자가 열려 있으면 송출 키를 대화상자가 처리
  if(e.ctrlKey||e.altKey||e.metaKey)return;   // v1.8.6: 조합키(Ctrl/Alt/Meta)와 함께 누른 키는 송출 단축키가 아니다(Alt+Esc 긴급 비교기는 별도 캡처 핸들러)
  if(e.key==="ArrowDown"||e.key==="ArrowUp"||e.key==="PageDown"||e.key==="PageUp"
     ||e.key==="Home"||e.key==="End"){
    if(!state.scenes.length)return;
    e.preventDefault();
    const step=e.key==="ArrowDown"?1:e.key==="ArrowUp"?-1
      :e.key==="PageDown"?10:e.key==="PageUp"?-10:0;
    const ci=e.key==="Home"?0:e.key==="End"?state.scenes.length-1
      :Math.max(0,Math.min(state.scenes.length-1,(state.cgCursor||0)+step));
    setCgCursor(ci);
    renderScenes();               // 선택만 이동, PVW 스탠바이는 엔터로
    return;
  }
  if(matchShortcut(e,"standby")){
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)standbyScene(state.cgCursor||0,true);     // v1.6.20: e.repeat 중복 실행 방지
    return;
  }
  if(matchShortcut(e,"take")){
    e.preventDefault();e.stopPropagation();    // 버튼 눌림/스크롤 대신 TAKE
    if(!e.repeat){
      /* v1.6.7: PGM이 스크롤 대기(lead) 상태면 Space 두 번째 누름으로 바로 스크롤 재생 시작 */
      const pg=pgmScene(),sq=state.scrollSeq;
      if(pg&&pg.type==="scroll"&&sq&&sq.sceneId===pg.id&&sq.phase==="lead"){scrollSeqPlay();return;}
      cgTake();
    }
    return;
  }
  if(matchShortcut(e,"clear")){
    e.preventDefault();
    if(!e.repeat)$("btnCgClear").click();
  }
});
setInterval(()=>{if($("page-broadcast").classList.contains("on"))refreshCgStatus();},3000);
state.lastTakeAt=Date.now();
$("autoTakeSec").addEventListener("change",()=>{
  state.lastTakeAt=Date.now();
  toast(+$("autoTakeSec").value
    ?"송출 중 "+$("autoTakeSec").value+"초마다 다음 페이지로 자동 TAKE합니다"
    :"자동 넘김을 껐습니다");
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
});
setInterval(autoTakeTick,500);
renderCgScenes();
let attrPersistTimer=null;
/* ---------- v1.6.1/v1.6.2 제작 탭: 템플릿 · 모양 · 컬러 · 내 템플릿(1열 버튼) ---------- */
const PALETTE=[["#0d2658","짙은 남색"],["#0b4ea2","파랑"],["#d92d20","빨강"],["#12805c","초록"],["#f5b301","노랑"],["#101820","검정"],["#ffffff","흰색"],["#f26522","주황"]];
const SHAPE_PRESETS=[["lower","하단 제목바"],["sync","싱크자막"],["breaking","속보 바"],["name","이름자막"],["info","정보 박스"],["tornado","기본 하단바"]];
const PROD_SCROLL_MAP={nsLabel:"scLabel",nsAccent:"scAccent",nsText:"ovTickerText",nsSpeed:"scSpeed",nsDir:"scDir",nsBg:"scBg",nsColor:"scColor",nsSize:"scSize",scRepeat:"scRepeat"};
/* ---------- 템플릿 변환 추가 (파이널컷 .moti/.zip · 다빈치 .setting/.drfx · 프리미어 .mogrt · 자막틀 PNG/JPG) ---------- */
let tplConvertTarget="news";
/* ---------- v1.6.3 목록 파일 검증(JSON 스키마·필수 필드·누락 기본값·이전 버전 호환) ----------
   배열 그대로 or {scenes:[...]} 둘 다 받아 들임(v1.6.2 이하 형식 포함).
   모르는 필드는 버리고, 잘못된 장면은 건너 뛰어 skipped로 센다. */
const SCENE_LIST_MAX_BYTES=20*1024*1024;
const THUMB_POSITIONS=["left","center","bottom","right"];
/* 목록 불러오기 확인창: 이어 붙이기 · 덮어쓰기 · 취소를 분명히 고르게 한다 (Esc/취소 = 아무것도 안 바꿈) */
let pendingListLoad=null;
/* ---------- v1.6.2 단축키 설정 · ⚙ 설정 탭 ---------- */
const SHORTCUT_INFO=[["standby","스탠바이 (PVW로 올리기)"],["take","TAKE (PGM 송출)"],["clear","화면 비우기"],["clock","시계 레이어 토글"],["weather","날씨 레이어 토글"]];
let listeningAction=null;
window.addEventListener("keydown",e=>{
  if(!listeningAction)return;
  if(e.isComposing)return;
  e.preventDefault();e.stopPropagation();
  if(e.repeat)return;
  assignShortcut(listeningAction,normalizeKey(e));
},true);
/* =====================================================================
   v1.6.5: 스크롤 송출 시퀀스 · 인라인 편집 · 부분 서식(spans) ·
           시계 배치 옵션 · F8 전국 현재 날씨 · F9 영상 로고(무한 루프) ·
           커스텀 모양 프리셋 · 썸네일 스튜디오 대개편
   ===================================================================== */
state.draftSpans={news:{},fun:{},thumb:{}};
state.thumb={x:0,y:0,pos:"left"};
const SIL_CACHE=new Map();
/* ---------- 4) 스크롤 송출 시퀀스: TAKE → 앞 로고·배경 대기 → [▶ 스크롤 재생] N회 반복 → 자동 아웃 ---------- */
state.scrollSeq={sceneId:null,phase:"idle",startedAt:0,repeats:2};
let scrollScratch=null;
$("btnScrollPlay").addEventListener("click",()=>scrollSeqPlay());
if($("btnScrollPlayProd"))$("btnScrollPlayProd").addEventListener("click",()=>scrollSeqPlay());
if($("btnScrollStop"))$("btnScrollStop").addEventListener("click",()=>scrollSeqStopNow());
if($("btnScrollPlayBig"))$("btnScrollPlayBig").addEventListener("click",()=>scrollSeqPlay());
if($("btnScrollStopBig"))$("btnScrollStopBig").addEventListener("click",()=>scrollSeqStopNow());
/* v1.8.5: ↔ 스크롤 탭 — ＋ 새 스크롤 추가 · ✔ 확인(저장 + 미리보기 재생) */
if($("btnScrollNew"))$("btnScrollNew").addEventListener("click",()=>scrollNewStart());
if($("btnScrollConfirm"))$("btnScrollConfirm").addEventListener("click",()=>scrollConfirm());
/* Enter: 라벨 칸에서 바로 [확인] · 문구 칸에서는 Ctrl+Enter (일반 Enter 는 줄바꿈) */
document.addEventListener("keydown",e=>{
  if(e.isComposing||e.defaultPrevented||e.key!=="Enter")return;
  if(typeof isPageOn==="function"&&!isPageOn("scroll"))return;
  const t=e.target||{};
  if(t.id==="nsLabel"){e.preventDefault();e.stopPropagation();scrollConfirm();return;}
  if(t.id==="nsText"&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.stopPropagation();scrollConfirm();return;}
},true);
/* v1.8.5: 🏷️ 로고송출 탭 — 📋 스크롤 목록(내용 미리보기) 고르기 */
if($("btnLogoScrollPick"))$("btnLogoScrollPick").addEventListener("click",()=>{const m=$("logoScrollPicker");if(!m)return;if(m.hidden)openLogoScrollPicker();else closeLogoScrollPicker();});
if($("lspClose"))$("lspClose").addEventListener("click",()=>closeLogoScrollPicker());
if($("lspScrollOn"))$("lspScrollOn").addEventListener("click",()=>{try{if(typeof logoScrollPickerConfirm==="function")logoScrollPickerConfirm();else closeLogoScrollPicker();}catch(e){}});   /* v1.8.6: 선택창은 '선택만' — 송출은 로고송출 화면의 [▶ 스크롤 ON] */
if($("logoScrollPicker"))$("logoScrollPicker").addEventListener("click",e=>{if(e.target===$("logoScrollPicker"))closeLogoScrollPicker();});
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape")return;
  const m=$("logoScrollPicker");if(m&&!m.hidden){e.preventDefault();closeLogoScrollPicker();}
});
updateScrollSeqUI();
setInterval(()=>scrollSeqTick(Date.now()),120);
/* ---------- 5) F9 로고: 영상(WebM/MOV/MP4) 무한 루프 ---------- */
const VIDEO_STATES=new Map();
/* v1.6.6: 두 줄 높이를 계산해 자동 축소·배분(clockLayoutPlan) — 크기 54/60/80/96 × 형식 × 요일 × 배치에서
   글자가 서로 겹치거나 하단 테두리에 닿지 않는다. 날짜·시간은 개별 크기(dateSize)와 오프셋(dx/dy)으로 따로 조절. */
let _clockHitCtx=null;
/* ---------- 7) F8 전국 현재 날씨 상시 레이어 ---------- */
const WEATHER_CITY_LIST=[["ulsan","울산"],["busan","부산"],["seoul","서울"],["incheon","인천"],["daejeon","대전"],
  ["daegu","대구"],["gwangju","광주"],["jeju","제주"],["chuncheon","춘천"],["jeonju","전주"]];
const WEATHER_CONFIG_KEY="photoshop-weather-config";
state.weather={cities:[],updated:0,source:"",rotIdx:0,rotTick:null,lastRotate:Date.now(),loading:false,error:"",ok:false,offline:false,fetchedAt:0};
let weatherRefreshTimer=null;
setInterval(()=>{weatherTick(Date.now());if($("ovWeatherOn")&&$("ovWeatherOn").checked&&isPageOn("broadcast"))drawCgPvw(true);},4000);
setInterval(()=>{updateOverlayDataStatusUI();},30000);
/* =====================================================================
   v1.6.6: 🏷 로고 탭 — 멀티 로고·공지 레이어 / 플레이리스트 / 프로그램별 세트 프리셋
   ===================================================================== */
const LOGO_ITEMS_KEY="photoshop-logo-items",LOGO_PRESETS_KEY="photoshop-logo-presets",LOGO_LOOP_KEY="photoshop-logo-loop";
/* v1.6.13: 로고 기본 위치 — 1920×1080 우상단(오른쪽 여백 120 · 위 56). 슬롯 너비에 맞춰 x = 1920 - 120 - w */
const LOGO_CANVAS_W=1920, LOGO_CANVAS_H=1080, LOGO_DEFAULT_MARGIN_RIGHT=120, LOGO_DEFAULT_TOP=56;
/* v1.6.20: 긴 프레임 지연·절전 복귀 시 dt 를 1.5초로 제한해 재생 시간이 한꺼번에 건너뛰지 않게 한다 */
const LOGO_PLAYLIST_MAX_DT_MS=1500;
/* v1.6.14: 로고 전환 크로스페이드(기본 0.45초) — PVW/PGM 미리보기와 LOGO_OUT 송출 프레임에 동일 적용 */
const LOGO_FADE_MS=450;
const DEFAULT_LOGO_PRESETS=[
  {key:"ubc",name:"UBC",kind:"ubc",w:250,h:100,duration:0,topMode:"ubc",topText:"",clock:false,live:false,liveText:"LIVE",clockScale:100,clockColor:"",color:"#f3f4f6",font:"Pretendard"},
  {key:"ubcsbs",name:"UBC | SBS",kind:"ubc",w:360,h:70,duration:0,topMode:"ubcsbs",topText:"",clock:false,live:false,liveText:"LIVE",clockScale:100,clockColor:"",color:"#f3f4f6",font:"Pretendard"},
  {key:"ubcclock",name:"UBC + 시계",kind:"ubc",w:320,h:158,duration:0,topMode:"ubc",topText:"",clock:true,live:false,liveText:"LIVE",clockScale:100,clockColor:"",color:"#f3f4f6",font:"Pretendard"},
  {key:"ubcsbsclocklive",name:"UBC | SBS + 시계 LIVE",kind:"ubc",w:480,h:166,duration:0,topMode:"ubcsbs",topText:"",clock:true,live:true,liveText:"LIVE",clockScale:100,clockColor:"",color:"#f3f4f6",font:"Pretendard"},
  {key:"ubcweather",name:"UBC 2열 날씨",kind:"ubcweather",w:360,h:170,duration:0,clock:false,live:false,liveText:"LIVE",clockScale:100,clockColor:"",color:"#f3f4f6",font:"Pretendard",wxLayout:"ubc2col"},
  {key:"hdnotice",name:"화면해설방송 제작 고지",kind:"notice",w:900,h:170,duration:5,noticeTitle:"화면해설방송 제작 고지",noticeSub:"이 프로그램은 화면해설방송으로 제작되었습니다",font:"Pretendard",titleSize:0,subSize:0,lineGap:0,color:"#f3f4f6",bg:"#000000",bgAlpha:0,radius:0,border:false,borderColor:"#f3f4f6",borderW:3,align:"left"},
];
/* v1.6.14: 기본 템플릿 6종 편집·덮어쓰기·복원 — localStorage(photoshop-logo-default-overrides)에 보관 */
const LOGO_TPL_OVERRIDES_KEY="photoshop-logo-default-overrides";
const LOGO_TPL_BTN_IDS={ubc:"btnLogoPresetUbc",ubcsbs:"btnLogoPresetUbcSbs",ubcclock:"btnLogoPresetUbcClock",ubcsbsclocklive:"btnLogoPresetUbcSbsClockLive",ubcweather:"btnLogoPresetUbcWeather",hdnotice:"btnLogoPresetHdNotice"};
/* =====================================================================
   v1.6.15: 기본 로고 6종 · 실무형 기본 로고 세트 3개 자동 시드 (1회성)
   · 깨끗한 localStorage 에서 처음 열면 바로 채워져 보여야 한다(목록·세트가 비어 있지 않게).
   · photoshop-logo-seeded = "v1.6.15" 플래그로 1회만 — 사용자가 지우면 다시 생기지 않는다.
   · 실수로 전부 지웠을 때는 [⭐ 기본 세트 채우기] 버튼으로 빠진 것만 되살린다.
   ===================================================================== */
const LOGO_SEED_KEY="photoshop-logo-seeded", LOGO_SEED_VERSION="v1.6.15";
const LOGO_SEED_ORDER=["hdnotice","ubc","ubcsbs","ubcclock","ubcsbsclocklive","ubcweather"];
const DEFAULT_LOGO_SET_SPECS=[
  {name:"1→2 화면해설 · UBC",keys:["hdnotice","ubc"]},
  {name:"3→4 화면해설 · UBC|SBS",keys:["hdnotice","ubcsbs"]},
  {name:"5→6 화면해설 · UBC+시계 LIVE",keys:["hdnotice","ubcsbsclocklive"]},
];
/* ---------- v1.6.13: v1.6.11 파란 박스 기본 로고 → 투명·우상단 기본 로고 자동 마이그레이션 ----------
   · 사용자가 직접 임포트(PNG/SVG/GIF/영상, origin:"import")한 슬롯과 직접 옮긴 위치·크기는 건드리지 않는다.
   · 1회성 플래그(photoshop-logo-layout-version)를 1.6.13으로 남겨, 이후 사용자가 다시 옮기거나 이름을 바꾼 슬롯을 되돌리지 않는다. */
const LOGO_LAYOUT_VERSION_KEY="photoshop-logo-layout-version", LOGO_LAYOUT_VERSION="1.6.13";
const LEGACY_V1611_LOGO_DEFAULTS={
  "UBC":{canvas:[520,220],old:{x:48,y:40,w:260,h:110},kind:"ubc",topMode:"ubc",clock:false,live:false,name:"UBC",w:250,h:100,presetKey:"ubc",box:"blue"},
  "UBC SBS":{canvas:[520,420],old:{x:48,y:165,w:230,h:186},kind:"ubc",topMode:"ubcsbs",clock:false,live:false,name:"UBC | SBS",w:360,h:70,presetKey:"ubcsbs",box:"blue"},
  "UBC + LIVE":{canvas:[520,400],old:{x:48,y:366,w:230,h:177},kind:"ubc",topMode:"ubc",clock:true,live:true,name:"UBC + 시계 LIVE",w:320,h:158,presetKey:"ubcclock",box:"blue"},
  "UBC SBS + LIVE":{canvas:[760,380],old:{x:48,y:558,w:320,h:160},kind:"ubc",topMode:"ubcsbs",clock:true,live:true,name:"UBC | SBS + 시계 LIVE",w:480,h:166,presetKey:"ubcsbsclocklive",box:"blue"},
  "화면해설방송 제작 고지":{canvas:[900,210],old:{x:48,y:745,w:760,h:178},kind:"",name:"화면해설방송 제작 고지",w:900,h:170,duration:5,presetKey:"hdnotice",box:"navy"},
};
/* ---------- v1.6.11: 로고 전용 DeckLink Fill/Key 별도 송출 파이프라인 (방송송출 CG와 완전 독립) ---------- */
const LOGO_OUT_KEY="photoshop-logo-out";
(function loadLogoOutSettings(){
  const s=loadStore(LOGO_OUT_KEY,null);if(!s)return;
  if($("logoOutFill"))$("logoOutFill").value=s.fill||"";
  if($("logoOutKey"))$("logoOutKey").value=s.key||"";
  if(s.format&&$("logoOutFormat"))$("logoOutFormat").value=s.format;
  if(s.shaped&&$("logoOutShaped"))$("logoOutShaped").value=s.shaped;
  if($("logoOutInvert"))$("logoOutInvert").checked=!!s.invert;
  state.logoOut.fill=s.fill||"";state.logoOut.key=s.key||"";state.logoOut.format=s.format||"1080i59.94";
})();
/* v1.6.13: 🏷️ 로고송출 탭 키보드 단축키 — 📡 방송송출과 동일하게 동작
   ↑↓·PageUp/Down·Home/End 선택 이동 · Enter PVW 스탠바이 · Space PGM TAKE · Esc 화면 비우기 */
document.addEventListener("keydown",e=>{
  const pg=$("page-logo");
  if(!pg||!pg.classList.contains("on"))return;
  if(e.isComposing||e.defaultPrevented)return;
  if(isTextEntryTarget(e.target))return;   /* input·textarea·select·contentEditable 포커스 중에는 가로채지 않는다 */
  if(typeof isModalDialogOpen==="function"&&isModalDialogOpen())return;   /* v1.8.6: 대화상자가 열려 있으면 송출 키를 대화상자가 처리 */
  if(e.ctrlKey||e.altKey||e.metaKey)return;   /* v1.8.6: 조합키(Ctrl/Alt/Meta)와 함께 누른 키는 송출 단축키가 아니다 */
  /* v1.6.20: 버튼에 포커스가 있어도 Space/Enter 단축키가 우선 — preventDefault+stopPropagation 으로 버튼 클릭이 겹쳐 실행되지 않게 한다 */
  if(e.key==="ArrowDown"||e.key==="ArrowUp"||e.key==="PageDown"||e.key==="PageUp"||e.key==="Home"||e.key==="End"){
    if(!(state.logoItems||[]).length)return;
    e.preventDefault();
    logoSelectByKey(e.key);
    return;
  }
  if(matchShortcut(e,"standby")){
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)logoStandbyPvw();
    return;
  }
  if(matchShortcut(e,"take")){
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)logoTakePvw();
    return;
  }
  if(matchShortcut(e,"clear")){
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)logoClearPgm();
    return;
  }
});
/* =====================================================================
   v1.6.15: 로고 세트 내보내기 / 불러오기 (.json)
   · 내보내기: 현재 로고 세트(logoPresets)와 로고 목록(logoItems)을 JSON 파일로 내려받기
   · 불러오기: JSON 파일의 세트/슬롯을 안전하게 추가(이름 중복 시 자동 새 이름) + 첫 세트 적용
   ===================================================================== */
const LOGO_PRESET_EXPORT_KIND="logo-presets", LOGO_PRESET_EXPORT_VERSION="1.8.5";
/* ---------- 공용 우클릭 컨텍스트 메뉴 (화면 밖 클램핑 · 바깥 클릭/Esc 닫기) ---------- */
let logoCtxCloser=null;
setInterval(()=>{
  const logoPageOn=$("page-logo")&&$("page-logo").classList.contains("on");
  if(state.logoPlay.playing){
    const ch=logoPlaylistTick(Date.now());
    if(ch){logoRedrawAll();renderLogoList();}
  }
  if(logoPageOn){if(state.logoPlay.playing||state.logoPgmFade||logoPreviewAnimated())drawLogoStage();else drawLogoOutputPreviews();}
},250);
setInterval(()=>{if($("page-logo")&&$("page-logo").classList.contains("on"))refreshLogoOutStatus();else if(typeof updateLogoRemoteUI==="function")updateLogoRemoteUI();},3000);
window.addEventListener("resize",()=>{if($("page-logo")&&$("page-logo").classList.contains("on"))setTimeout(()=>{try{fitCgMonitors($("logoCenter"));drawLogoStage();}catch(e){}},30);});
/* =====================================================================
   9) 커스텀 모양 프리셋 직접 제작·편집·등록·삭제
   ===================================================================== */
/* v1.6.6: WebView2 에서 prompt()/confirm() 이 막혀도 동작하는 인앱 확인·입력 모달 */
let appModalResolve=null;
const CUSTOM_SHAPES_KEY="photoshop-custom-shapes";
const BUILTIN_SHAPES_KEY="photoshop-builtin-shapes-overrides";
const CUSTOM_SHAPES_BACKUP_VERSION=1;
/* v1.6.6: 파이널컷 Lower Third 3종을 변환한 기본 내장 프리셋 — 커스텀 프리셋처럼 적용·편집·덮어쓰기·삭제 가능 */
const DEFAULT_BUILTIN_SHAPES=[
  {id:"builtin-fcp-brush",kind:"news",name:"FCP · 브러시 로우어서드",builtin:true,baseTpl:"blank",
   fields:{nShape:"blank",nLabel:"",nTitle:"",nSub:"",nName:"",nRole:"",nNameDx:"0",nNameDy:"0",nAccent:"#008cff",nFill:"#07142e",nSize:"64",
     nFont:"Nanum Brush Script",nTrans:true,nPhoto:false,nBold:false,nItalic:false,nAlign:"left"},
   elements:[
     _fcpEl("image",{id:"fcp-brush-1",x:70,y:770,w:820,h:191,imgSrc:"/tpl/fcp_brush_blue.png"}),
     _fcpEl("image",{id:"fcp-brush-2",x:560,y:715,w:860,h:200,imgSrc:"/tpl/fcp_brush_orange.png"}),
     _fcpEl("text",{id:"fcp-brush-3",x:190,y:785,w:940,h:150,text:"브러시 로우어서드",font:"Nanum Brush Script",size:120,bold:true,color:"#061633",align:"center",rotate:-3}),
     _fcpEl("text",{id:"fcp-brush-4",x:250,y:925,w:520,h:58,text:"이름 · 직함",font:"Pretendard",size:40,bold:true,color:"#ffffff",bg:"#07142e",bgAlpha:0.82,radius:12,shadow:true,align:"center",rotate:-2})
   ]},
  {id:"builtin-fcp-graffiti",kind:"news",name:"FCP · 그래피티 스텐실",builtin:true,baseTpl:"blank",
   fields:{nShape:"blank",nLabel:"",nTitle:"",nSub:"",nName:"",nRole:"",nNameDx:"0",nNameDy:"0",nAccent:"#c8ff4d",nFill:"#d8ff55",nSize:"64",
     nFont:"Black Han Sans",nTrans:true,nPhoto:false,nBold:true,nItalic:false,nAlign:"left"},
   elements:[
     _fcpEl("image",{id:"fcp-graffiti-1",x:104,y:690,w:170,h:168,imgSrc:"/tpl/fcp_spray_lime.png",opacity:0.45}),
     _fcpEl("rect",{id:"fcp-graffiti-2",x:150,y:752,w:1240,h:248,bg:"#000000",bgAlpha:0,radius:16,borderColor:"#c8ff4d",borderW:9,shadow:true}),
     _fcpEl("text",{id:"fcp-graffiti-3",x:190,y:790,w:1160,h:124,text:"그래피티 로우어서드",font:"Black Han Sans",size:96,bold:true,color:"#d8ff55",align:"center",spacing:4,shadow:true}),
     _fcpEl("text",{id:"fcp-graffiti-4",x:540,y:925,w:460,h:54,text:"이름 · 직함",font:"Black Han Sans",size:38,bold:true,color:"#f2ffc4",align:"center",spacing:2})
   ]},
  {id:"builtin-fcp-modern",kind:"news",name:"FCP · 모던 플래시 로우어서드",builtin:true,baseTpl:"blank",
   fields:{nShape:"blank",nLabel:"",nTitle:"",nSub:"",nName:"",nRole:"",nNameDx:"0",nNameDy:"0",nAccent:"#39ff14",nFill:"#39ff14",nSize:"64",
     nFont:"Pretendard",nTrans:true,nPhoto:false,nBold:true,nItalic:false,nAlign:"left"},
   elements:[
     _fcpEl("rect",{id:"fcp-modern-1",x:96,y:744,w:900,h:226,bg:"#04120a",bgAlpha:0.42,radius:18}),
     _fcpEl("rect",{id:"fcp-modern-2",x:96,y:744,w:10,h:226,bg:"#39ff14",bgAlpha:1,radius:4,shadow:true}),
     _fcpEl("rect",{id:"fcp-modern-3",x:106,y:744,w:150,h:8,bg:"#39ff14",bgAlpha:1,radius:4}),
     _fcpEl("text",{id:"fcp-modern-4",x:132,y:770,w:820,h:116,text:"이름을 입력하세요",font:"Pretendard",size:102,bold:true,color:"#39ff14",align:"left",spacing:1,shadow:true}),
     _fcpEl("text",{id:"fcp-modern-5",x:134,y:890,w:760,h:60,text:"직함 · 소속",font:"Pretendard",size:46,bold:false,color:"#ffffff",align:"left",shadow:true})
   ]}
];
state.customShapeSel={news:null,fun:null};
/* =====================================================================
   10) 썸네일 스튜디오 (비율·템플릿·배경효과·누끼 스티커·배지·피드 미리보기·2MB JPG)
   ===================================================================== */
state.thumbDims={w:1280,h:720};
let thumbSizeEstTimer=null;
/* v1.6.6: 예상 크기와 실제 저장이 같은 '깨끗한 캔버스'(선택 상자·피드 제외 + 투명 영역 흰색 평탄화)를 쓰고,
   입력 시 최대 35회 JPEG 인코딩이 몰리지 않도록 디바운스 + 단일 실행(in-flight) 보호 */
const THUMB_EST_DEBOUNCE_MS=420;
let thumbEstBusy=false,thumbEstPending=false;
const THUMB_TPL_PRESETS={
  news:{tTitle:"단독\n현장 르포",tBadge:"속보",tFill:"#ffffff",tAccent:"#d92d20",tFont:"Black Han Sans",tSize:"132",
    tBgMode:"gradient",tBg1:"#7a0f09",tBg2:"#140609",tDim:"46",tBlur:"0",tSpeedLines:true,tSpeedColor:"#ffd166",tSpeedStrength:"42",
    tBold:false,tItalic:false,tShadow:true,tStroke:"0",tLine:"#0a101e",tAlign:"left"},
  vs:{tTitle:"찬반 대결",tBadge:"",tFill:"#ffffff",tAccent:"#ffcf00",tFont:"Black Han Sans",tSize:"118",
    tBgMode:"gradient",tBg1:"#0b3f9e",tBg2:"#8a1010",tDim:"42",tBlur:"0",tSpeedLines:false,tSpeedColor:"#ffffff",tSpeedStrength:"40",
    tBold:false,tItalic:false,tShadow:true,tStroke:"0",tLine:"#0a101e",tAlign:"center"},
  fun:{tTitle:"대박!\n이게 된다고?",tBadge:"ㅋㅋㅋ",tFill:"#ffe600",tAccent:"#ff4fa3",tFont:"Black Han Sans",tSize:"132",
    tBgMode:"gradient",tBg1:"#5b1a8a",tBg2:"#101a44",tDim:"34",tBlur:"0",tSpeedLines:true,tSpeedColor:"#ff8ad1",tSpeedStrength:"52",
    tBold:false,tItalic:false,tShadow:true,tStroke:"0",tLine:"#111111",tAlign:"center"},
  interview:{tTitle:"“현장의 목소리를\n듣다”",tBadge:"인터뷰",tFill:"#ffffff",tAccent:"#0b4ea2",tFont:"Pretendard",tSize:"100",
    tBgMode:"gradient",tBg1:"#132a4a",tBg2:"#05080e",tDim:"50",tBlur:"0",tSpeedLines:false,tSpeedColor:"#ffffff",tSpeedStrength:"40",
    tBold:false,tItalic:false,tShadow:true,tStroke:"0",tLine:"#0a101e",tAlign:"left"},
  radio:{tTitle:"밤 12시,\n당신의 사연",tBadge:"",tFill:"#fff2d6",tAccent:"#7a3fd0",tFont:"Jua",tSize:"116",
    tBgMode:"gradient",tBg1:"#2a1a5e",tBg2:"#0a0f2b",tDim:"42",tBlur:"0",tSpeedLines:false,tSpeedColor:"#ffffff",tSpeedStrength:"40",
    tBold:false,tItalic:false,tShadow:true,tStroke:"0",tLine:"#0a101e",tAlign:"center"},
  blank:{tTitle:"제목을 입력하세요",tBadge:"",tFill:"#ffffff",tAccent:"#f5b301",tFont:"Pretendard",tSize:"130",
    tBgMode:"gradient",tBg1:"#1b2740",tBg2:"#0a0f1a",tDim:"30",tBlur:"0",tSpeedLines:false,tSpeedColor:"#ffffff",tSpeedStrength:"40",
    tBold:false,tItalic:false,tShadow:true,tStroke:"0",tLine:"#0a101e",tAlign:"left"}
};
/* =====================================================================
   11) 작업창 인라인 자막 입력 (뉴스·예능·PVW·썸네일) + 선택 부분 서식
   ===================================================================== */
state.inline=null;
window.addEventListener("keydown",e=>{
  if(e.isComposing||e.repeat)return;
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key!=="Enter"&&e.key!=="F2")return;
  const pg=activePage();
  if(pg!=="news"&&pg!=="fun"&&pg!=="thumb")return;
  if(isTextEntryTarget(e.target))return;
  if(state.inline)return;
  if(state.selEl&&openInlineForSelectedElement(pg)){e.preventDefault();e.stopPropagation();}
},true);
/* ---- 선택 구간 부분 서식 (하단 세부 설정 입력칸에서 드래그 선택 후 B·I·색) ---- */
const RICH_FIELDS={nTitle:["news","nTitle"],fText:["fun","fText"],tTitle:["thumb","tTitle"]};
/* =====================================================================
   13) v1.6.6: 뉴스 CG AI 도우미 (설정 · 기사→CG 자동 제작 · 송출 전 검수)
   ===================================================================== */
const AI_DEFAULTS={
  ollama:{endpoint:"http://127.0.0.1:11434",model:"qwen2.5:7b"},
  openai:{endpoint:"https://api.openai.com/v1",model:"gpt-4o-mini"},
  gemini:{endpoint:"https://generativelanguage.googleapis.com/v1beta",model:"gemini-2.0-flash"},
  rules:{endpoint:"",model:""}
};
state.ai={provider:"rules",providerLabel:"규칙 기반 (AI 미연결 시 기본 동작)",endpoint:"",model:"",hasKey:false,configured:false,providers:[]};
const AI_ARTICLE_SAMPLE="울산시, 신형 전기버스 100대 도입\n울산시는 오는 3월부터 신형 전기버스 100대를 도입한다. 김철수 울산시장은 10일 기자회견을 열고 3천억 원을 투입하겠다고 밝혔다. 시는 2027년까지 충전소 20곳을 설치할 계획이다.";
state.aiCg={plan:null,sourceText:""};
/* ---- AI 송출 전 검수 ---- */
state.preflight={findings:[],ranAt:0,mode:"",note:"",ruleCount:0,aiCount:0};
try{initV165UI();}catch(err){console.error("initV165UI",err);}
drawAll();
renderScenes();
try{initTornadoUI();}catch(err){console.error("initTornadoUI",err);}
try{if(typeof initFunSubTabs==="function")initFunSubTabs();}catch(err){console.error("initFunSubTabs",err);}
/* ---------- 창 하나만 사용 (주인 창 보호) ----------
   서버가 창 하나만 주인으로 인정한다. 주인 창은 2초마다 heartbeat를
   보내고, 다른 창은 오버레이로 막힌다. [이 창에서 사용하기]를 누르면
   강제로 넘겨받고 원래 창은 다음 heartbeat에서 막힌다.
   새로고침해도 sessionStorage의 id가 유지돼 자기 창에 막히지 않는다. */
(function windowGuard(){
  let winId=null;
  try{winId=sessionStorage.getItem("photoshop-window-id");}catch(e){}
  if(!winId){
    winId=(window.crypto&&crypto.randomUUID)?crypto.randomUUID()
      :"win-"+Date.now()+"-"+Math.random().toString(36).slice(2);
    try{sessionStorage.setItem("photoshop-window-id",winId);}catch(e){}
  }
  const lock=$("windowLock");
  let isOwner=false,timer=null;

  async function post(path,extra){
    const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify(Object.assign({id:winId},extra||{}))});
    return r.json();
  }
  function setOwner(owner){
    isOwner=owner;
    lock.classList.toggle("show",!owner);
    clearInterval(timer);
    // 주인: heartbeat로 생존 알림 / 막힌 창: 주인 창이 닫히면 자동으로 풀리게 재신청
    timer=setInterval(owner?heartbeat:tryClaim,2000);
  }
  async function tryClaim(){
    try{const d=await post("/api/window/claim");setOwner(!!d.owner);}
    catch(e){setOwner(true);} // 서버와 못 닿으면 막지 않는다
  }
  async function heartbeat(){
    try{const d=await post("/api/window/heartbeat");if(!d.owner)setOwner(false);}
    catch(e){/* 일시적 실패는 다음 heartbeat에서 회복 */}
  }
  $("btnTakeWindow").addEventListener("click",async()=>{
    try{const d=await post("/api/window/claim",{force:true});setOwner(!!d.owner);
      if(d.owner)toast("이 창에서 사용합니다");}
    catch(e){setOwner(true);}
  });
  // 탭으로 돌아오면 즉시 생존을 알려 만료로 주인 자격을 잃지 않게 한다.
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&isOwner)heartbeat();});
  window.addEventListener("focus",()=>{if(isOwner)heartbeat();});
  // 창을 닫으면 주인 자격을 반납해 exe를 다시 눌렀을 때 바로 열리게 한다.
  window.addEventListener("pagehide",()=>{
    if(!isOwner)return;
    const body=JSON.stringify({id:winId});
    if(navigator.sendBeacon){
      navigator.sendBeacon("/api/window/release",new Blob([body],{type:"application/json"}));
    }else{
      fetch("/api/window/release",{method:"POST",keepalive:true,
        headers:{"Content-Type":"application/json"},body});
    }
  });
  tryClaim();
})();
let thumbRefreshTimer=null;
const EL_INSPECT_FIELDS=[["Text","text"],["Font","font"],["Size","size"],["Color","color"],["Bg","bg"],
  ["BgAlpha","bgAlpha"],["Opacity","opacity"],["Radius","radius"],["BorderColor","borderColor"],["BorderW","borderW"],
  ["Align","align"],["X","x"],["Y","y"],["W","w"],["H","h"]];
window.addEventListener("keydown",e=>{
  const tag=(e.target&&e.target.tagName||"").toLowerCase();
  const editable=["input","textarea","select"].includes(tag)||(e.target&&e.target.isContentEditable);
  if(editable)return;
  if(!(e.ctrlKey||e.metaKey))return;
  if((e.key||"").toLowerCase()!=="c")return;
  const page=activePage();
  if(page==="cut"&&(state.work||state.img)){e.preventDefault();copyCutImageToClipboard();return;}
  if((page==="news"||page==="fun")&&state.selEl){
    const el=selectedDesignElement(page);
    if(el){state.clipEl=JSON.parse(JSON.stringify(el));toast("선택한 요소를 복사했습니다 — Ctrl+V로 붙여 넣으세요");e.preventDefault();}
  }
});
/* ---------- 모든 페이지 목록 우클릭 메뉴 ---------- */
(function psContextMenuInit(){
  let menu=null;
  function ensureMenu(){
    if(menu)return menu;
    menu=document.createElement("div");
    menu.id="psContextMenu";menu.setAttribute("role","menu");menu.setAttribute("aria-label","페이지 목록 메뉴");
    document.body.appendChild(menu);
    return menu;
  }
  function hide(){if(menu)menu.classList.remove("on");}
  function show(x,y,title,items){
    const m=ensureMenu();m.innerHTML="";
    if(title){const t=document.createElement("div");t.className="cm-title";t.textContent=title;m.appendChild(t);}
    for(const it of items){
      if(it==="sep"){const sep=document.createElement("div");sep.className="cm-sep";m.appendChild(sep);continue;}
      const b=document.createElement("button");b.type="button";b.setAttribute("role","menuitem");
      if(it.danger)b.className="danger";
      const ic=document.createElement("span");ic.textContent=it.icon||"";b.appendChild(ic);
      const lb=document.createElement("span");lb.textContent=it.label;b.appendChild(lb);
      if(it.key){const k=document.createElement("span");k.className="cm-key";k.textContent=it.key;b.appendChild(k);}
      b.addEventListener("click",ev=>{ev.stopPropagation();hide();try{it.fn();}catch(err){toast("실행 실패: "+(err&&err.message||err));}});
      m.appendChild(b);
    }
    m.classList.add("on");
    m.style.left="0px";m.style.top="0px";
    const r=m.getBoundingClientRect(),vw=window.innerWidth,vh=window.innerHeight;
    let px=x,py=y;
    if(px+r.width>vw-8)px=Math.max(8,vw-r.width-8);
    if(py+r.height>vh-8)py=Math.max(8,vh-r.height-8);
    m.style.left=Math.max(8,px)+"px";m.style.top=Math.max(8,py)+"px";
  }
  document.addEventListener("contextmenu",e=>{
    const row=e.target.closest("#sceneList .scene, #newsSceneList .prow, #funSceneList .prow, #scrollSceneList .prow");
    const zone=e.target.closest("#sceneList, #newsSceneList, #funSceneList, #scrollSceneList");
    if(!zone)return;
    if(!row&&!zone.matches("#sceneList, #newsSceneList, #funSceneList, #scrollSceneList"))return;
    e.preventDefault();
    const r=row?row.getBoundingClientRect():null;
    let idx=-1;
    if(row){
      idx=row.dataset.i!=null?+row.dataset.i:-1;
      if(!(idx>=0&&state.scenes[idx]))idx=Array.prototype.indexOf.call(zone.children,row);
    }
    const valid=idx>=0&&!!state.scenes[idx];
    const items=[];
    if(valid){
      items.push({icon:"📺",label:"스탠바이 (PVW)",key:shortcutDisplay("standby"),fn:()=>standbyScene(idx,true)});
      items.push({icon:"▶",label:"즉시 송출 (PGM TAKE)",key:shortcutDisplay("take"),fn:()=>takeScene(idx)});
      items.push({icon:"✏",label:"제작 탭에서 편집",fn:()=>editScene(idx)});
      items.push("sep");
      items.push({icon:"⧉",label:"복제",fn:()=>dupScene(idx)});
      items.push({icon:"🗑",label:"삭제",danger:true,fn:()=>delScene(idx)});
      items.push("sep");
    }
    const blankType=zone.id==="funSceneList"?"fun":(zone.id==="newsSceneList"?"news":"news");
    items.push({icon:"📄",label:"빈 페이지 추가 (템플릿 없이)",fn:()=>{
      addBlankScene(blankType);
      if(zone.id!=="sceneList"&&!$("page-"+blankType).classList.contains("on"))openPage(blankType);
    }});
    items.push({icon:"＋",label:"현재 템플릿으로 새 페이지 추가",fn:()=>{
      if(zone.id==="funSceneList"){openPage("fun");addScene("fun");}
      else if(zone.id==="newsSceneList"){openPage("news");addScene("news");}
      else{openPage("broadcast");addScene("news");}
    }});
    show(r?Math.min(r.right-8,innerWidth-24):Math.min(e.clientX,innerWidth-24), r?r.top+14:e.clientY,
      valid?((idx+1)+"번 · "+sceneTitle(state.scenes[idx])):"페이지 목록", items);
  });
  document.addEventListener("click",e=>{if(menu&&menu.classList.contains("on")&&!e.target.closest("#psContextMenu"))hide();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape")hide();});
  window.addEventListener("resize",hide);
  document.addEventListener("scroll",hide,true);
})();
try{initV164UI();}catch(err){console.error("initV164UI",err);}
/* ---------- 업데이트 확인 · 종료 ----------
   v1.6.13: 자동 다운로드·진행률·재시작 교체를 제거하고, GitHub 최신 릴리즈 버전만 확인한다.
   새 버전이 있으면 "새 버전 vX.X.X 출시" 알림과 릴리즈 페이지(다운로드 창) 열기 버튼만 보여 준다.
   이미 최신이면 "최신 버전입니다 (vX.X.X)"로 간단히 알려 준다.
   [종료]는 서버까지 완전히 끈다. */
(function updateAndQuit(){
  const bar=$("updateBar"),title=$("updateTitle"),msg=$("updateMsg"),
        btnCheck=$("btnUpdateCheck"),btnCheckTop=$("btnUpdateCheckTop"),
        btnRelease=$("btnUpdateRelease"),btnLater=$("btnUpdateLater");
  const RELEASE_FALLBACK="https://github.com/ju78young/PhotoShop/releases/latest";
  let timer=null,dismissed=false,releaseUrl=RELEASE_FALLBACK;
  async function api(path,post){
    const r=await fetch(path,post?{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}:undefined);
    return r.json();
  }
  function openRelease(){
    const url=releaseUrl||RELEASE_FALLBACK;
    try{
      const w=window.open(url,"_blank","noopener");
      if(w){try{w.opener=null;}catch(e){}}
      else location.href=url;
    }catch(e){try{location.href=url;}catch(_){}}
  }
  function showLatest(text){
    const t=text||"최신 버전입니다.";
    toast(t);
    const sv=$("settingsVersion");
    if(sv)sv.textContent=t;
  }
  function render(d){
    if(!d)return;
    if(d.current)$("verNow").textContent="v"+d.current;
    if(d.release_url)releaseUrl=d.release_url;
    const busy=d.state==="checking";
    if(btnCheck){btnCheck.disabled=busy;btnCheck.textContent=busy?"확인 중…":"업데이트 확인";}
    if(btnCheckTop){btnCheckTop.disabled=busy;btnCheckTop.textContent=busy?"⏳ 확인 중":"🔄 업데이트";}
    const show=!dismissed&&!!d.update_available;
    if(bar)bar.classList.toggle("on",show);
    if(show){
      if(title)title.textContent="새 버전 v"+(d.latest||"")+" 출시";
      if(msg)msg.textContent="GitHub 릴리즈 페이지에서 새 버전을 내려받아 설치해 주세요. (자동 교체는 지원하지 않습니다)";
      const sv=$("settingsVersion");
      if(sv)sv.textContent="새 버전 v"+(d.latest||"")+" 출시";
    }
    clearInterval(timer);
    if(busy)timer=setInterval(poll,700);
  }
  async function poll(){try{render(await api("/api/update/status"));}catch(e){}}
  async function checkForUpdate(){
    dismissed=false;
    try{
      const d=await api("/api/update/check",true);
      render(d);
      // 확인이 끝나면 결과를 알려 준다 (최신이면 "최신 버전입니다 (v현재)", 새 버전이면 바)
      const wait=setInterval(async()=>{
        try{
          const s=await api("/api/update/status");render(s);
          if(s.state!=="checking"){
            clearInterval(wait);
            if(!s.update_available)showLatest(s.message||("최신 버전입니다 (v"+(s.current||"")+")"));
          }
        }catch(e){clearInterval(wait);}
      },700);
    }catch(e){toast("업데이트를 확인하지 못했습니다.");}
  }
  if(btnCheck)btnCheck.addEventListener("click",checkForUpdate);
  if(btnCheckTop)btnCheckTop.addEventListener("click",checkForUpdate);
  if(btnRelease)btnRelease.addEventListener("click",openRelease);
  if(btnLater)btnLater.addEventListener("click",()=>{dismissed=true;if(bar)bar.classList.remove("on");});
  $("btnQuit").addEventListener("click",async()=>{
    if(!confirm("LiveCG Studio를 종료할까요?\n작업 중인 내용은 저장해 두세요."))return;
    try{await api("/api/shutdown",true);}catch(e){}
    document.body.innerHTML="<div style='padding:60px 20px;text-align:center;font-size:22px;font-weight:800'>LiveCG Studio를 종료했습니다.<br><span style='font-size:16px;color:#5b6b82'>이 창을 닫으세요. 다시 쓰려면 PhotoShop.exe를 실행하세요.</span></div>";
  });
  async function doMakeShortcut(btn,label){
    if(btn){btn.disabled=true;btn.textContent="만드는 중…";}
    try{
      const d=await api("/api/shortcut",true);
      toast(d.message||(d.ok?"바탕화면에 LiveCG Studio 바로가기를 만들었습니다":"바로가기를 만들지 못했습니다"));
    }catch(e){toast("바로가기를 만들지 못했습니다");}
    finally{if(btn){btn.disabled=false;btn.textContent=label;}}
  }
  const btnShortcut=$("btnShortcut"),btnShortcutTop=$("btnShortcutTop");
  if(btnShortcut)btnShortcut.addEventListener("click",()=>doMakeShortcut(btnShortcut,"바로가기 만들기"));
  if(btnShortcutTop)btnShortcutTop.addEventListener("click",()=>doMakeShortcut(btnShortcutTop,"🔗 바로가기"));
  poll();
})();
/* =====================================================================
   v1.6.8 — 실사용 4대 요청 · 제작 목록 분리 · 예능 프로그램 편집 ·
            예능 바 프리셋/이모티콘 · 누끼 보관함(내장 106종) · 보안/안정화
   ===================================================================== */
const V168_WORK_KEYS={news:"photoshop-news-worklist",fun:"photoshop-fun-worklist"};
const V168_CUT_LIB_KEY="photoshop-cut-library";
const V168_FUN_PROGRAMS_KEY="photoshop-fun-programs";
/* ---------- v1.6.8 제작 목록 (뉴스/예능) — 방송송출 목록(state.scenes)과 분리 ---------- */
(function initV168WorkLists(){
  const n=loadStore(V168_WORK_KEYS.news,null);
  const f=loadStore(V168_WORK_KEYS.fun,null);
  state.newsWorkList=Array.isArray(n)?n.filter(x=>x&&typeof x==="object"&&(x.type==="news"||x.type==="scroll")).slice(0,SCENE_MAX):null;
  state.funWorkList=Array.isArray(f)?f.filter(x=>x&&typeof x==="object"&&x.type==="fun").slice(0,SCENE_MAX):null;
  if(state.newsWorkList===null){
    state.newsWorkList=state.scenes.filter(s=>s&&s.type==="news").map(s=>{const c=deepCloneV168(s);c.id=newSceneId();return c;});
    saveStore(V168_WORK_KEYS.news,state.newsWorkList);
  }
  if(state.funWorkList===null){
    state.funWorkList=state.scenes.filter(s=>s&&s.type==="fun").map(s=>{const c=deepCloneV168(s);c.id=newSceneId();return c;});
    saveStore(V168_WORK_KEYS.fun,state.funWorkList);
  }
  state.newsWorkList.forEach(s=>{if(!Array.isArray(s.elements))s.elements=[];});
  state.funWorkList.forEach(s=>{if(!Array.isArray(s.elements))s.elements=[];});
  state.workEditing=null;
  state.cutClipboard=state.cutClipboard||state.clipImg||"";
  state.cutClipboardName=state.cutClipboardName||"";
})();
let _workListRefreshTimer=null;
/* 작업창에서 입력할 때마다 제작 항목 자동 저장 */
document.addEventListener("input",e=>{
  if(state.applyingScene)return;
  const we=state.workEditing;if(!we)return;
  const item=workScene(we.kind,we.index);if(!item)return;
  const type=we.kind;
  if(item.type==="scroll"){
    if(e.target&&SCENE_DEFS.scroll.fields.includes(e.target.id)){
      const snap={type:"scroll",tpl:state.scrollTpl||"scroll_lower",
        fields:Object.assign({},scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl||"scroll_lower")),collectProdScrollFields(),collectProdScrollStyle())};
      snap.id=item.id;item.fields=snap.fields;item.tpl=snap.tpl;saveWorkList(we.kind);scheduleWorkListRefresh(we.kind);
    }
    return;
  }
  if(e.target&&SCENE_DEFS[type]&&SCENE_DEFS[type].fields.includes(e.target.id)){
    const prev=item;
    const snap=snapshotScene(type);
    snap.id=prev.id||newSceneId();
    if(prev.layout)snap.layout=prev.layout;
    if(prev.cue)snap.cue=prev.cue;
    if(Array.isArray(prev.elements))snap.elements=prev.elements;
    if(prev.spans&&typeof prev.spans==="object")snap.spans=prev.spans;
    snap.savedAt=Date.now();
    workListOf(type)[we.index]=snap;
    saveWorkList(type);
    scheduleWorkListRefresh(type);
  }
});
/* 제작 목록 우클릭 메뉴 */
(function wireWorkListContextMenuV168(){
  let menu=null;
  function ensureMenu(){if(menu)return menu;menu=document.createElement("div");menu.id="psWorkContextMenu";menu.setAttribute("role","menu");document.body.appendChild(menu);return menu;}
  function hide(){if(menu)menu.classList.remove("on");}
  document.addEventListener("contextmenu",e=>{
    const row=e.target.closest&&e.target.closest("#newsWorkList .prow, #funWorkList .prow");
    if(!row)return;
    e.preventDefault();
    const zone=row.closest("#newsWorkList, #funWorkList");
    const kind=zone&&zone.id==="funWorkList"?"fun":"news";
    const i=+row.dataset.i;const list=workListOf(kind);const item=list[i];
    if(!item)return;
    const m=ensureMenu();m.innerHTML="";
    const add=(icon,label,fn,danger)=>{
      const b=document.createElement("button");b.type="button";b.setAttribute("role","menuitem");
      if(danger)b.className="danger";
      const ic=document.createElement("span");ic.textContent=icon;
      const lb=document.createElement("span");lb.textContent=label;
      b.append(ic,lb);
      b.addEventListener("click",ev=>{ev.stopPropagation();hide();fn();});
      m.appendChild(b);
    };
    add("✏","제작 목록에서 편집",()=>loadWorkItem(kind,i));
    add("📡","방송송출 목록으로 보내기",()=>{state.workEditing={kind,index:i};sendWorkToBroadcast(kind,false);});
    add("⧉","제작 항목 복제",()=>{const c=deepCloneV168(item);c.id=newSceneId();list.splice(i+1,0,c);saveWorkList(kind);renderProdLists();toast("제작 항목을 복제했습니다");});
    add("🗑","제작 항목 삭제",()=>{const removed=list.splice(i,1)[0];if(state.workEditing&&state.workEditing.kind===kind&&state.workEditing.index===i){state.workEditing=null;state.selEl=null;}saveWorkList(kind);renderProdLists();toast("제작 항목을 삭제했습니다"+(removed?" — "+sceneTitle(removed):""));},true);
    m.classList.add("on");m.style.left="0px";m.style.top="0px";
    const r=m.getBoundingClientRect(),vw=innerWidth,vh=innerHeight;
    let px=e.clientX,py=e.clientY;
    if(px+r.width>vw-8)px=Math.max(8,vw-r.width-8);
    if(py+r.height>vh-8)py=Math.max(8,vh-r.height-8);
    m.style.left=px+"px";m.style.top=py+"px";
  });
  document.addEventListener("click",e=>{if(menu&&menu.classList.contains("on")&&!e.target.closest("#psWorkContextMenu"))hide();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape")hide();});
  window.addEventListener("resize",hide);
})();
/* 제작 목록 드래그 순서 변경 */
let workDragInfoV168=null;
(function wireWorkListDragV168(){
  const ROW="#newsWorkList .prow, #funWorkList .prow";
  const ZONE="#newsWorkList, #funWorkList";
  document.addEventListener("dragstart",e=>{
    const row=e.target.closest&&e.target.closest(ROW);if(!row)return;
    const zone=row.closest(ZONE);if(!zone)return;
    workDragInfoV168={row,zone};
    try{e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",row.dataset.i||"");}catch(err){}
    row.classList.add("dragging");
  });
  document.addEventListener("dragover",e=>{
    if(!workDragInfoV168)return;
    const over=e.target.closest&&e.target.closest(ROW);if(!over||over.closest(ZONE)!==workDragInfoV168.zone)return;
    e.preventDefault();try{e.dataTransfer.dropEffect="move";}catch(err){}
    document.querySelectorAll(".drag-insert-before,.drag-insert-after").forEach(el=>{if(el!==over)el.classList.remove("drag-insert-before","drag-insert-after");});
    const r=over.getBoundingClientRect();const after=+e.clientY>r.top+r.height/2;
    over.classList.toggle("drag-insert-after",after);over.classList.toggle("drag-insert-before",!after);
  });
  document.addEventListener("drop",e=>{
    if(!workDragInfoV168)return;
    const over=e.target.closest&&e.target.closest(ROW);
    if(!over||over.closest(ZONE)!==workDragInfoV168.zone){workDragInfoV168=null;clearListDragMarks();return;}
    e.preventDefault();
    const r=over.getBoundingClientRect();const after=+e.clientY>r.top+r.height/2;
    const info=workDragInfoV168;workDragInfoV168=null;
    const kind=info.zone.id==="funWorkList"?"fun":"news";
    const from=+info.row.dataset.i,tj=+over.dataset.i;
    clearListDragMarks();
    if(!isFinite(from)||!isFinite(tj)||from===tj)return;
    const to=after?(from<tj?tj:tj+1):(from<tj?tj-1:tj);
    if(to!==from)reorderWorkList(kind,from,to);
  });
  document.addEventListener("dragend",()=>{clearListDragMarks();workDragInfoV168=null;});
})();
/* Ctrl+V: state.cutClipboard 에 누끼가 있으면 스크린샷 스타일 복제보다 우선해 누끼 이미지 요소로 붙여넣기 */
window.addEventListener("keydown",e=>{
  if(e.isComposing)return;
  const tag=(e.target&&e.target.tagName||"").toLowerCase();
  const editable=["input","textarea","select"].includes(tag)||(e.target&&e.target.isContentEditable);
  if(editable)return;
  if(!(e.ctrlKey||e.metaKey)||e.shiftKey||e.altKey)return;
  if((e.key||"").toLowerCase()!=="v")return;
  const page=activePage();
  if(state.cutClipboard&&(page==="news"||page==="fun"||page==="thumb")){
    e.preventDefault();e.stopImmediatePropagation();
    pasteCutToType(page,true);
  }
},true);
document.addEventListener("paste",e=>{
  const tag=(e.target&&e.target.tagName||"").toLowerCase();
  const editable=["input","textarea","select"].includes(tag)||(e.target&&e.target.isContentEditable);
  if(editable)return;
  const page=activePage();
  if(state.cutClipboard&&(page==="news"||page==="fun"||page==="thumb")){
    e.preventDefault();e.stopImmediatePropagation();
    pasteCutToType(page,true);
  }
},true);
const FUN_EMOJIS_V168=["⚡","💢","💦","💖","✨","❓","❗","🔥","😂","👏","🎉","💣"];
/* ---------- 누끼 보관함: 내 누끼 저장 + 기본 내장 스티커(106종) ---------- */
state.cutLibrary=loadStore(V168_CUT_LIB_KEY,[]).filter(x=>x&&typeof x==="object"&&x.id&&x.dataUrl);
state.cutLibTarget=state.cutLibTarget||"news";
/* Alt+Esc · Ctrl+Shift+X = 전체 비우기 (방송송출) / 로고 화면 비우기 (로고송출)
   (Shift+Esc는 Edge/Chrome 작업 관리자 단축키라 구형 별칭만 유지) */
window.addEventListener("keydown",e=>{
  if(e.isComposing)return;
  const isAltEsc=e.altKey&&!e.shiftKey&&!e.ctrlKey&&(e.key==="Escape"||e.key==="Esc"||e.code==="Escape");
  const isCtrlShiftX=(e.ctrlKey||e.metaKey)&&e.shiftKey&&!e.altKey&&((e.key||"").toLowerCase()==="x");
  if(!isAltEsc&&!isCtrlShiftX)return;
  const bEl=$("page-broadcast"),lEl=$("page-logo");
  const bOn=!!(bEl&&bEl.classList.contains("on"));
  const lOn=!!(lEl&&lEl.classList.contains("on"));
  if(!bOn&&!lOn)return;
  e.preventDefault();e.stopImmediatePropagation();
  if(e.repeat)return;
  if(bOn&&typeof clearAllOutput==="function")clearAllOutput();
  else if(lOn&&typeof logoClearPgm==="function")logoClearPgm();
},true);
(function initV168UI(){
  // B3: 화면 비우기 버튼은 자동 넘김 정지까지 하는 cgClear 로 다시 연결
  rebindBtnV168("btnCgClear",()=>cgClear());
  // 제작 목록 전용 버튼 (기존 방송송출 목록에 넣던 동작을 제작 목록으로 분리)
  rebindBtnV168("btnNewsScene",()=>addWorkItem("news"));
  rebindBtnV168("btnFunScene",()=>addWorkItem("fun"));
  rebindBtnV168("btnNewBlankPage",()=>addBlankWorkItem("news"));
  rebindBtnV168("btnNewBlankFunPage",()=>addBlankWorkItem("fun"));
  // 제작 목록 IO + 방송송출로 보내기
  for(const kind of ["news","fun"]){
    const K=kind==="news"?"News":"Fun";
    bindClickV168("btn"+K+"WorkSave",()=>saveWorkListFile(kind));
    bindClickV168("btn"+K+"WorkLoad",()=>{const p=$(kind==="news"?"newsListPanel":"funListPanel");const inp=p&&p.querySelector(".workListFileInput");if(inp){inp.value="";inp.click();}});
    const panel=$(kind==="news"?"newsListPanel":"funListPanel");
    const inp=panel&&panel.querySelector(".workListFileInput");
    if(inp)inp.addEventListener("change",async e=>{const f=e.target.files[0];e.target.value="";if(f)await loadWorkListFile(kind,f);});
    bindClickV168("btn"+K+"WorkPng",()=>exportWorkPngZip(kind));
    bindClickV168("btn"+K+"WorkSend",()=>sendWorkToBroadcast(kind,false));
    bindClickV168("btn"+K+"WorkSendAll",()=>sendWorkToBroadcast(kind,true));
  }
  // A2 세이프가드 제작 탭 토글
  bindClickV168("btnProdSafeNews",()=>setSafeGuide(!safeGuideEnabled(),true));
  bindClickV168("btnProdSafeFun",()=>setSafeGuide(!safeGuideEnabled(),true));
  try{setSafeGuide(state.safeGuide,false);}catch(e){}
  // A1 누끼 복사/붙여넣기 + 누끼 보관함
  bindClickV168("btnCopyCut",()=>copyCutImageToClipboard());
  bindClickV168("btnPasteCutNews",()=>pasteCutToType("news",true));
  bindClickV168("btnPasteCutFun",()=>pasteCutToType("fun",true));
  bindClickV168("btnPasteCutThumb",()=>pasteCutToType("thumb",true));
  bindClickV168("btnCutLibSave",()=>saveCutToLibrary());
  bindClickV168("btnOpenCutLibCut",()=>openCutLibraryModal());
  bindClickV168("btnLibraryNews",()=>openCutLibraryModal());
  bindClickV168("btnLibraryFun",()=>openCutLibraryModal());
  bindClickV168("btnLibraryThumb",()=>openCutLibraryModal());
  bindClickV168("cutLibClose",()=>{const m=$("cutLibraryModal");if(m)m.hidden=true;});
  bindClickV168("cutLibClearSearch",()=>{const s=$("cutLibSearch");if(s){s.value="";renderCutLibrary();s.focus();}});
  const cutCat=$("cutLibCat"),cutSearch=$("cutLibSearch"),cutModal=$("cutLibraryModal");
  if(cutCat)cutCat.addEventListener("change",renderCutLibrary);
  if(cutSearch)cutSearch.addEventListener("input",renderCutLibrary);
  if(cutModal)cutModal.addEventListener("click",e=>{if(e.target===cutModal)cutModal.hidden=true;});
  document.addEventListener("keydown",e=>{const m=$("cutLibraryModal");if(e.key==="Escape"&&m&&!m.hidden)m.hidden=true;});
  // A3 예능 바 프리셋 + 이모티콘 팔레트
  const bp=$("funBarPresets");
  if(bp)bp.addEventListener("click",e=>{const b=e.target.closest("button[data-bar]");if(!b)return;addFunBarPreset(b.dataset.bar);});
  const ep=$("funEmojiPalette");
  if(ep){
    ep.innerHTML="";
    for(const em of FUN_EMOJIS_V168){
      const b=document.createElement("button");b.type="button";b.textContent=em;b.title="이모티콘 "+em+" 추가 (96px 텍스트 요소)";
      b.addEventListener("click",()=>addFunEmoji(em));
      ep.appendChild(b);
    }
  }
  // 예능 프로그램(세부 스타일) 편집 도구
  ensureFunPrograms();syncFunProgramStyles();
  bindClickV168("btnFunProgAdd",()=>addFunProgram());
  bindClickV168("btnFunProgRename",()=>renameFunProgram());
  bindClickV168("btnFunProgDel",()=>deleteFunProgram());
  bindClickV168("btnFunProgReset",()=>resetFunPrograms());
  bindClickV168("btnFunCardOverwrite",()=>overwriteFunCard());
  bindClickV168("btnFunCardAdd",()=>addFunCard());
  bindClickV168("btnFunCardDel",()=>deleteFunCard());
  // #funTpl 클릭: 프로그램 목록(기본 7 + 사용자 추가)에서 선택
  const ft=rebindBtnV168("funTpl",()=>{});
  if(ft){
    ft.addEventListener("click",e=>{
      const b=e.target.closest("button[data-tpl]");if(!b)return;
      const p=funProgramById(b.dataset.tpl);
      if(p){selectFunProgram(p.id,{focusPack:true});return;}
      const t=FUN_TEMPLATES.find(x=>x.id===b.dataset.tpl);
      if(t){applyFunTemplate(t);const pb=$("funPackBox");if(pb&&pb.scrollIntoView)try{pb.scrollIntoView({block:"nearest"});}catch(err){}}
    });
    renderFunProgramButtons(state.funTpl);
  }
  renderFunPack(state.funTpl);
  // 새 속성 입력칸(회전·외곽선·이중 그림자) 연결
  for(const type of ["news","fun"]){
    const p=elPrefix(type);
    const wire=(sfx,field,ev)=>{
      const c=$(p+"El"+sfx);if(!c)return;
      c.addEventListener(ev||"input",()=>{
        let v=c.value;
        if(c.type==="checkbox")v=c.checked;
        else if(field==="rotate")v=Math.max(-45,Math.min(45,+v||0));
        else if(field==="outlineW")v=Math.max(0,Math.min(80,+v||0));
        applyElChange(type,field,v);
      });
    };
    wire("Rotate","rotate");
    wire("OutlineColor","outlineColor");
    wire("OutlineW","outlineW");
    wire("Highlight","highlight");
    const ds=$(p+"ElDoubleShadow");
    if(ds)ds.addEventListener("click",()=>{const el=selectedDesignElement(type);if(!el)return;el.doubleShadow=!el.doubleShadow;applyElChange(type,"doubleShadow",el.doubleShadow);});
  }
  // 설정 탭 맨 위 템플릿 변환
  let settingsTplKind=null;
  document.querySelectorAll(".settingsTplConvert").forEach(b=>b.addEventListener("click",()=>{
    settingsTplKind=b.dataset.kind||"fcp";
    const inp=$("settingsTplFile");if(inp){inp.value="";inp.click();}
  }));
  const stf=$("settingsTplFile");
  if(stf)stf.addEventListener("change",async e=>{
    const f=e.target.files[0];e.target.value="";if(!f)return;
    const tsel=$("settingsTplTarget");const tv=tsel?tsel.value:"news";
    const kinds=tv==="both"?["news","fun"]:[tv==="fun"?"fun":"news"];
    for(const k of kinds){await convertTemplateFile(f,k);}
    const go=$("settingsTplGo")?$("settingsTplGo").checked:true;
    if(go){
      const dest=kinds[0];
      openPage(dest);
      toast("📦 템플릿 변환 완료 — "+(dest==="news"?"📰 뉴스자막":"🎉 예능자막")+" 메뉴로 이동했습니다 (내 템플릿에서 확인)");
    }
  });
  // 바로가기 자동 유지 토글
  const ask=$("autoShortcutKeepChk");
  if(ask){
    fetch("/api/app-settings").then(r=>r.json()).then(d=>{ask.checked=!!d.auto_shortcut_keep;}).catch(()=>{});
    ask.addEventListener("change",async()=>{
      try{
        const r=await fetch("/api/app-settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({auto_shortcut_keep:ask.checked})});
        const d=await r.json();
        ask.checked=!!d.auto_shortcut_keep;
        toast(ask.checked?"실행 시 바탕화면 바로가기를 자동으로 유지합니다":"바탕화면에서 지운 바로가기를 다시 만들지 않습니다 — 상단 [🔗 바로가기]로 언제든 다시 만들 수 있습니다");
      }catch(err){toast("바로가기 설정을 저장하지 못했습니다");}
    });
  }
  // 저장 폴더를 바꾸면 서버 허용 내보내기 폴더로 등록
  (function registerSavedExportDir(){
    const input=$("saveDir");if(!input)return;
    async function reg(dir){
      if(!dir)return;
      try{const r=await fetch("/api/save-config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({dir})});const d=await r.json();if(!d.ok&&d.message)toast(d.message);}catch(e){}
    }
    input.addEventListener("change",()=>reg(input.value.trim()));
    setTimeout(()=>{try{if(input.value.trim()&&localStorage.getItem("photoshop-save-dir")===input.value.trim())reg(input.value.trim());}catch(e){}},700);
  })();
  // 초기 렌더
  renderProdLists();
  if(typeof drawFun==="function"){try{drawFun();}catch(e){}}
  if(typeof drawNews==="function"){try{drawNews();}catch(e){}}
})();
/* v1.7.0: 서버 송출 엔진(cg_engine.py)과 상태 동기화·새로고침 복원 시작 */
if(typeof initCgEngineClient==="function"){try{initCgEngineClient();}catch(e){}}
/* =====================================================================
   v1.8.0 — 🎬 송출 엔진 (자체 / CasparCG 백그라운드 자동 연동) 설정 UI
   · ⚙ 설정 탭에서 엔진 모드·casparcg.exe 경로(자동 탐색)·AMCP·포맷·DeckLink·
     24시간 유지·새벽 자동 재기동을 서버 설정(/api/engine/caspar/*)에 저장/복원한다.
   ===================================================================== */
(function initV180CasparUI(){
  const $c=id=>document.getElementById(id);
  if(!$c("setEngine"))return;
  let casparDirty=false;
  function casparGetStatus(){
    return fetch("/api/engine/caspar/status").then(r=>r.json());
  }
  function casparPost(path,body){
    return fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body||{})}).then(r=>r.json());
  }
  function casparSyncDeckDisabled(){
    const two=$c("casparDeckChannels")&&$c("casparDeckChannels").value==="2";
    ["casparCh2Fill","casparCh2Key"].forEach(id=>{const el=$c(id);if(el)el.disabled=!two;});
  }
  function casparFormConfig(){
    const num=(v,d)=>{const n=parseInt(String(v==null?"":v).trim(),10);return isFinite(n)?n:d;};
    const p0={fill:($c("casparCh1Fill").value||"").trim()||"1",key:($c("casparCh1Key").value||"").trim()};
    const p1={fill:($c("casparCh2Fill").value||"").trim()||"3",key:($c("casparCh2Key").value||"").trim()};
    return {
      engine_mode:$c("casparEngineMode").value||"native",
      exe_path:($c("casparExePath").value||"").trim(),
      auto_start:!!$c("casparAutoStart").checked,
      amcp_host:($c("casparAmcpHost").value||"").trim()||"127.0.0.1",
      amcp_port:num($c("casparAmcpPort").value,5250),
      format:$c("casparFormat").value||"1080i59.94",
      decklink_channels:num($c("casparDeckChannels").value,1)>=2?2:1,
      decklink_ports:[p0,p1],
      keep_alive_on_close:!!$c("casparKeepAlive").checked,
      daily_restart_time:($c("casparDailyRestart").value||"").trim()
    };
  }
  function casparApplyConfig(c){
    if(!c)return;
    /* v1.8.2: 송출 엔진 모드를 기억 — CasparCG 모드에서는 로고 레이어(30)에 스크롤을 합성하지 않는다 */
    state.engineMode=(c.engine_mode==="casparcg")?"casparcg":"native";
    $c("casparEngineMode").value=c.engine_mode||"native";
    $c("casparExePath").value=c.exe_path||"";
    $c("casparAutoStart").checked=c.auto_start!==false;
    $c("casparKeepAlive").checked=c.keep_alive_on_close!==false;
    $c("casparDailyRestart").value=c.daily_restart_time||"";
    $c("casparAmcpHost").value=c.amcp_host||"127.0.0.1";
    $c("casparAmcpPort").value=c.amcp_port||5250;
    $c("casparFormat").value=c.format||"1080i59.94";
    $c("casparDeckChannels").value=String(+c.decklink_channels>=2?2:1);
    const ports=Array.isArray(c.decklink_ports)?c.decklink_ports:[];
    $c("casparCh1Fill").value=(ports[0]&&ports[0].fill)||"1";
    $c("casparCh1Key").value=(ports[0]&&ports[0].key)||"";
    $c("casparCh2Fill").value=(ports[1]&&ports[1].fill)||"3";
    $c("casparCh2Key").value=(ports[1]&&ports[1].key)||"";
    casparSyncDeckDisabled();
  }
  function casparRenderStatus(st){
    if(!st||!st.ok)return;
    if(st.config&&!casparDirty)casparApplyConfig(st.config);
    const chip=$c("casparChip");
    if(chip){
      const state=st.state||"stopped";
      chip.className="caspar-chip "+(state==="running"||state==="adopted"?"ok":(state==="disabled"?"off":"warn"));
      chip.textContent=state==="running"?("CasparCG 실행 중"+(st.pid?" · PID "+st.pid:""))
        :state==="adopted"?"CasparCG 연결됨 (외부 실행)"
        :state==="disabled"?"자체 엔진 사용 중"
        :"CasparCG 꺼짐";
    }
    const info=$c("casparExeInfo");
    if(info){
      if(st.exe_found){
        const src={settings:"설정 경로",app_folder:"앱 폴더",casparcg_dir:"C:\\CasparCG",program_files:"Program Files",path:"PATH",env:"환경변수",extra:"추가 경로"}[st.exe_source]||st.exe_source||"자동 탐색";
        info.textContent="casparcg.exe: "+st.exe_path+" ("+src+")";
      }else{
        info.textContent=st.invalid_configured_exe
          ?"입력한 경로에서 casparcg.exe를 찾지 못했습니다 — [경로 자동 찾기]를 눌러 보세요."
          :"casparcg.exe를 찾지 못했습니다 — 경로를 입력하거나 [경로 자동 찾기]를 눌러 보세요.";
      }
    }
    const status=$c("casparStatus");
    if(status){
      let t=st.state_message||st.last_message||"";
      if(st.state==="running"&&st.restart_required)t+=" · 설정 변경됨 — [중지] 후 [시작]하면 반영됩니다";
      if(st.last_error&&!st.running)t+=" · "+st.last_error;
      status.textContent=t||"중지됨";
    }
    const cs=st.clock_sync||{};
    const clock=$c("casparClockSync");
    if(clock){
      const off=+cs.offset_ms||0;
      clock.textContent="clock_sync: "+(cs.synced?"동기화됨":"기준 시각")+" · 오프셋 "+(off>0?"+":"")+off+"ms · 다음 초 정각까지 "+(cs.next_second_in_ms!=null?cs.next_second_in_ms+"ms":"-");
    }
  }
  async function casparRefresh(){
    try{const st=await casparGetStatus();casparRenderStatus(st);}catch(e){}
  }
  ["casparEngineMode","casparExePath","casparAutoStart","casparKeepAlive","casparDailyRestart",
   "casparAmcpHost","casparAmcpPort","casparFormat","casparDeckChannels",
   "casparCh1Fill","casparCh1Key","casparCh2Fill","casparCh2Key"].forEach(id=>{
    const el=$c(id);if(!el)return;
    el.addEventListener("input",()=>{casparDirty=true;});
    el.addEventListener("change",()=>{casparDirty=true;if(id==="casparDeckChannels")casparSyncDeckDisabled();});
  });
  $c("btnCasparSave").addEventListener("click",async()=>{
    try{
      const d=await casparPost("/api/engine/caspar/config",casparFormConfig());
      if(d&&d.ok){
        casparApplyConfig(d.config);casparDirty=false;
        toast("CasparCG 설정을 저장하고 casparcg.config를 생성했습니다"+(d.config_path?" — "+d.config_path:""));
      }else toast((d&&(d.message||d.error))||"CasparCG 설정을 저장하지 못했습니다");
      if(d&&d.warnings&&d.warnings.length)toast(d.warnings[0]);
      await casparRefresh();
    }catch(err){toast("CasparCG 설정을 저장하지 못했습니다: "+err.message);}
  });
  $c("btnCasparPreviewXml").addEventListener("click",async()=>{
    try{
      const d=await casparPost("/api/engine/caspar/preview-xml",casparFormConfig());
      const pre=$c("casparXmlPreview");
      if(d&&d.ok&&pre){
        pre.hidden=false;pre.textContent=d.xml;
        try{pre.scrollIntoView({block:"nearest"});}catch(e){}
        toast("casparcg.config XML 미리보기 (저장 전)");
      }else toast((d&&(d.message||d.error))||"XML을 만들지 못했습니다");
    }catch(err){toast("XML 미리보기 실패: "+err.message);}
  });
  $c("btnCasparTest").addEventListener("click",async()=>{
    const st0=$c("casparStatus");if(st0)st0.textContent="AMCP 연결 테스트 중…";
    try{
      const d=await casparPost("/api/engine/caspar/test",{host:$c("casparAmcpHost").value.trim(),port:+$c("casparAmcpPort").value||5250});
      if(st0)st0.textContent=d.message||(d.ok?"연결 성공":"연결 실패");
      toast(d.ok?("AMCP 연결 성공 — CasparCG "+(d.version||"?")):(d.error||d.message||"AMCP 연결 실패"));
      await casparRefresh();
    }catch(err){if(st0)st0.textContent="AMCP 연결 테스트 실패: "+err.message;}
  });
  $c("btnCasparDetect").addEventListener("click",async()=>{
    try{
      const d=await casparPost("/api/engine/caspar/detect",{});
      if(d&&d.found){$c("casparExePath").value=d.path||"";casparDirty=true;}
      toast((d&&d.message)||(d&&d.found?"casparcg.exe를 찾았습니다":"casparcg.exe를 찾지 못했습니다"));
      await casparRefresh();
    }catch(err){toast("경로 자동 찾기 실패: "+err.message);}
  });
  $c("btnCasparStart").addEventListener("click",async()=>{
    try{
      const d=await casparPost("/api/engine/caspar/start",{});
      if(d&&d.status){casparDirty=false;casparRenderStatus(d.status);if(!d.ok)casparDirty=false;}
      else await casparRefresh();
      toast((d&&(d.message||d.error))||(d&&d.ok?"CasparCG를 시작했습니다":"CasparCG를 시작하지 못했습니다"));
    }catch(err){toast("CasparCG 시작 실패: "+err.message);}
  });
  $c("btnCasparStop").addEventListener("click",async()=>{
    try{
      const d=await casparPost("/api/engine/caspar/stop",{});
      if(d&&d.status){casparDirty=false;casparRenderStatus(d.status);}
      else await casparRefresh();
      toast((d&&(d.message||d.error))||(d&&d.ok?"CasparCG를 종료했습니다":"CasparCG를 종료하지 못했습니다"));
    }catch(err){toast("CasparCG 중지 실패: "+err.message);}
  });
  (async function casparInit(){
    try{
      const st=await casparGetStatus();
      if(st&&st.ok&&st.config){casparApplyConfig(st.config);casparDirty=false;}
      casparRenderStatus(st);
    }catch(e){}
  })();
  setInterval(()=>{
    const pg=$c("page-settings");
    if(pg&&pg.classList.contains("on")&&!casparDirty)casparRefresh();
  },3500);
})();
