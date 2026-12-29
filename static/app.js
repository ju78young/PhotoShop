"use strict";
/* PhotoShop 앱 동작 */
let FONT='"Pretendard","Malgun Gothic","Apple SD Gothic Neo",sans-serif';
function fontFamily(name){return `"${name||"Pretendard"}","Pretendard","Malgun Gothic",sans-serif`;}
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
  cgPgmId:null, cgPreviewId:null, cgCursorId:null, cgPgmHeld:null,   // v1.6.3: 장면 id 기준 PVW/PGM/선택 추적
  cgBusy:false, cgFadeUntil:0, cgLastError:"", cgWasRunning:false, cgPgmLast:null, cgPvwLast:null,
};
/* v1.6.4: 자막 디자인 요소(텍스트·도형·이미지) · 세이프가드 · 클립보드 복사/붙여넣기 */
state.draftEls={news:[],fun:[]};
state.selEl=null;              // 선택한 디자인 요소 id
state.safeGuide=(function(){try{return localStorage.getItem("photoshop-safe-guide")!=="0";}catch(e){return true;}})();
state.clipEl=null;             // Ctrl+C 로 복사한 요소
state.clipImg="";              // Ctrl+C 로 복사한 누끼 이미지(dataURL)
state._renderElsOverride=null; // 장면 렌더링 중 요소 배열 임시 지정
/* ---------- v1.6.3 장면 고유 id · PGM/PVW 상태 재계산 ----------
   배열 인덱스는 정렬·삭제·불러오기로 바뀌므로, 실제 선택/PVW/PGM은 장면 id로 따라간다.
   기존 저장 목록(v1.6.2 이하)에 id가 없으면 불러올 때 자동으로 붙인다. */
let sceneIdSeq=0;
function newSceneId(){
  sceneIdSeq++;
  return "s"+Date.now().toString(36)+"-"+sceneIdSeq.toString(36)+"-"+Math.random().toString(36).slice(2,6);
}
function ensureSceneIds(list){
  const arr=list||state.scenes||[];
  const seen=new Set();
  for(const s of arr){
    if(!s||typeof s!=="object")continue;
    if(typeof s.id!=="string"||!s.id||seen.has(s.id))s.id=newSceneId();
    seen.add(s.id);
  }
  return arr;
}
function sceneIndexById(id,list){
  if(!id)return -1;
  const arr=list||state.scenes||[];
  for(let i=0;i<arr.length;i++)if(arr[i]&&arr[i].id===id)return i;
  return -1;
}
function setCgCursor(i){state.cgCursor=i;state.cgCursorId=(state.scenes[i]&&state.scenes[i].id)||null;}
function setCgPreview(i){state.cgPreview=i;state.cgPreviewId=(state.scenes[i]&&state.scenes[i].id)||null;}
function setCgPgm(i){
  state.cgPgm=i;
  state.cgPgmId=(i>=0&&state.scenes[i]&&state.scenes[i].id)||null;
  if(i>=0)state.cgPgmHeld=null;
}
function pgmScene(){
  if(state.cgPgm>=0&&state.scenes[state.cgPgm])return state.scenes[state.cgPgm];
  return state.cgPgmHeld||null;
}
function pvwScene(){return state.scenes[state.cgPreview]||null;}
function sceneIsPgm(scene){return !!(scene&&state.cgPgmId&&scene.id===state.cgPgmId);}
function sceneIsPvw(scene){return !!(scene&&state.cgPreviewId&&scene.id===state.cgPreviewId);}
/* 목록이 바뀐 뒤 id로 PGM/PVW/선택 인덱스를 다시 맞춘다.
   송출 중이던 PGM 장면이 목록에서 사라졌다면 그 장면을 cgPgmHeld로 붙잡아
   화면과 PGM 표시가 갑자기 비지 않게 한다. */
function syncCgState(prevPgmScene){
  ensureSceneIds(state.scenes);
  const n=state.scenes.length;
  const pi=sceneIndexById(state.cgPgmId);
  if(pi>=0){state.cgPgm=pi;state.cgPgmHeld=null;}
  else{
    state.cgPgm=-1;
    if(state.cgPgmId&&state.cgRunning&&prevPgmScene&&prevPgmScene.id===state.cgPgmId){
      if(!state.cgPgmHeld)state.cgPgmHeld=prevPgmScene;
    }else if(!state.cgRunning){
      state.cgPgmHeld=null;state.cgPgmId=null;
    }
  }
  if(!n){
    state.cgPgm=-1;state.cgPgmId=null;if(!state.cgRunning)state.cgPgmHeld=null;
    state.cgPreview=0;state.cgPreviewId=null;state.cgCursor=0;state.cgCursorId=null;
    return;
  }
  let vi=sceneIndexById(state.cgPreviewId);
  if(vi<0){vi=Math.max(0,Math.min(state.cgPreview||0,n-1));state.cgPreviewId=state.scenes[vi].id;}
  state.cgPreview=vi;
  let ci=sceneIndexById(state.cgCursorId);
  if(ci<0){ci=Math.max(0,Math.min(state.cgCursor||0,n-1));state.cgCursorId=state.scenes[ci].id;}
  state.cgCursor=ci;
}
function sceneIdSeqInit(){
  // localStorage에 남은 id와 새 id가 겹치지 않게 시퀀스를 올린다
  for(const s of state.scenes){if(s&&typeof s.id==="string"){const m=/-([0-9a-z]+)-/.exec(s.id);if(m){const v=parseInt(m[1],36);if(isFinite(v)&&v>sceneIdSeq)sceneIdSeq=v;}}}
}
function mkCanvas(w,h){const c=document.createElement("canvas");c.width=w;c.height=h;return c;}
function cloneCanvas(src){const c=mkCanvas(src.width,src.height);c.getContext("2d").drawImage(src,0,0);return c;}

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
function isGifSrc(src){return !!src&&(/^data:image\/gif/i.test(src)||/\.gif(\?|#|$)/i.test(String(src)));}
function gifCacheBytes(){let b=0;for(const g of GIF_STATES.values())b+=(g.bytes||0);return b;}
function gifCacheStats(){return {entries:GIF_STATES.size,bytes:gifCacheBytes(),closed:GIF_CACHE_STATS.closed,evicted:GIF_CACHE_STATS.evicted,decodeErrors:GIF_CACHE_STATS.decodeErrors,fallbacks:GIF_CACHE_STATS.fallbacks};}
function releaseGifState(key,g){
  g=g||GIF_STATES.get(key);
  if(!g)return false;
  if(g.bitmaps){
    for(const bm of g.bitmaps){
      if(bm&&typeof bm.close==="function"){try{bm.close();GIF_CACHE_STATS.closed++;}catch(e){}}
    }
  }
  g.bitmaps=null;g.ready=false;g.released=true;
  try{if(g.decoder&&typeof g.decoder.close==="function")g.decoder.close();}catch(e){}
  g.decoder=null;
  try{
    const hold=document.getElementById("gifHold");
    if(hold&&g.src)hold.querySelectorAll("img[data-gif-src]").forEach(im=>{if(im.dataset.gifSrc===g.src)im.remove();});
  }catch(e){}
  if(g.img){try{g.img.onload=null;g.img.onerror=null;g.img.src="";}catch(e){}}
  g.img=null;
  if(GIF_STATES.get(key)===g)GIF_STATES.delete(key);
  return true;
}
/* 캐시에서 오래 안 쓴 항목부터 해제한다. 새 항목을 넣기 전 minExtra만큼 자리를 비운다. */
function evictGifCache(minExtra){
  minExtra=minExtra||0;
  let total=gifCacheBytes();
  let guard=0;
  while(GIF_STATES.size+minExtra>GIF_LIMITS.maxEntries||total>GIF_LIMITS.maxBytes){
    if(GIF_STATES.size<=1&&minExtra===0)break;
    if(GIF_STATES.size===0)break;
    const now=performance.now();
    let victimKey=null,victim=null;
    for(const [k,g] of GIF_STATES){
      if((g.graceUntil||0)>now)continue;      // 방금 쓰인 항목은 잠시 보호
      if(!victim||(g.lastUsed||0)<(victim.lastUsed||0)){victim=g;victimKey=k;}
    }
    if(!victim){
      // 모두 방금 쓰인 항목이면 가장 오래된 것부터 (상한은 항상 지킨다)
      for(const [k,g] of GIF_STATES){if(!victim||(g.lastUsed||0)<(victim.lastUsed||0)){victim=g;victimKey=k;}}
    }
    if(!victim)break;
    total-=victim.bytes||0;
    releaseGifState(victimKey,victim);
    GIF_CACHE_STATS.evicted++;
    if(++guard>400)break;
  }
}
function clearGifCache(){for(const [k,g] of [...GIF_STATES])releaseGifState(k,g);}
/* GIF 로고를 교체·삭제했을 때 그 src를 더 이상 아무 곳(오버레이·뉴스 로고·장면들)에서
   쓰지 않으면 캐시에서 즉시 해제해 비트맵을 닫는다. */
function gifRefCount(src){
  if(!src)return 0;
  let n=0;
  for(const it of (state.logoItems||[])){if(it&&it.src===src)n++;}
  const nli=$("nLogoImg");if(nli&&nli.value===src)n++;
  for(const sc of (state.scenes||[])){if(sc&&sc.fields&&sc.fields.nLogoImg===src)n++;}
  return n;
}
function releaseGifIfUnused(src){
  if(!src||!isGifSrc(src))return false;
  if(gifRefCount(src)>0)return false;
  return releaseGifState(src);
}
function gifDecodeFallback(g,msg){
  if(!g||g.fallbackShown)return;
  g.fallbackShown=true;GIF_CACHE_STATS.fallbacks++;
  try{g.err=true;}catch(e){}
  const now=performance.now();
  if(gifFallbackToastAt&&now-gifFallbackToastAt<2000)return;
  gifFallbackToastAt=now;
  try{toast(msg);}catch(e){}
}
function nudgeGifRedraw(){
  if(document.getElementById("page-news")&&document.getElementById("page-news").classList.contains("on")&&!document.hidden){
    const src=$("nLogoImg")?$("nLogoImg").value:"";
    if(src&&isGifSrc(src)&&typeof drawNews==="function")drawNews();
  }
  if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on")&&!document.hidden){
    drawCgPvw(true);
  }
}
async function decodeGifFrames(g){
  const src=g.src;
  let dec=null,bms=null;
  try{
    const buf=await (await fetch(src)).arrayBuffer();
    if(buf.byteLength>GIF_LIMITS.maxSrcBytes)throw new Error("GIF 파일이 너무 큽니다");
    dec=new ImageDecoder({data:buf,type:"image/gif"});
    await dec.tracks.ready;
    await dec.completed;
    const track=dec.tracks.selectedTrack;
    const totalFrames=track.frameCount||1;
    const n=Math.max(1,Math.min(GIF_LIMITS.maxFrames,totalFrames));
    const durs=[];bms=[];let total=0,bytes=0;
    for(let i=0;i<n;i++){
      if(g.released||GIF_STATES.get(src)!==g)throw new Error("GIF 캐시에서 해제됨");
      const r=await dec.decode({frameIndex:i});
      const d=Math.max(20,(r.image.duration&&r.image.duration>0?r.image.duration/1000:100));
      durs.push(d);total+=d;
      const fw=r.image.displayWidth||r.image.codedWidth||0,fh=r.image.displayHeight||r.image.codedHeight||0;
      const fbytes=Math.max(1,fw*fh*4);
      if(bytes+fbytes>GIF_LIMITS.maxBytes){try{r.image.close();}catch(e){}break;}   // 한 GIF가 메모리 상한을 넘으면 앞 프레임까지만
      try{const bm=await createImageBitmap(r.image);bms.push(bm);bytes+=fbytes;g.w=g.w||bm.width;g.h=g.h||bm.height;}
      catch(e){bms.push(null);}
      try{r.image.close();}catch(e){}
    }
    if(g.released||GIF_STATES.get(src)!==g){
      for(const bm of bms){try{if(bm&&bm.close)bm.close();}catch(e){}}
      try{dec.close();}catch(e){}
      return;
    }
    if(!bms.some(Boolean))throw new Error("GIF 프레임을 읽지 못했습니다");
    g.bitmaps=bms;g.durs=durs;g.total=total||durs.length*100;g.decoder=dec;g.ready=true;g.bytes=bytes;
    if(totalFrames>n)g.truncated=true;
    evictGifCache();
  }catch(e){
    if(bms)for(const bm of bms){try{if(bm&&bm.close)bm.close();}catch(err){}}
    if(dec){try{dec.close();}catch(err){}}
    if(g.released)return;
    g.error=String(e&&e.message||e);g.isGif=false;
    GIF_CACHE_STATS.decodeErrors++;
    gifDecodeFallback(g,"GIF를 읽지 못해 정지 이미지로 표시합니다");
  }
  nudgeGifRedraw();
}
function gifState(src){
  if(!src)return null;
  let g=GIF_STATES.get(src);
  if(g&&!g.released){g.lastUsed=performance.now();g.graceUntil=g.lastUsed+GIF_LIMITS.evictGraceMs;return g;}
  evictGifCache(1);   // 새 항목 자리 확보
  const isGif=isGifSrc(src);
  g={src,isGif,ready:false,frames:null,durs:null,total:0,bitmaps:null,img:null,w:0,h:0,err:false,decoder:null,error:null,
     bytes:0,lastUsed:performance.now(),graceUntil:0,released:false,fallbackShown:false};
  GIF_STATES.set(src,g);
  // 정적 이미지(및 ImageDecoder 실패 시 폴백): 숨김 <img>
  const img=new Image();
  img.onload=()=>{if(g.released)return;g.img=img;if(!g.w||!g.h){g.w=img.naturalWidth||img.width;g.h=img.naturalHeight||img.height;}try{if(typeof scheduleImageRedraw==="function")scheduleImageRedraw();}catch(e){}};
  img.onerror=()=>{if(!g.released&&(!g.bitmaps||!g.bitmaps.length)){g.err=true;gifDecodeFallback(g,isGif?"GIF를 읽지 못해 정지 이미지로 표시합니다":"이미지를 열지 못했습니다");}};
  img.src=src;
  g.img=img;
  if(isGif){
    if(src.length>GIF_LIMITS.maxSrcBytes*1.4){
      g.isGif=false;g.error="GIF 파일이 너무 큽니다";
      gifDecodeFallback(g,"GIF가 너무 커서 정지 이미지로 표시합니다");
    }else if(typeof ImageDecoder!=="undefined"){
      decodeGifFrames(g);
    }else{
      // ImageDecoder 미지원: 숨김 DOM <img>를 만들어 브라우저 애니메이션을 그대로 drawImage
      let hold=document.getElementById("gifHold");
      if(hold&&!hold.querySelector('img[data-gif-src="'+CSS.escape(src)+'"]')){
        const clone=new Image();clone.dataset.gifSrc=src;clone.src=src;hold.appendChild(clone);
      }
    }
  }
  return g;
}
function gifCurrentIndex(g,now){
  if(!g||!g.durs||!g.durs.length)return 0;
  const t=(now==null?performance.now():now)%(g.total||1);
  let acc=0;for(let i=0;i<g.durs.length;i++){acc+=g.durs[i];if(t<acc)return i;}
  return g.durs.length-1;
}
/* 미리보기(PVW·제작)와 송출(PGM·DeckLink)이 같은 시각에는 같은 프레임을 쓰도록 시각을 하나로 맞춘다 */
function gifFrameIndexAt(src,now){
  const g=typeof src==="string"?GIF_STATES.get(src):src;
  if(!g||!g.ready||!g.durs||!g.durs.length)return -1;
  return gifCurrentIndex(g,now==null?performance.now():now);
}
function drawBitmapOrImage(ctx,src,x,y,w,h){
  if(!src)return false;
  const g=gifState(src);
  if(!g)return false;
  if(g.isGif&&g.ready&&g.bitmaps&&g.bitmaps.length){
    const now=performance.now();g.lastUsed=now;g.graceUntil=now+GIF_LIMITS.evictGraceMs;
    const idx=gifCurrentIndex(g,now);
    const bm=g.bitmaps[idx]||g.bitmaps.find(Boolean);
    if(bm){ctx.drawImage(bm,x,y,w,h);return true;}
  }
  if(g.img&&g.img.complete&&g.img.naturalWidth>0){ctx.drawImage(g.img,x,y,w,h);return true;}
  return false;
}
/* CSS background-image용으로 GIF(움짤)의 현재 프레임을 dataURL로 만들 수 있게 도우미 */
function gifDataUrlAt(src,now){
  const g=gifState(src);if(!g)return "";
  if(g.isGif&&g.ready&&g.bitmaps&&g.bitmaps.length){
    const bm=g.bitmaps[gifCurrentIndex(g,now)]||g.bitmaps.find(Boolean);
    if(bm){const c=mkCanvas(bm.width,bm.height);c.getContext("2d").drawImage(bm,0,0);return c.toDataURL("image/png");}
  }
  if(g.img&&g.img.complete&&g.img.naturalWidth>0)return g.src;
  return "";
}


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

/* ---------- 탭 ---------- */
function openPage(name){
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x.dataset.page===name));
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("on",p.id==="page-"+name));
  /* v1.6.4: 모든 탭에 방송송출과 같은 다크 방송 콘솔 테마를 유지 */
  document.body.classList.add("bcast-mode");
  drawAll();
  if(name==="broadcast"&&typeof drawCgPvw==="function"){renderScenes();drawCgPvw();refreshCgStatus();updateAttrPanel();}
  if((name==="news"||name==="fun"||name==="scroll")&&typeof renderProdLists==="function"){renderProdLists();}
  if(name==="scroll"&&typeof drawScrollPreview==="function"){drawScrollPreview();drawCgPvw(true);}
  if(name==="news"&&typeof updateNewsLogoPreview==="function"){updateNewsLogoPreview();}
  if(name==="news"||name==="fun"||name==="scroll"){if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();}
  if(name==="settings"&&typeof renderShortcutList==="function"){renderShortcutList();updateFontInfo();}
  if(name==="logo"&&typeof drawLogoStage==="function"){renderLogoList();loadLogoEditor();renderLogoPresets();drawLogoStage();if(typeof refreshLogoOutStatus==="function")refreshLogoOutStatus();if(typeof updateLogoRemoteUI==="function")updateLogoRemoteUI();setTimeout(()=>{try{fitCgMonitors($("logoCenter"));drawLogoStage();}catch(e){}},0);}
  setTimeout(()=>{if(typeof window.repositionSplitters==="function")window.repositionSplitters();
    if(typeof fitProdStageCanvases==="function")fitProdStageCanvases();},0);
}
$("tabs").addEventListener("click",e=>{
  const b=e.target.closest("button[data-page]");if(!b)return;
  openPage(b.dataset.page);
});
function showPage(name){openPage(name);}
$("btnGoPassport").addEventListener("click",()=>showPage("passport"));
$("btnBackCut").addEventListener("click",()=>showPage("cut"));

/* ---------- 모니터 크기 설정 (1920x1080 / QHD / 4K UHD) ---------- */
function monitorModeForWidth(w){
  return w>=3200?"uhd":w>=2300?"qhd":w<=1450?"small":"fhd";
}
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

/* v1.6.3 PVW/PGM 캔버스를 가운데 영역에 꼭 맞게 줄인다 — 어떤 해상도·DPI에서도 잘림 0,
   16:9 비율 유지. (CSS만으로는 매우 낮은 창에서 캔버스가 영역 밖으로 넘쳤다.) */
function fitCgMonitors(center){
  center=center||$("bcastCenter");if(!center||!center.offsetParent)return;
  const box=center.querySelector(".monitors"),pv=center.querySelector(".monitor.pvw canvas.view")||$("cvCgPvw"),pg=center.querySelector(".monitor.pgm canvas.view")||$("cvCgPgm"),strip=center.querySelector(".center-strip");
  if(!box||!pv||!pg)return;
  const cs=getComputedStyle(center);
  const padX=(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.paddingRight)||0);
  const padY=(parseFloat(cs.paddingTop)||0)+(parseFloat(cs.paddingBottom)||0);
  const br=center.getBoundingClientRect();
  if(br.width<4||br.height<4)return;
  const stripH=strip?strip.getBoundingClientRect().height:0;
  // v1.6.7: PGM 아래 큰 스크롤 버튼 줄 높이도 빼고 16:9 캔버스를 맞춘다
  const actRow=center.querySelector(".pgm-scroll-actions");
  let actH=0;
  if(actRow){
    const acs=getComputedStyle(actRow);
    if(acs.position!=="absolute")
      actH=actRow.getBoundingClientRect().height+(parseFloat(acs.marginTop)||0)+(parseFloat(acs.marginBottom)||0);
  }
  const W=Math.max(0,br.width-padX),H=Math.max(0,br.height-padY-stripH-actH);
  const bcs=getComputedStyle(box);
  const gap=parseFloat(bcs.columnGap)||8;
  const colW=Math.max(40,(W-gap)/2-2);
  const bars=[...center.querySelectorAll(".monitor .mbar")];
  const barH=bars.length?Math.max(...bars.map(b=>b.getBoundingClientRect().height||0)):20;
  const availH=Math.max(30,H-barH-3-4);
  let w=Math.min(colW,availH*16/9);
  let h=w*9/16;
  w=Math.max(60,Math.floor(w));h=Math.max(34,Math.floor(h));
  for(const cv of [pv,pg]){
    cv.style.width=w+"px";cv.style.height=h+"px";
  }
  box.style.gap="3px "+Math.round(gap)+"px";
}

/* v1.6.4: 뉴스·예능·스크롤 작업창 캔버스도 영역에 꼭 맞게 16:9 로 줄인다 */
function fitProdStageCanvases(){
  document.querySelectorAll(".layout.prod-detail3").forEach(layout=>{
    if(layout.offsetParent===null)return;
    const stage=layout.querySelector(".stage"),cv=stage&&stage.querySelector("canvas.view");
    if(!stage||!cv)return;
    const sr=stage.getBoundingClientRect();
    if(sr.width<10||sr.height<10)return;
    const cs=getComputedStyle(stage);
    const padX=(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.paddingRight)||0);
    const padY=(parseFloat(cs.paddingTop)||0)+(parseFloat(cs.paddingBottom)||0);
    const bar=stage.querySelector(".bar");
    const barH=bar?bar.getBoundingClientRect().height:0;
    const gap=parseFloat(cs.rowGap)||6;
    const availW=Math.max(60,sr.width-padX-4);
    const availH=Math.max(40,sr.height-padY-barH-gap-4);
    let w=Math.min(availW,availH*16/9);
    let h=w*9/16;
    w=Math.max(80,Math.floor(w));h=Math.max(45,Math.floor(h));
    cv.style.width=w+"px";cv.style.height=h+"px";
  });
}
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

/* ---------- 이미지 열기 ---------- */
async function fileToCanvas(file){
  if(/\.tga$/i.test(file.name)){
    const bytes=new Uint8Array(await file.arrayBuffer());
    const {data,width,height}=decodeTGA(bytes);
    const c=mkCanvas(width,height);
    c.getContext("2d").putImageData(new ImageData(data,width,height),0,0);
    return c;
  }
  const bmp=await createImageBitmap(file);
  const c=mkCanvas(bmp.width,bmp.height);
  c.getContext("2d").drawImage(bmp,0,0);
  return c;
}
async function loadImage(file){
  try{
    const c=await fileToCanvas(file);
    state.img=c;state.work=cloneCanvas(c);state.name=baseName(file.name);state.undo=[];
    state.pass.x=0;state.pass.y=0;state.thumb.x=0;state.thumb.y=0;
    $("cutInfo").textContent=`${file.name} · ${c.width}×${c.height} — 지울 배경을 클릭하세요`;
    $("sizeInfo").textContent=`원본 ${c.width}×${c.height}`;
    drawAll();toast("사진을 열었습니다");
  }catch(err){toast("사진을 열지 못했습니다: "+err.message);}
}
function bindDrop(dropId,inputId,multi){
  const d=$(dropId),inp=$(inputId);
  d.addEventListener("click",()=>inp.click());
  inp.addEventListener("change",()=>{
    const files=[...inp.files];inp.value="";
    if(!files.length)return;
    if(multi&&files.length>1)processCutFiles(files);
    else loadImage(files[0]);
  });
  ["dragover","dragenter"].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.add("over");}));
  ["dragleave","drop"].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.remove("over");}));
  d.addEventListener("drop",e=>{
    const files=[...e.dataTransfer.files];if(!files.length)return;
    if(multi&&files.length>1)processCutFiles(files);else loadImage(files[0]);
  });
}
bindDrop("dropCut","fileCut",true);bindDrop("dropPass","filePass");bindDrop("dropThumb","fileThumb");
document.addEventListener("dragover",e=>e.preventDefault());
document.addEventListener("drop",e=>e.preventDefault());

/* ---------- 저장 공통 ---------- */
function canvasBlob(canvas,fmt){
  return new Promise(res=>{
    if(fmt==="tga"){
      const ctx=canvas.getContext("2d");
      const d=ctx.getImageData(0,0,canvas.width,canvas.height);
      res(new Blob([encodeTGA(d.data,canvas.width,canvas.height)],{type:"image/x-tga"}));
    }else{
      canvas.toBlob(b=>res(b),"image/"+fmt,0.92);
    }
  });
}
async function saveCanvas(canvas,fmt,name){
  const ext=fmt==="jpeg"?"jpg":fmt;
  await download(await canvasBlob(canvas,fmt),name+"."+ext);
}
function composite(src,bg){
  if(bg==="transparent")return cloneCanvas(src);
  const c=mkCanvas(src.width,src.height),x=c.getContext("2d");
  x.fillStyle=bg;x.fillRect(0,0,c.width,c.height);x.drawImage(src,0,0);return c;
}

/* ---------- 누끼 ---------- */
function drawCut(){
  const cv=$("cvCut"),ctx=cv.getContext("2d");
  if(!state.work){
    cv.width=960;cv.height=540;ctx.clearRect(0,0,960,540);
    ctx.fillStyle="#000";ctx.fillRect(0,0,960,540);
    ctx.fillStyle="#8aa0bd";ctx.font="700 30px "+FONT;ctx.textAlign="center";
    ctx.fillText("사진을 열어 주세요",480,275);return;
  }
  const shown=composite(state.work,state.bg);
  cv.width=shown.width;cv.height=shown.height;
  ctx.clearRect(0,0,cv.width,cv.height);ctx.fillStyle="#000";ctx.fillRect(0,0,cv.width,cv.height);
  ctx.drawImage(shown,0,0);
}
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

/* ---------- 여권사진 ---------- */
function drawPass(target){
  const cv=target||$("cvPass"),ctx=cv.getContext("2d");
  const W=413,H=531;cv.width=W;cv.height=H;
  ctx.fillStyle=state.pass.bg;ctx.fillRect(0,0,W,H);
  const src=state.work||state.img;
  if(src){
    const zoom=+$("zoom").value/100,rot=+$("rot").value*Math.PI/180;
    const scale=Math.max(W/src.width,H/src.height)*zoom;
    ctx.save();ctx.translate(W/2+state.pass.x,H/2+state.pass.y);ctx.rotate(rot);
    ctx.drawImage(src,-src.width*scale/2,-src.height*scale/2,src.width*scale,src.height*scale);
    ctx.restore();
  }else{
    ctx.fillStyle="#8aa0bd";ctx.font="700 24px "+FONT;ctx.textAlign="center";
    ctx.fillText("사진을 열어 주세요",W/2,H/2);
  }
  if(!target){ // 안내선은 미리보기에만
    ctx.strokeStyle="rgba(23,105,214,.75)";ctx.lineWidth=2;ctx.setLineDash([8,6]);
    ctx.beginPath();ctx.ellipse(W/2,215,105,140,0,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.moveTo(30,75);ctx.lineTo(W-30,75);ctx.moveTo(30,355);ctx.lineTo(W-30,355);ctx.stroke();
    ctx.setLineDash([]);
  }
}
function dragMove(cv,getPos,setPos,redraw){
  let drag=null;
  cv.addEventListener("pointerdown",e=>{drag={x:e.clientX,y:e.clientY,...getPos()};cv.setPointerCapture(e.pointerId);});
  cv.addEventListener("pointermove",e=>{
    if(!drag)return;
    const r=cv.getBoundingClientRect(),sx=cv.width/r.width,sy=cv.height/r.height;
    setPos(drag.x0+(e.clientX-drag.x)*sx,drag.y0+(e.clientY-drag.y)*sy);redraw();
  });
  cv.addEventListener("pointerup",()=>drag=null);
}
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

/* =====================================================================
   v1.6.4: 자막 디자인 요소(텍스트·사각형/바·이미지) · 세이프가드 · 좌표 매핑
   ===================================================================== */
function hexToRgba(hex,a){
  let h=String(hex||"").replace("#","").trim();
  if(h.length===3)h=h.split("").map(c=>c+c).join("");
  if(!/^[0-9a-fA-F]{6}$/.test(h))h="000000";
  const r=parseInt(h.slice(0,2),16),g=parseInt(h.slice(2,4),16),b=parseInt(h.slice(4,6),16);
  const al=Math.max(0,Math.min(1,a==null?1:+a));
  return `rgba(${r},${g},${b},${al})`;
}
let elIdSeq=0;
function newElementId(){elIdSeq++;return "e"+Date.now().toString(36)+"-"+elIdSeq.toString(36)+"-"+Math.random().toString(36).slice(2,5);}
function sceneEls(scene){
  if(!scene)return [];
  if(!Array.isArray(scene.elements))scene.elements=[];
  return scene.elements;
}
/* 지금 편집 중인 장면(제작 탭 목록에서 불러온 장면 → 없으면 방송송출 선택 장면) */
function designScene(type){
  const pe=state.prodEditing;
  if(pe&&state.scenes[pe.index]&&state.scenes[pe.index].type===type)return state.scenes[pe.index];
  const ei=state.editingScene;
  if(ei>=0&&state.scenes[ei]&&state.scenes[ei].type===type)return state.scenes[ei];
  return null;
}
/* 그리기 함수가 쓰는 요소 배열: 렌더링 임시 지정 → 편집 장면 → 새 템플릿 초안 */
function currentElements(type){
  if(Array.isArray(state._renderElsOverride))return state._renderElsOverride;
  const sc=designScene(type);
  if(sc)return sceneEls(sc);
  if(!Array.isArray(state.draftEls[type]))state.draftEls[type]=[];
  return state.draftEls[type];
}
function defaultElement(kind){
  const e={id:newElementId(),kind:kind||"text",x:560,y:620,w:800,h:110,
    text:"새 자막 텍스트",font:"Pretendard",size:72,bold:true,italic:false,
    color:"#ffffff",bg:"#0d2658",bgAlpha:kind==="text"?0.9:0.95,radius:16,
    borderColor:"#ffffff",borderW:0,shadow:kind==="text",align:"left",opacity:1,
    spacing:0,imgSrc:""};
  if(kind==="rect"){e.x=360;e.y=760;e.w=1200;e.h=150;e.bg="#0d2658";e.bgAlpha=0.95;e.radius=18;e.text="";}
  if(kind==="image"){e.x=660;e.y=560;e.w=600;e.h=340;e.bgAlpha=0;e.radius=0;e.text="";}
  return e;
}
/* 장면 좌표(1920×1080) → 캔버스 좌표 (장면 layout 변환 포함) */
function sceneToCanvasXY(px,py,lay,W,H){
  W=W||1920;H=H||1080;
  const sx=W/1920,sy=H/1080;
  if(!lay)return {x:px*sx,y:py*sy};
  const k=+lay.scale||1,dx=+lay.dx||0,dy=+lay.dy||0;
  return {x:((px-960)*k+960+dx)*sx,y:((py-540)*k+540+dy)*sy};
}
/* 캔버스 좌표 → 장면 좌표 */
function canvasToSceneXY(px,py,lay,W,H){
  W=W||1920;H=H||1080;
  px=px*1920/W;py=py*1080/H;
  if(!lay)return {x:px,y:py};
  const k=+lay.scale||1,dx=+lay.dx||0,dy=+lay.dy||0;
  return {x:(px-960-dx)/k+960,y:(py-540-dy)/k+540};
}
function elementAt(els,qx,qy){
  for(let i=els.length-1;i>=0;i--){
    const e=els[i];if(!e)continue;
    if(qx>=e.x&&qx<=e.x+e.w&&qy>=e.y&&qy<=e.y+e.h)return e;
  }
  return null;
}
function drawDesignElement(x,el){
  if(!el)return;
  x.save();
  x.globalAlpha=Math.max(0,Math.min(1,el.opacity==null?1:+el.opacity));
  const bx=+el.x||0,by=+el.y||0,bw=Math.max(4,+el.w||4),bh=Math.max(4,+el.h||4);
  const rad=Math.max(0,Math.min(+el.radius||0,Math.min(bw,bh)/2));
  const bAlpha=el.bgAlpha==null?1:+el.bgAlpha;
  const hasBox=(el.kind==="rect")||(el.kind==="text");
  if(hasBox&&el.bg&&bAlpha>0){
    x.save();
    if(el.shadow){x.shadowColor="rgba(0,0,0,.55)";x.shadowBlur=Math.max(4,Math.min(bw,bh)*0.10);x.shadowOffsetY=Math.max(3,bh*0.04);}
    x.fillStyle=hexToRgba(el.bg,bAlpha);
    rr(x,bx,by,bw,bh,rad);x.fill();
    x.restore();
  }
  if(el.kind==="image"){
    if(el.shadow){x.save();x.shadowColor="rgba(0,0,0,.55)";x.shadowBlur=24;x.shadowOffsetY=8;
      x.fillStyle="rgba(0,0,0,.01)";rr(x,bx,by,bw,bh,rad);x.fill();x.restore();}
    if(el.imgSrc){
      if(rad>0){x.save();rr(x,bx,by,bw,bh,rad);x.clip();drawBitmapOrImage(x,el.imgSrc,bx,by,bw,bh);x.restore();}
      else drawBitmapOrImage(x,el.imgSrc,bx,by,bw,bh);
    }
  }else if(el.kind==="text"){
    const text=String(el.text==null?"":el.text);
    const lines=text.split("\n");
    const fam=el.font||"Pretendard";
    const single=!MULTIWEIGHT_FONTS.has(fam);
    let size=Math.max(8,+el.size||72);
    const padX=Math.min(bw*0.08,40);
    // v1.6.4: 요소 박스(글상자) 폭·높이를 넘으면 글자를 자동으로 줄여 박스 안에 꼭 맞춘다
    x.font=`${el.italic?"italic ":""}${el.bold?900:800} ${size}px ${fontFamily(fam)}`;
    try{x.letterSpacing=Math.max(-4,Math.min(24,+el.spacing||0))+"px";}catch(e){}
    let widest=0;
    for(const ln of lines)widest=Math.max(widest,x.measureText(ln).width);
    const maxW=Math.max(10,bw-padX*2);
    let fitScale=1;
    if(widest>maxW)fitScale=Math.max(0.22,maxW/widest);
    const maxH=Math.max(10,bh-6);
    if(size*1.18*lines.length*fitScale>maxH)fitScale=Math.min(fitScale,Math.max(0.22,maxH/(size*1.18*lines.length)));
    if(fitScale<1)size=Math.max(6,Math.floor(size*fitScale));
    x.font=`${el.italic?"italic ":""}${el.bold?900:800} ${size}px ${fontFamily(fam)}`;
    x.textBaseline="middle";
    const lh=size*1.18,totalH=lh*lines.length;
    const align=el.align||"left";
    x.textAlign=align==="center"?"center":align==="right"?"right":"left";
    const tx=align==="center"?bx+bw/2:align==="right"?bx+bw-padX:bx+padX;
    const st={bold:!!el.bold,italic:!!el.italic,shadow:!!el.shadow,line:el.borderColor||"#101820",
      stroke:+el.borderW||0,spacing:+el.spacing||0,align};
    lines.forEach((ln,i)=>{
      const py=by+bh/2-totalH/2+lh*(i+0.5);
      paintStyledText(x,ln,tx,py,st,{size,fill:el.color||"#ffffff",single});
    });
    try{x.letterSpacing="0px";}catch(e){}
  }
  if((+el.borderW||0)>0&&el.kind!=="text"){
    x.save();x.strokeStyle=el.borderColor||"#ffffff";x.lineWidth=+el.borderW||0;
    const lw=x.lineWidth/2;rr(x,bx+lw,by+lw,Math.max(1,bw-lw*2),Math.max(1,bh-lw*2),Math.max(0,rad-lw));x.stroke();x.restore();
  }
  x.restore();
}
function drawDesignElements(x,els){
  if(!Array.isArray(els)||!els.length)return;
  for(const el of els)drawDesignElement(x,el);
}
/* 선택한 요소 표시 상자 (미리보기·PVW·PGM 에만, 송출/내보내기에는 안 찍힘) */
function drawElementSelection(x,els,lay,W,H){
  if(!state.selEl||!Array.isArray(els))return;
  const el=els.find(e=>e&&e.id===state.selEl);if(!el)return;
  const a=sceneToCanvasXY(el.x,el.y,lay,W,H),b=sceneToCanvasXY(el.x+el.w,el.y+el.h,lay,W,H);
  const rx=a.x,ry=a.y,rw=Math.max(2,b.x-a.x),rh=Math.max(2,b.y-a.y);
  const k=Math.max(1,W/1920);
  x.save();
  x.setLineDash([]);x.strokeStyle="rgba(0,0,0,.6)";x.lineWidth=8*k;x.strokeRect(rx,ry,rw,rh);
  x.strokeStyle="#39d5ff";x.lineWidth=4*k;x.setLineDash([16*k,9*k]);x.strokeRect(rx,ry,rw,rh);
  x.setLineDash([]);
  const hs=30*k,hx=rx+rw-hs/2,hy=ry+rh-hs/2;
  x.fillStyle="#39d5ff";x.fillRect(hx,hy,hs,hs);
  x.strokeStyle="#06121f";x.lineWidth=3*k;x.strokeRect(hx,hy,hs,hs);
  const label=(el.kind==="text"?"텍스트":el.kind==="rect"?"도형":"이미지")+" 요소 · 끌어 이동 / 모서리 크기";
  x.font=`900 ${Math.round(22*k)}px ${fontFamily("Pretendard")}`;
  const tw=x.measureText(label).width+24*k;
  const lx=Math.max(4*k,Math.min(W-tw-4*k,rx)),ly=Math.max(4*k,ry-36*k);
  x.fillStyle="rgba(7,16,28,.88)";rr(x,lx,ly,tw,30*k,7*k);x.fill();
  x.fillStyle="#7fd0ff";x.textAlign="left";x.textBaseline="middle";x.fillText(label,lx+12*k,ly+16*k);
  x.restore();
}
/* ---------- v1.6.4: 방송 세이프가드 (Action 90% · Title 80% · 중앙 십자 · 코너 마크) ---------- */
function safeGuideEnabled(){return state.safeGuide!==false;}
function setSafeGuide(on,announce){
  state.safeGuide=!!on;
  try{localStorage.setItem("photoshop-safe-guide",on?"1":"0");}catch(e){}
  const b=$("btnSafeGuide"),c=$("safeGuideChk"),st=$("safeGuideState");
  if(b){b.classList.toggle("on",!!on);b.setAttribute("aria-pressed",on?"true":"false");}
  if(st)st.textContent=on?"ON":"OFF";
  if(c)c.checked=!!on;
  if(announce)toast(on?"방송 세이프가드 표시 ON — 송출 화면·내보내기에는 찍히지 않습니다":"방송 세이프가드 표시 OFF");
  if(typeof drawAll==="function")drawAll();
  if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
}
function drawSafeAreaGuide(x,W,H){
  if(!safeGuideEnabled())return;
  W=W||1920;H=H||1080;
  const k=W/1920;
  x.save();
  // Action Safe 90% (상하좌우 5%)
  x.lineWidth=Math.max(1.5,2.5*k);
  x.setLineDash([14*k,10*k]);
  x.strokeStyle="rgba(110,205,255,.55)";
  x.strokeRect(W*.05,H*.05,W*.9,H*.9);
  // Title Safe 80% (상하좌우 10%)
  x.setLineDash([9*k,8*k]);
  x.strokeStyle="rgba(255,214,90,.62)";
  x.strokeRect(W*.10,H*.10,W*.8,H*.8);
  x.setLineDash([]);
  // 중앙 십자선
  x.strokeStyle="rgba(255,255,255,.38)";x.lineWidth=Math.max(1,1.6*k);
  x.beginPath();
  x.moveTo(W*.5-W*.022,H*.5);x.lineTo(W*.5+W*.022,H*.5);
  x.moveTo(W*.5,H*.5-H*.022);x.lineTo(W*.5,H*.5+H*.022);
  x.stroke();
  // 코너 마크 (Title Safe 꼭짓점)
  x.strokeStyle="rgba(255,214,90,.85)";x.lineWidth=Math.max(1.5,2.4*k);
  const cl=W*.018;
  for(const [cx,cy,dx,dy] of [[W*.1,H*.1,1,1],[W*.9,H*.1,-1,1],[W*.1,H*.9,1,-1],[W*.9,H*.9,-1,-1]]){
    x.beginPath();x.moveTo(cx+dx*cl,cy);x.lineTo(cx,cy);x.lineTo(cx,cy+dy*cl);x.stroke();
  }
  // 라벨
  const fs=Math.round(20*k);
  x.font=`800 ${fs}px ${fontFamily("Pretendard")}`;
  x.textBaseline="top";x.textAlign="left";
  x.fillStyle="rgba(110,205,255,.85)";x.fillText("ACTION SAFE 90%",W*.05+10*k,H*.05+8*k);
  x.fillStyle="rgba(255,214,90,.9)";x.fillText("TITLE SAFE 80%",W*.10+10*k,H*.10+8*k);
  x.restore();
}

/* ---------- 자막 공통 ---------- */
function rr(x,a,b,w,h,r){x.beginPath();x.moveTo(a+r,b);x.arcTo(a+w,b,a+w,b+h,r);x.arcTo(a+w,b+h,a,b+h,r);x.arcTo(a,b+h,a,b,r);x.arcTo(a,b,a+w,b,r);x.closePath();}
function fitText(x,text,maxW,size,weight){
  let s=size;
  x.font=`${weight||800} ${s}px ${FONT}`;
  while(x.measureText(text).width>maxW&&s>20){s-=4;x.font=`${weight||800} ${s}px ${FONT}`;}
  return s;
}
function coverDraw(x,src,W,H,ox,oy,zoom){
  const scale=Math.max(W/src.width,H/src.height)*(zoom||1);
  x.drawImage(src,(W-src.width*scale)/2+(ox||0),(H-src.height*scale)/2+(oy||0),src.width*scale,src.height*scale);
}
/* 변환 템플릿·배경틀 이미지 (templates/ 배경 PNG·JPG·썸네일 등) */
const bgImgCache=new Map();
function drawBgImage(x,src,W,H){
  if(!src)return;
  let img=bgImgCache.get(src);
  if(!img){
    img=new Image();
    img.onload=()=>{if(typeof drawAll==="function")drawAll();
      if(typeof sceneThumbCache!=="undefined")sceneThumbCache.clear();
      if(typeof renderScenes==="function"&&$("page-broadcast").classList.contains("on"))renderScenes();
      if(typeof drawCgPvw==="function"&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);};
    img.onerror=()=>{};
    img.src=src;bgImgCache.set(src,img);
  }
  if(img.complete&&img.naturalWidth>0)x.drawImage(img,0,0,W,H);
}
function loadBgImage(url){
  if(!url)return Promise.resolve(null);
  return new Promise(res=>{
    let img=bgImgCache.get(url);
    if(img&&img.complete&&img.naturalWidth>0)return res(img);
    img=new Image();
    img.onload=()=>{bgImgCache.set(url,img);if(typeof sceneThumbCache!=="undefined")sceneThumbCache.clear();res(img);};
    img.onerror=()=>res(null);
    img.src=url;bgImgCache.set(url,img);
  });
}

/* ---------- 뉴스자막 (v1.6.2: 하단 제목바 · 싱크자막 · 로고/움짤 · 글자 스타일) ---------- */
const MULTIWEIGHT_FONTS=new Set(["Pretendard","Noto Sans KR","Nanum Gothic","SUIT","Spoqa Han Sans Neo","LINE Seed KR","Nanum Square Neo"]);
function textStyleFromIds(k){
  const g=id=>$(id);
  const val=id=>{const e=g(id);return e?e.value:"";};
  const chk=id=>{const e=g(id);return !!(e&&e.checked);};
  return {
    bold:chk(k+"Bold"),italic:chk(k+"Italic"),shadow:chk(k+"Shadow"),
    line:val(k+"Line")||"#101c30",stroke:+val(k+"Stroke")||0,
    spacing:+val(k+"Spacing")||0,align:val(k+"Align")||"left",
  };
}
/* 글자 스타일을 캔버스에 적용해 그린다: 굵게(굵기 900 + 단일 굵기 폰트는 미세 외곽선), 기울임, 테두리, 그림자, 자간 */
function paintStyledText(x,text,px,py,st,opts){
  const size=opts.size||32,fill=opts.fill||"#fff",single=!!opts.single;
  x.lineJoin="round";
  if(st.shadow){x.shadowColor="rgba(0,0,0,.55)";x.shadowBlur=Math.max(3,size*0.12);x.shadowOffsetX=0;x.shadowOffsetY=Math.max(3,size*0.06);}
  else{x.shadowColor="transparent";x.shadowBlur=0;x.shadowOffsetX=0;x.shadowOffsetY=0;}
  if(st.bold&&single){x.strokeStyle=fill;x.lineWidth=Math.max(1.2,size*0.034);x.strokeText(text,px,py);}
  if(st.stroke>0){x.strokeStyle=st.line||"#101c30";x.lineWidth=st.stroke*2;x.strokeText(text,px,py);}
  x.shadowColor="transparent";x.shadowBlur=0;x.shadowOffsetX=0;x.shadowOffsetY=0;
  x.fillStyle=fill;x.fillText(text,px,py);
}
function splitTwoLines(x,text,maxW,maxLines){
  const paras=String(text||"").split("\n").map(s=>s.trim()).filter(Boolean);
  const out=[];
  for(const p of paras){
    if(out.length>=maxLines)break;
    if(x.measureText(p).width<=maxW||out.length>=maxLines-1){out.push(p);continue;}
    const words=p.split(/\s+/);
    let l1="",l2="";
    if(words.length>1){
      for(const w of words){const trial=l1?l1+" "+w:w;if(!l1||x.measureText(trial).width<=maxW)l1=trial;else break;}
      if(l1&&l1.length<p.length)l2=p.slice(l1.length).trim();
      else l1="";
    }
    if(!l1){const i=Math.max(1,Math.ceil(p.length/2));l1=p.slice(0,i);l2=p.slice(i).trim();}
    out.push(l1);if(l2&&out.length<maxLines)out.push(l2);
  }
  return out.length?out:[""];
}
function previewLayoutFor(type){
  const pe=state.prodEditing;
  if(pe&&pe.type===type&&state.scenes[pe.index])return sceneLayout(state.scenes[pe.index]);
  return null;
}
function previewTransform(x,lay){
  if(!lay)return;
  x.save();x.translate(960+lay.dx,540+lay.dy);x.scale(lay.scale,lay.scale);x.translate(-960,-540);
}
function previewTransformEnd(x,lay){if(lay)x.restore();}
/* v1.6.6: 템플릿·프리셋 이미지(요소 imgSrc·로고)가 늦게 로드되면 현재 화면을 한 번 다시 그린다 */
let _designImgRedrawTimer=null;
function scheduleImageRedraw(){
  if(_designImgRedrawTimer)return;
  _designImgRedrawTimer=setTimeout(()=>{
    _designImgRedrawTimer=null;
    try{
      if($("page-news")&&$("page-news").classList.contains("on"))drawNews();
      if($("page-fun")&&$("page-fun").classList.contains("on"))drawFun();
      if($("page-logo")&&$("page-logo").classList.contains("on"))drawLogoStage();
      if($("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
      if($("page-thumb")&&$("page-thumb").classList.contains("on"))drawThumb();
    }catch(e){}
  },50);
}
/* v1.6.6: 싱크자막 발언자 이름·직함 박스 계산(그리기·인라인 편집·드래그 히트 공용).
   nName/nRole이 있으면 발언 바 바로 위 왼쪽에 흰 박스로 표시하고, nNameDx/nNameDy로 자유롭게 옮긴다. */
function syncNameMetrics(x,f,fam,pre){
  f=f||{};
  fam=fam||fontFamily(f.nFont||"Pretendard");
  const W=1920,H=1080,rightMargin=125;
  const barX=238,barW=W-rightMargin-barX,padL=56,maxW=barW-padL-44;
  const size=+f.nSize||64;
  let fs=(pre&&pre.fs!=null)?pre.fs:Math.max(26,size-2);
  let lineCount=(pre&&pre.lineCount!=null)?pre.lineCount:0;
  if(!lineCount){
    const title=String(f.nTitle||"");
    x.save();
    const setF=s=>{x.font=`800 ${s}px ${fam}`;};
    setF(fs);
    let lines=(typeof splitTwoLinesOff==="function")?splitTwoLinesOff(x,title,maxW,2):[{text:title}];
    let guard=0;
    while(fs>26&&Math.max(0,...lines.map(l=>x.measureText(l.text).width))>maxW&&guard++<60){fs-=2;setF(fs);lines=splitTwoLinesOff(x,title,maxW,2);}
    x.restore();
    lineCount=Math.max(1,lines.length);
  }
  const lh=Math.round(fs*1.22);
  const barH=(pre&&pre.barH!=null)?pre.barH:Math.max(170,lh*lineCount+64);
  const barY=H-60-barH,nameH=64,nameY=barY-nameH;
  const name=String(f.nName||"").trim(),role=String(f.nRole||"").trim();
  const who=[name,role].filter(Boolean).join(" | ");
  const dx=+f.nNameDx||0,dy=+f.nNameDy||0;
  const boxX=barX+dx,boxY=nameY+dy;
  let textW=0,boxW=200,nameW=0,sepW=0,roleW=0;
  if(who){
    x.save();x.font=`800 36px ${fam}`;
    textW=x.measureText(who).width;boxW=Math.min(barW-40,Math.max(200,textW+56));
    nameW=x.measureText(name).width;sepW=x.measureText(" | ").width;roleW=x.measureText(role).width;
    x.restore();
  }
  return {barX,barW,barH,barY,padL,maxW,fs,lineCount,lh,who,name,role,boxX,boxY,boxW,nameH,nameY,nameW,sepW,roleW,textW,dx,dy};
}
function syncNameHit(f,q){
  if(!f||f.nShape!=="sync")return false;
  const nm=syncNameMetrics(mkCanvas(4,4).getContext("2d"),f,fontFamily(f.nFont||"Pretendard"));
  if(!nm.who)return false;
  return q.x>=nm.boxX-8&&q.x<=nm.boxX+nm.boxW+8&&q.y>=nm.boxY-8&&q.y<=nm.boxY+nm.nameH+8;
}
function syncNameRectInScene(f){
  if(!f||f.nShape!=="sync")return null;
  const nm=syncNameMetrics(mkCanvas(4,4).getContext("2d"),f,fontFamily(f.nFont||"Pretendard"));
  return nm.who?{x:nm.boxX,y:nm.boxY,w:nm.boxW,h:nm.nameH}:null;
}
function drawNews(target,forSave){
  const cv=target||$("cvNews"),x=cv.getContext("2d"),W=1920,H=1080;
  if(cv.width!==W)cv.width=W;if(cv.height!==H)cv.height=H;
  x.clearRect(0,0,W,H);
  const famName=$("nFont").value||"Pretendard";
  FONT=fontFamily(famName);
  const st=textStyleFromIds("n");
  const single=!MULTIWEIGHT_FONTS.has(famName);
  const tpl=$("nShape").value,accent=$("nAccent").value||"#0d2658";
  const fill=($("nFill")&&$("nFill").value)||"#0d2658";
  const label=$("nLabel").value.trim(),title=$("nTitle").value.trim();
  const sub=$("nSub").value.trim(),name=$("nName").value.trim(),role=$("nRole").value.trim();
  const size=+$("nSize").value||64;
  const transparent=$("nTrans").checked;
  const lay=(!target&&!forSave)?previewLayoutFor("news"):null;
  previewTransform(x,lay);
  if(!forSave){x.fillStyle="#000";x.fillRect(0,0,W,H);}   // v1.6.4: 작업창 배경은 송출화면처럼 검정
  if($("nPhoto").checked&&state.img)coverDraw(x,state.img,W,H,0,0,1);
  const nBgSrc=$("nBg")?$("nBg").value.trim():"";
  if(nBgSrc)drawBgImage(x,nBgSrc,W,H);
  const logoImgSrc=$("nLogoImg")?$("nLogoImg").value.trim():"";
  const logoPos=($("nLogoPos")&&$("nLogoPos").value)||"leftblock";
  /* v1.6.5: 제목(nTitle) 부분 서식(spans) 렌더링 도우미 */
  const titleSpans=(typeof getFieldSpans==="function")?getFieldSpans("news","nTitle"):[];
  const richLines=(t,mw,ml)=>splitTwoLinesOff(x,t,mw,ml);
  const lineW=l=>x.measureText(l.text).width;
  const richPaint=(ln,tx,py,fs,color)=>paintRichLine(x,ln.text,ln.offset||0,tx,py,x.textAlign,st,{size:fs,fill:color,single,family:FONT},titleSpans);
  const richPaintOne=(txt,tx,py,fs,color,align)=>paintRichLine(x,txt,0,tx,py,align||x.textAlign,st,{size:fs,fill:color,single,family:FONT},titleSpans);
  x.textBaseline="middle";x.textAlign="left";
  try{x.letterSpacing=Math.max(-4,Math.min(20,st.spacing||0))+"px";}catch(e){}
  const setFont=(s,weight)=>{x.font=`${st.italic?"italic ":""}${st.bold?Math.max(weight,900):Math.min(weight,800)} ${Math.max(10,Math.round(s))}px ${FONT}`;};
  const fitTo=(text,maxW,s,weight)=>{setFont(s,weight);while(x.measureText(text).width>maxW&&s>18){s-=2;setFont(s,weight);}return s;};
  const paint=(text,px,py,s,color)=>{paintStyledText(x,text,px,py,st,{size:s,fill:color,single});};
  const drawLogoIn=(bx,by,bw,bh,pad)=>{
    if(!logoImgSrc)return false;
    const g=gifState(logoImgSrc);if(!g)return false;
    const aw=Math.max(1,bw-pad*2),ah=Math.max(1,bh-pad*2);
    let dw=aw,dh=ah;
    if(g.w&&g.h){const sc=Math.min(aw/g.w,ah/g.h);dw=Math.round(g.w*sc);dh=Math.round(g.h*sc);}
    return drawBitmapOrImage(x,logoImgSrc,bx+(bw-dw)/2,by+(bh-dh)/2,dw,dh);
  };
  const drawLogoPreset=()=>{
    if(!logoImgSrc||logoPos==="leftblock")return;
    const g=gifState(logoImgSrc);const asp=(g&&g.w&&g.h)?g.h/g.w:0.5;
    const w=Math.max(20,+($("nLogoW")||{}).value||200),h=Math.round(w*asp);
    if(logoPos==="custom"){const px=+($("nLogoX")||{}).value||0,py=+($("nLogoY")||{}).value||0;drawBitmapOrImage(x,logoImgSrc,px,py,w,h);return;}
    let px=64,py=48;
    if(logoPos==="tr"){px=W-64-w;py=48;}
    else if(logoPos==="bl"){px=64;py=H-64-h;}
    else if(logoPos==="br"){px=W-64-w;py=H-64-h;}
    drawBitmapOrImage(x,logoImgSrc,px,py,w,h);
  };
  const drawBlockLabel=(bx,by,bw,bh,color)=>{
    const raw=(label||"뉴스").replace(/\n+/g,"\n");
    let lines=raw.split("\n").map(s=>s.trim()).filter(Boolean);
    if(lines.length===1&&lines[0].length>4&&!lines[0].includes(" ")){
      const t=lines[0],mid=Math.ceil(t.length/2);lines=[t.slice(0,mid),t.slice(mid)];
    }
    lines=lines.slice(0,3);
    const maxW=Math.max(40,bw-8);
    let fs=Math.min(46,Math.max(20,Math.floor(bh/(lines.length*1.22)-4)));
    setFont(fs,900);
    while(fs>14&&Math.max(...lines.map(l=>x.measureText(l).width))>maxW){fs-=2;setFont(fs,900);}
    x.textAlign="center";
    const lh=fs*1.22,total=lh*lines.length;
    lines.forEach((ln,i)=>{const py=by+bh/2-total/2+lh*(i+0.5);paint(ln,bx+bw/2,py,fs,color||"#fff");});
    x.textAlign="left";
  };
  if(tpl==="blank"){
    // 빈 페이지: 기본 템플릿 없이 디자인 도구로 올린 요소만 그린다
  }else if(tpl==="lower"){
    // 하단 제목바 (UBC 프라임뉴스 스타일): 왼쪽 짙은 남색 사선 블록 + 넓은 흰색 가로 바 + 굵은 남색 제목 1~2줄
    const rightMargin=125;                         // 우하단 수어 통역사 자리
    const barX=238,barW=W-rightMargin-barX,barH=178,barY=H-64-barH;
    const blkX=40,blkTop=barY-10,blkBot=barY+barH+10,blkW=212;
    x.save();
    x.beginPath();x.moveTo(blkX,blkTop);x.lineTo(blkX+blkW+10,blkTop);x.lineTo(blkX+blkW-12,blkBot);x.lineTo(blkX,blkBot);x.closePath();
    const grd=x.createLinearGradient(blkX,blkTop,blkX+blkW,blkBot);
    grd.addColorStop(0,accent);grd.addColorStop(1,"#071735");
    x.fillStyle=grd;x.fill();
    x.restore();
    x.fillStyle="rgba(255,255,255,.97)";x.fillRect(barX,barY,barW,barH);
    const padL=70,maxW=barW-padL-56;
    let fs=size+6;setFont(fs,800);
    const lines=richLines(title,maxW,2);
    while(fs>26&&Math.max(0,...lines.map(lineW))>maxW){fs-=2;setFont(fs,800);}
    const lh=Math.round(fs*1.16),total=lh*lines.length;
    x.textAlign=st.align==="center"?"center":st.align==="right"?"right":"left";
    const tx=st.align==="center"?barX+barW/2:st.align==="right"?barX+barW-56:barX+padL;
    lines.forEach((ln,i)=>{const py=barY+barH/2-total/2+lh*(i+0.5);richPaint(ln,tx,py,fs,fill);});
    if(logoPos==="leftblock"){
      const bx=blkX+18,by=blkTop+14,bw=blkW-48,bh=blkBot-blkTop-28;
      if(!drawLogoIn(bx,by,bw,bh,0))drawBlockLabel(bx,by,bw,bh,"#ffffff");
    }
  }else if(tpl==="sync"){
    // 싱크자막: 왼쪽 파란/남색 사선 프레임 블록 + "{이름} | {직함}" 작은 흰 박스 + 아래 2줄 흰 바 발언 자막
    const rightMargin=125;
    const barX=238,barW=W-rightMargin-barX,padL=56,maxW=barW-padL-44;
    let fs=size-2;setFont(fs,800);
    const lines=richLines(title,maxW,2);
    while(fs>26&&Math.max(0,...lines.map(lineW))>maxW){fs-=2;setFont(fs,800);}
    const lh=Math.round(fs*1.22),total=lh*lines.length;
    const nm=syncNameMetrics(x,{nTitle:title,nSize:size,nName:name,nRole:role,
      nNameDx:($("nNameDx")||{}).value,nNameDy:($("nNameDy")||{}).value,nFont:famName},FONT,
      {fs,lineCount:lines.length,barH:Math.max(170,total+64)});
    const barH=nm.barH,barY=nm.barY,nameH=nm.nameH,nameY=nm.nameY;
    const blkX=40,blkTop=nameY-8,blkBot=barY+barH+8,blkW=212;
    x.save();
    x.beginPath();x.moveTo(blkX+16,blkTop);x.lineTo(blkX+blkW+4,blkTop);x.lineTo(blkX+blkW-14,blkBot);x.lineTo(blkX,blkBot);x.lineTo(blkX,blkTop+16);x.closePath();
    const grd=x.createLinearGradient(blkX,blkTop,blkX+blkW,blkBot);
    grd.addColorStop(0,"#1d55b8");grd.addColorStop(.55,accent);grd.addColorStop(1,"#071735");
    x.fillStyle=grd;x.fill();
    x.lineWidth=5;x.strokeStyle="rgba(110,170,255,.85)";x.stroke();
    x.restore();
    x.fillStyle="rgba(255,255,255,.97)";x.fillRect(barX,barY,barW,barH);
    x.textAlign=st.align==="center"?"center":st.align==="right"?"right":"left";
    const tx=st.align==="center"?barX+barW/2:st.align==="right"?barX+barW-44:barX+padL;
    lines.forEach((ln,i)=>{const py=barY+barH/2-total/2+lh*(i+0.5);richPaint(ln,tx,py,fs,fill);});
    if(nm.who){
      x.save();
      x.shadowColor="rgba(0,0,0,.35)";x.shadowBlur=12;x.shadowOffsetX=0;x.shadowOffsetY=3;
      x.fillStyle="rgba(255,255,255,.97)";x.fillRect(nm.boxX,nm.boxY,nm.boxW,nm.nameH);
      x.restore();
      x.fillStyle=accent;x.fillRect(nm.boxX,nm.boxY,6,nm.nameH);
      x.textAlign="left";paint(nm.who,nm.boxX+28,nm.boxY+nm.nameH/2+1,36,fill);
    }
    if(logoPos==="leftblock"){
      const bx=blkX+20,by=blkTop+16,bw=blkW-52,bh=blkBot-blkTop-32;
      if(!drawLogoIn(bx,by,bw,bh,0))drawBlockLabel(bx,by,bw,bh,"#ffffff");
    }
  }else if(tpl==="breaking"){
    x.fillStyle=accent;x.fillRect(0,H-240,W,240);
    x.fillStyle="#fff";x.fillRect(0,H-240,W,10);
    x.textAlign="left";x.fillStyle="#ffe600";setFont(54,900);x.fillText(label||"속보",72,H-170);
    let fs=size+8;setFont(fs,800);
    const lines=richLines(title,W-160,2);
    while(fs>26&&Math.max(0,...lines.map(lineW))>W-160){fs-=2;setFont(fs,800);}
    x.textAlign=st.align==="center"?"center":st.align==="right"?"right":"left";
    const tx=st.align==="center"?W/2:st.align==="right"?W-72:72;
    lines.forEach((ln,i)=>{richPaint(ln,tx,H-90-i*(fs+6),fs,fill||"#fff");});
  }else if(tpl==="name"||tpl==="interview"){
    const y=H-320;
    x.fillStyle=accent;rr(x,110,y,600,160,12);x.fill();
    x.textAlign="left";
    const fs=fitTo(name||"이름",520,72,800);
    paint(name||"이름",150,y+56,fs,fill||"#fff");
    setFont(38,700);x.fillStyle="rgba(255,255,255,.9)";x.fillText(role,152,y+118);
    if(tpl==="interview"&&title){
      setFont(46,800);const tw=Math.min(W-220,120+x.measureText(title).width);
      x.fillStyle="rgba(10,18,34,.82)";rr(x,110,y-120,tw,94,12);x.fill();
      fitTo(title,W-360,46,800);richPaintOne(title,150,y-70,46,fill||"#fff","left");
    }
  }else if(tpl==="info"){
    const bx=W-760,by=210,bw=640,bh=520;
    x.fillStyle="rgba(255,255,255,.97)";rr(x,bx,by,bw,bh,18);x.fill();
    x.fillStyle=accent;rr(x,bx,by,bw,96,18);x.fill();x.fillRect(bx,by+60,bw,36);
    x.fillStyle="#fff";x.textAlign="left";fitTo(label||"정보",bw-80,48,900);x.fillText(label||"정보",bx+40,by+50);
    setFont(size-6,800);
    const lines=richLines(title,bw-80,4);
    lines.forEach((ln,i)=>{const fs=fitTo(ln.text,bw-80,size-6,800);paintRichLine(x,ln.text,ln.offset||0,bx+40,by+180+i*(fs+18),"left",st,{size:fs,fill:fill||"#101c30",single,family:FONT},titleSpans);});
    if(sub){x.font=`700 36px ${FONT}`;x.fillStyle="#43536b";x.fillText(sub,bx+40,by+bh-58);}
  }else if(tpl==="ticker"){
    const barY=H-118;
    x.fillStyle=accent;x.fillRect(0,barY,300,118);
    x.fillStyle="#fff";x.textAlign="center";setFont(46,900);x.fillText(label||"뉴스",150,barY+61);
    x.fillStyle="rgba(255,255,255,.97)";x.fillRect(300,barY,W-300,118);
    x.textAlign="left";const fs=fitTo(title,W-420,size,800);richPaintOne(title,340,barY+61,fs,fill||"#101c30","left");
  }else if(tpl==="converted"){
    const cx=W*(+(($("nPosX")||{}).value||50))/100;
    const cy=H*(+(($("nPosY")||{}).value||80))/100;
    x.textAlign=st.align==="left"?"left":st.align==="right"?"right":"center";
    const lines=splitPlainLinesOff(title);
    const fs=Math.max(20,size);
    setFont(fs,900);x.lineJoin="round";
    lines.forEach((ln,i)=>{
      const y=cy+(i-(lines.length-1)/2)*fs*1.18;
      richPaint(ln,cx,y,fs,fill||"#fff");
    });
    let yy=cy+(lines.length/2)*fs*1.18+fs*.25;
    if(sub){setFont(Math.round(fs*.55),800);x.fillStyle=fill||"#fff";x.fillText(sub,cx,yy+fs*.28);yy+=fs*.72;}
    else if(name){setFont(Math.round(fs*.48),800);x.fillStyle=fill||"#fff";x.fillText(name+(role?" "+role:""),cx,yy+fs*.25);}
  }else{ // 기본 하단바: 라벨+제목+부제+기자 2단 하단바
    const barY=H-236;
    x.fillStyle="rgba(10,18,34,.9)";x.fillRect(0,barY,W,236);
    x.fillStyle=accent;x.fillRect(0,barY,W,10);
    if(label){
      setFont(32,900);const lw=x.measureText(label).width+56;
      x.fillStyle=accent;rr(x,64,barY+30,lw,54,8);x.fill();
      x.fillStyle="#fff";x.textAlign="center";x.fillText(label,64+lw/2,barY+58);
    }
    x.textAlign="left";setFont(size-2,800);
    const lines=richLines(title,W-140,2);
    let fs=size-2;setFont(fs,800);
    while(fs>24&&Math.max(0,...lines.map(lineW))>W-360){fs-=2;setFont(fs,800);}
    x.textAlign=st.align==="center"?"center":st.align==="right"?"right":"left";
    const tx=st.align==="center"?W/2:st.align==="right"?W-64:64;
    lines.forEach((ln,i)=>{richPaint(ln,tx,barY+(sub?108:122)+i*(fs+8),fs,fill||"#fff");});
    if(sub){setFont(36,700);x.fillStyle="#c9d6ea";x.textAlign="left";x.fillText(sub,64,barY+190);}
    if(name){setFont(32,800);x.fillStyle="#ffe27a";x.textAlign="right";x.fillText(name+(role?" "+role:""),W-64,barY+190);}
  }
  drawLogoPreset();
  drawDesignElements(x,currentElements("news"));
  try{x.letterSpacing="0px";}catch(e){}
  x.textAlign="left";x.textBaseline="alphabetic";
  previewTransformEnd(x,lay);
  if(!forSave){
    drawSafeAreaGuide(x,W,H);
    drawElementSelection(x,currentElements("news"),lay,W,H);
  }
}
$("nSwatches").addEventListener("click",e=>{
  const b=e.target.closest("button[data-c]");if(!b)return;$("nAccent").value=b.dataset.c;
  $("nAccent").dispatchEvent(new Event("input"));
});
async function saveNews(fmt){
  const c=mkCanvas(1920,1080);drawNews(c,true);
  await saveCanvas(c,fmt,"뉴스자막_"+state.newsTpl);
}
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
function drawFun(target,forSave){
  const famName=$("fFont").value||"Black Han Sans";
  FONT=fontFamily(famName);
  const cv=target||$("cvFun"),x=cv.getContext("2d"),W=1920,H=1080;
  if(cv.width!==W)cv.width=W;if(cv.height!==H)cv.height=H;
  x.clearRect(0,0,W,H);
  const st=textStyleFromIds("f");
  const single=!MULTIWEIGHT_FONTS.has(famName);
  const fill=$("fFill").value||"#ffe600";
  const lay=(!target&&!forSave)?previewLayoutFor("fun"):null;
  previewTransform(x,lay);
  if(!forSave){
    x.fillStyle="#000";x.fillRect(0,0,W,H);   // v1.6.4: 검정 배경 통일
    if($("fPhoto").checked&&state.img)coverDraw(x,state.img,W,H,0,0,1);
  }else if($("fPhoto").checked&&state.img)coverDraw(x,state.img,W,H,0,0,1);
  const fBgSrc=$("fBg")?$("fBg").value.trim():"";
  if(fBgSrc)drawBgImage(x,fBgSrc,W,H);
  const lines=$("fText").value.split("\n").filter(s=>s.trim()!=="");
  if(lines.length)drawFunText(x,lines,W,H);
  drawDesignElements(x,currentElements("fun"));
  previewTransformEnd(x,lay);
  if(!forSave){
    drawSafeAreaGuide(x,W,H);
    drawElementSelection(x,currentElements("fun"),lay,W,H);
  }
}
function drawFunText(x,lines,W,H){
  const famName=$("fFont").value||"Black Han Sans";
  FONT=fontFamily(famName);
  const st=textStyleFromIds("f");
  const single=!MULTIWEIGHT_FONTS.has(famName);
  const fill=$("fFill").value||"#ffe600";
  const size=+$("fSize").value,stroke=+$("fStroke").value;
  const cx=W*+$("fX").value/100,cy=H*+$("fY").value/100;
  x.save();x.translate(cx,cy);x.rotate(+$("fRot").value*Math.PI/180);
  try{x.letterSpacing=Math.max(-4,Math.min(20,st.spacing||0))+"px";}catch(e){}
  const weight=st.bold?900:800;
  x.font=`${st.italic?"italic ":""}${weight} ${size}px ${FONT}`;
  x.textAlign=st.align==="left"?"left":st.align==="right"?"right":"center";x.textBaseline="middle";
  const lh=size*1.16,totalH=lh*lines.length;
  const maxW=Math.max(...lines.map(l=>x.measureText(l).width));
  if(FUN_STYLES[state.funTpl]&&FUN_STYLES[state.funTpl].bubble){
    x.fillStyle="rgba(255,255,255,.97)";
    rr(x,-maxW/2-56,-totalH/2-40,maxW+112,totalH+80,44);x.fill();
    x.beginPath();x.moveTo(-40,totalH/2+36);x.lineTo(30,totalH/2+36);x.lineTo(-6,totalH/2+104);x.closePath();x.fill();
  }
  lines.forEach((ln,i)=>{
    const y=-totalH/2+lh*(i+.5);
    paintStyledText(x,ln,0,y,{bold:st.bold,italic:st.italic,shadow:st.shadow,line:$("fLine").value,stroke:stroke,spacing:st.spacing,align:st.align},{size,fill,single});
  });
  x.restore();
}
async function saveFun(fmt){
  const c=mkCanvas(1920,1080);drawFun(c,true);
  await saveCanvas(c,fmt,"예능자막");
}
$("btnFunPng").addEventListener("click",()=>saveFun("png"));
$("btnFunTga").addEventListener("click",()=>saveFun("tga"));

/* ---------- 썸네일 ---------- */
function drawThumb(target){
  const famName=$("tFont").value||"Pretendard";
  FONT=fontFamily(famName);
  const cv=target||$("cvThumb"),x=cv.getContext("2d"),W=1280,H=720;
  if(cv.width!==W)cv.width=W;if(cv.height!==H)cv.height=H;
  x.clearRect(0,0,W,H);
  const st=textStyleFromIds("t");
  const single=!MULTIWEIGHT_FONTS.has(famName);
  const lay=(!target)?previewLayoutFor("thumb"):null;
  previewTransform(x,lay);
  const src=state.img;
  if(src)coverDraw(x,src,W,H,state.thumb.x,state.thumb.y,+$("tZoom").value/100);
  else{const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,"#0b4ea2");g.addColorStop(1,"#14213d");
    x.fillStyle=g;x.fillRect(0,0,W,H);}
  const dim=+$("tDim").value/100;
  if(dim>0){x.fillStyle=`rgba(5,10,22,${dim})`;x.fillRect(0,0,W,H);}
  const badge=$("tBadge").value.trim();
  x.textBaseline="middle";
  if(badge){
    x.font=`900 40px ${FONT}`;const w=x.measureText(badge).width+44;
    x.fillStyle=$("tAccent").value;rr(x,48,42,w,64,12);x.fill();
    x.fillStyle="#14213d";x.textAlign="center";x.fillText(badge,48+w/2,76);
  }
  const lines=$("tTitle").value.split("\n").filter(s=>s.trim()!=="");
  const size=+$("tSize").value,lh=size*1.14,totalH=lh*lines.length;
  const pos=state.thumb.pos;
  let tx=64,align="left",ty=H/2-totalH/2+lh/2;
  if(pos==="center"){tx=W/2;align="center";}
  if(pos==="right"){tx=W-64;align="right";}
  if(pos==="bottom"){ty=H-70-totalH+lh/2;align=st.align==="right"?"right":st.align==="center"?"center":"left";}
  if(pos==="left"&&st.align)align=st.align==="right"?"right":st.align==="center"?"center":"left";
  x.textAlign=align;
  try{x.letterSpacing=Math.max(-4,Math.min(20,st.spacing||0))+"px";}catch(e){}
  lines.forEach((ln,i)=>{
    const y=ty+i*lh;
    setFontT(Math.min(size,W-128),ln);
    paintStyledText(x,ln,tx,y,{bold:st.bold,italic:st.italic,shadow:st.shadow,line:st.line,stroke:st.stroke||Math.max(8,size*.11),spacing:st.spacing,align:st.align},{size:fitThumb(ln,W-128,size),fill:$("tFill").value,single});
  });
  try{x.letterSpacing="0px";}catch(e){}
  function setFontT(){}
  function fitThumb(ln,maxW,s){
    x.font=`${st.italic?"italic ":""}${st.bold?900:800} ${s}px ${FONT}`;
    while(x.measureText(ln).width>maxW&&s>20){s-=2;x.font=`${st.italic?"italic ":""}${st.bold?900:800} ${s}px ${FONT}`;}
    return s;
  }
  previewTransformEnd(x,lay);
}
$("tPos").addEventListener("click",e=>{
  const b=e.target.closest("button[data-pos]");if(!b)return;
  state.thumb.pos=b.dataset.pos;
  document.querySelectorAll("#tPos button").forEach(x=>x.classList.toggle("on",x===b));
  drawThumb();
});
$("btnThumb").addEventListener("click",()=>{if(typeof saveThumbJpg==="function")return saveThumbJpg();});
$("btnThumbPng").addEventListener("click",()=>{if(typeof saveThumbPng==="function")return saveThumbPng();});

/* ---------- 슬라이더/입력 공통 바인딩 ---------- */
function bindVal(id,labelId,suffix){
  const el=$(id);const show=()=>{$(labelId).textContent=el.value+(suffix||"");};
  el.addEventListener("input",show);show();
}
bindVal("tol","tolVal");bindVal("fea","feaVal");
bindVal("zoom","zoomVal","%");bindVal("rot","rotVal","°");
bindVal("nSize","nSizeVal");bindVal("fSize","fSizeVal");bindVal("fStroke","fStrokeVal");
bindVal("fX","fXVal","%");bindVal("fY","fYVal","%");bindVal("fRot","fRotVal","°");
bindVal("aiSens","aiSensVal");bindVal("tZoom","tZoomVal","%");bindVal("tDim","tDimVal","%");bindVal("tSize","tSizeVal");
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
function allFonts(){return FONTS.concat(USER_FONTS);}
function fillFontSelect(id,def){
  const sel=$(id);if(!sel)return;
  const keep=sel.value||def||"Pretendard";
  sel.innerHTML="";
  for(const cat of FONT_CATS){
    const list=allFonts().filter(f=>f.category===cat);
    if(!list.length)continue;
    const g=document.createElement("optgroup");g.label=cat;
    for(const f of list){
      const o=document.createElement("option");o.value=f.name;
      o.textContent=f.name;
      o.title=f.name+" · "+cat+" · 미리보기: 가나다 Aa";
      try{o.style.fontFamily='"'+f.name+'", "Pretendard", sans-serif';}catch(e){}
      g.appendChild(o);
    }
    sel.appendChild(g);
  }
  sel.value=keep;
  if(sel.value!==keep)sel.value=def||"Pretendard";
}
function refreshFontSelects(){
  if(typeof updateFontInfo==="function")updateFontInfo();
  const keep={};
  ["nFont","fFont","tFont","attrFont","scFont","ovClockFont"].forEach(id=>{const el=$(id);if(el)keep[id]=el.value;});
  fillFontSelect("nFont",keep.nFont||"Pretendard");
  fillFontSelect("fFont",keep.fFont||"Black Han Sans");
  fillFontSelect("scFont",keep.scFont||"Pretendard");
  fillFontSelect("tFont",keep.tFont||"Black Han Sans");
  fillFontSelect("attrFont",keep.attrFont||"Pretendard");
  if($("ovClockFont"))fillFontSelect("ovClockFont",keep.ovClockFont||"Pretendard");
  ["nFont","fFont","tFont","ovClockFont"].forEach(id=>{if(keep[id]&&$(id))$(id).value=keep[id];});
  updateFontPrev();
}
function updateFontPrev(){
  [["nFont","nFontPrev"],["fFont","fFontPrev"],["tFont","tFontPrev"]].forEach(([sid,pid])=>{
    const sel=$(sid),prev=$(pid);if(!sel||!prev)return;
    prev.style.fontFamily='"'+sel.value+'", "Pretendard", sans-serif';
    prev.textContent=sel.value+" · 가나다 Aa";
  });
}
function loadFontFace(name,url){
  if(!window.FontFace)return Promise.resolve(null);
  try{
    const ff=new FontFace(name,'url("'+url+'")');
    return ff.load().then(f=>{document.fonts.add(f);return f;}).catch(()=>null);
  }catch(e){return Promise.resolve(null);}
}
async function syncUserFonts(){
  try{
    const r=await fetch("/api/fonts");const d=await r.json();
    USER_FONTS=(d.fonts||[]).map(f=>({name:f.family,file:f.file,url:f.url,category:"내가 추가한 폰트",user:true}));
    for(const f of USER_FONTS)await loadFontFace(f.name,f.url);
    refreshFontSelects();if(typeof updateFontInfo==="function")updateFontInfo();
    await document.fonts.ready;drawAll();if(typeof drawCgPvw==="function")drawCgPvw(true);
  }catch(e){}
}
async function addUserFontFiles(files){
  let added=0,lastFam="";
  for(const file of files){
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      let bin="";const chunk=0x8000;
      for(let i=0;i<bytes.length;i+=chunk)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+chunk));
      const r=await fetch("/api/fonts/add",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:file.name,data:btoa(bin)})});
      const d=await r.json();
      if(!d.ok)throw new Error(d.message||"추가하지 못했습니다");
      const fam=d.family||baseName(file.name);
      if(!USER_FONTS.some(f=>f.name===fam))USER_FONTS.push({name:fam,file:d.file,url:d.url,category:"내가 추가한 폰트",user:true});
      await loadFontFace(fam,d.url);lastFam=fam;added++;
    }catch(err){toast("폰트 추가 실패: "+err.message);}
  }
  if(added){
    refreshFontSelects();if(typeof updateFontInfo==="function")updateFontInfo();await document.fonts.ready;
    const target=window.__fontSelectTarget&&$(window.__fontSelectTarget);
    if(target){target.value=lastFam;target.dispatchEvent(new Event("input"));}
    drawAll();if(typeof renderScenes==="function")renderScenes();if(typeof drawCgPvw==="function")drawCgPvw(true);
    toast("폰트 "+added+"개를 추가했습니다 — 글꼴 목록 '내가 추가한 폰트'에서 고르세요");
  }
}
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
function _fpEl(o){
  return Object.assign({id:newElementId(),kind:"text",x:0,y:0,w:200,h:80,text:"",font:"Black Han Sans",size:48,
    bold:true,italic:false,color:"#ffffff",bg:"#111111",bgAlpha:1,radius:14,borderColor:"#ffffff",borderW:0,
    shadow:false,align:"center",opacity:1,spacing:0,imgSrc:""},o||{});
}
function _buildFunPacks(){
  const packs={};
  const ids=["runningman","1bak2il","honjasan","youquiz","nolmyeon","jeonchamsi","misery"];
  for(const id of ids){
    const t=FUN_TEMPLATES.find(x=>x.id===id);if(!t)continue;
    const m=FUN_PACK_META[id];const font=t.font||"Black Han Sans";
    const cards=[
      {id:"main",name:"메인 말자막",desc:"화면 아래 큰 예능 자막 — 크기·색·기울기",
        fields:{fText:"대박!\n이게 된다고?",fSize:String(t.size),fStroke:String(t.stroke),fRot:String(t.rot),
          fFill:t.fill,fLine:t.line,fFont:font,fX:"50",fY:"78",fBold:true,fItalic:false,fShadow:true,fSpacing:"0",fAlign:"center"},
        elements:[]},
      {id:"badge",name:"좌상단 상황·장소 배지",desc:"프로그램 해시태그 · 장소 표시 배지",
        fields:{fText:"",fBold:false,fShadow:false,fItalic:false},
        elements:[
          _fpEl({kind:"text",x:56,y:48,w:560,h:88,text:m.badge,font:font,size:48,bold:true,color:m.badgeFg,bg:m.badgeBg,bgAlpha:1,
            radius:14,borderColor:t.line,borderW:4,shadow:true,align:"left",opacity:1,spacing:0}),
          _fpEl({kind:"rect",x:56,y:144,w:72,h:8,text:"",bg:m.accent,bgAlpha:1,radius:4,borderW:0,shadow:false})
        ]},
      {id:"nameplate",name:"출연자 이름표",desc:"이름 + 역할을 한 줄 이름표로",
        fields:{fText:"",fBold:false,fShadow:false,fItalic:false},
        elements:[
          _fpEl({kind:"rect",x:64,y:896,w:640,h:112,text:"",bg:m.nameBg,bgAlpha:1,radius:20,borderColor:m.accent,borderW:5,shadow:true,borderColor2:""}),
          _fpEl({kind:"text",x:96,y:912,w:230,h:80,text:m.name,font:font,size:60,bold:true,color:m.nameFg,bg:"#000000",bgAlpha:0,
            radius:0,borderW:0,shadow:false,align:"left",opacity:1,spacing:0}),
          _fpEl({kind:"text",x:342,y:920,w:330,h:66,text:m.role,font:font,size:42,bold:true,color:m.accent,bg:"#000000",bgAlpha:0,
            radius:0,borderW:0,shadow:false,align:"left",opacity:1,spacing:0})
        ]},
      {id:"mission",name:"미션·점수 박스",desc:"오른쪽 위 미션·점수 안내 박스",
        fields:{fText:"",fBold:false,fShadow:false,fItalic:false},
        elements:[
          _fpEl({kind:"rect",x:1220,y:70,w:620,h:260,text:"",bg:"#0e1726",bgAlpha:0.92,radius:22,borderColor:m.accent,borderW:5,shadow:true}),
          _fpEl({kind:"text",x:1250,y:94,w:560,h:66,text:m.mtitle,font:font,size:46,bold:true,color:m.accent,bg:"#000000",bgAlpha:0,
            radius:0,borderW:0,shadow:false,align:"center",opacity:1,spacing:0}),
          _fpEl({kind:"text",x:1250,y:168,w:560,h:124,text:m.mbody,font:font,size:58,bold:true,color:"#ffffff",bg:"#000000",bgAlpha:0,
            radius:0,borderW:0,shadow:true,align:"center",opacity:1,spacing:0})
        ]},
      {id:"reaction",name:"포인트 리액션",desc:"큰 리액션 자막 + POINT 배지",
        fields:{fText:m.reaction,fSize:"220",fStroke:String(Math.max(24,t.stroke+6)),fRot:m.reactRot||"-6",fFill:t.fill,fLine:t.line,
          fFont:font,fX:"50",fY:"50",fBold:true,fItalic:false,fShadow:true,fSpacing:"0",fAlign:"center"},
        elements:[
          _fpEl({kind:"text",x:1310,y:86,w:380,h:84,text:"⚡ POINT!",font:font,size:46,bold:true,color:m.badgeFg,bg:m.accent,bgAlpha:1,
            radius:20,borderColor:t.line,borderW:4,shadow:true,align:"center",opacity:1,spacing:0})
        ]}
    ];
    packs[id]={id:id,name:t.name,base:t,cards:cards};
  }
  return packs;
}
const FUN_PACKS=_buildFunPacks();
function funPackFor(programId){
  if(FUN_PACKS[programId])return FUN_PACKS[programId];
  const t=FUN_TEMPLATES.find(x=>x.id===programId);
  return t?FUN_PACKS[t.id]||null:null;
}
function cloneElsWithIds(els){
  return JSON.parse(JSON.stringify(els||[])).map(e=>Object.assign(e,{id:newElementId()}));
}
function funPackCardFields(pack,card){
  const t=pack.base||FUN_TEMPLATES[0];
  const base=Object.assign({},FUN_DEFAULTS,{fText:"",fFill:t.fill,fLine:t.line,fFont:t.font,
    fSize:String(t.size),fStroke:String(t.stroke),fRot:String(t.rot),fBold:false,fItalic:false,fShadow:false,
    fSpacing:"0",fAlign:"center",fX:"50",fY:"78",fBg:"",fPhoto:false});
  return Object.assign(base,card&&card.fields||{});
}
function funPackCardScene(pack,card){
  return {id:newSceneId(),type:"fun",tpl:pack.id,fields:funPackCardFields(pack,card),
    elements:cloneElsWithIds(card&&card.elements||[])};
}
function renderFunPack(programId){
  const box=$("funPackCards");if(!box)return;
  const pack=funPackFor(programId||state.funTpl)||FUN_PACKS.runningman;
  if(!pack){box.innerHTML="";return;}
  const ttl=$("funPackTitle");if(ttl)ttl.textContent=pack.name+" 세부 스타일";
  const allBtn=$("btnFunPackAll");
  if(allBtn){allBtn.textContent="➕ "+pack.name+" 세트 전체 목록 추가";allBtn.dataset.pack=pack.id;}
  const active=state.funPackActive||"";
  if(box.dataset.pack===pack.id&&box.children.length===(pack.cards||[]).length){
    [...box.children].forEach(b=>b.classList.toggle("on",active===b.dataset.pack+":"+b.dataset.card));
    return;
  }
  box.dataset.pack=pack.id;box.innerHTML="";
  for(const card of pack.cards){
    const b=document.createElement("button");b.type="button";
    b.className="fun-pack-card"+(active===pack.id+":"+card.id?" on":"");
    b.dataset.pack=pack.id;b.dataset.card=card.id;
    const nm=document.createElement("b");nm.textContent=card.name;
    const ds=document.createElement("span");ds.textContent=card.desc||"";
    b.append(nm,ds);
    b.addEventListener("click",()=>applyFunPackCard(pack.id,card.id));
    box.appendChild(b);
  }
}
function applyFunPackCard(programId,cardId,announce){
  const pack=funPackFor(programId);if(!pack)return null;
  const card=(pack.cards||[]).find(c=>c.id===cardId)||pack.cards[0];if(!card)return null;
  const base=FUN_TEMPLATES.find(t=>t.id===pack.id)||FUN_TEMPLATES[0];
  state.editingScene=-1;state.prodEditing=null;state.quickLoaded=-1;state.selEl=null;
  state.funTpl=pack.id;
  applyFunTemplate(base);
  state.draftEls=state.draftEls||{};state.draftEls.fun=cloneElsWithIds(card.elements||[]);
  applyFields(funPackCardFields(pack,card));
  state.funPackActive=pack.id+":"+card.id;
  renderFunPack(pack.id);syncProdValLabels();syncProdStyleButtons();drawAll();drawFun();
  if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
  if(announce!==false)toast("🎯 "+pack.name+" · "+card.name+" 적용 — 글자·디자인을 고친 뒤 [새 페이지로 목록 추가]");
  return card;
}
function addFunPackAll(programId){
  const pack=funPackFor(programId||state.funTpl);if(!pack){toast("프로그램 세트를 찾지 못했습니다");return 0;}
  const room=SCENE_MAX-state.scenes.length;
  if(room<=0){toast("장면을 더 추가할 수 없습니다");return 0;}
  const cards=pack.cards.slice(0,room);
  const first=state.scenes.length;
  for(const card of cards)state.scenes.push(funPackCardScene(pack,card));
  ensureSceneIds(state.scenes);
  state.editingScene=-1;state.prodEditing=null;state.quickLoaded=-1;state.selEl=null;
  setCgCursor(first);setCgPreview(first);
  persistScenes();renderScenes();renderProdLists();drawCgPvw(true);
  toast("🎉 "+pack.name+" 세트 "+cards.length+"종을 방송송출 목록에 추가했습니다 — 목록에서 골라 글자만 바꿔 TAKE");
  return cards.length;
}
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
function defaultsFor(type){return type==="news"?NEWS_DEFAULTS:type==="fun"?FUN_DEFAULTS:type==="scroll"?SCROLL_DEFAULTS:THUMB_DEFAULTS;}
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

function renderTplButtons(boxId,templates,current){
  const box=$(boxId);if(!box)return;
  if(box.dataset.tpl===current&&box.children.length===templates.length){
    [...box.children].forEach(b=>b.classList.toggle("on",b.dataset.tpl===current));
    return;
  }
  box.dataset.tpl=current;box.innerHTML="";
  for(const t of templates){
    const b=document.createElement("button");b.type="button";b.dataset.tpl=t.id;b.textContent=t.name;
    b.title=t.name+" — 누르면 이 자막 형태로 바로 바뀝니다";
    b.classList.toggle("on",t.id===current);box.appendChild(b);
  }
}
function resetNewsExtras(){
  if($("nBg"))$("nBg").value="";
  if($("nPosX"))$("nPosX").value="50";
  if($("nPosY"))$("nPosY").value="80";
  if($("nNameDx"))$("nNameDx").value="0";
  if($("nNameDy"))$("nNameDy").value="0";
}
function applyNewsTemplate(t){
  state.newsTpl=t.id;
  $("nAccent").value=t.accent;$("nFill").value=t.fill||"#0d2658";
  $("nShape").value=t.shape;$("nFont").value=t.font;$("nLabel").value=t.label||"";
  if(t.shape==="sync"){
    if(!$("nName").value.trim())$("nName").value=t.sampleName||"홍길동";
    if(!$("nRole").value.trim())$("nRole").value=t.sampleRole||"기자";
  }
  resetNewsExtras();
  renderTplButtons("newsTpl",NEWS_TEMPLATES,t.id);
  if(typeof markShapePreset==="function")markShapePreset();
  syncProdStyleButtons();
  drawNews();
  if($("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
}
function applyFunTemplate(t){
  state.funTpl=t.id;$("fFill").value=t.fill;$("fLine").value=t.line;$("fFont").value=t.font;
  $("fSize").value=t.size;$("fStroke").value=t.stroke;$("fRot").value=t.rot;
  if($("fBg"))$("fBg").value="";
  ["fSize","fStroke","fRot"].forEach(id=>$(id).dispatchEvent(new Event("input")));
  renderTplButtons("funTpl",FUN_TEMPLATES,t.id);
  if(typeof renderFunPack==="function")renderFunPack(t.id);
  drawFun();
}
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
function collectFields(ids){
  const o={};for(const id of ids){const el=$(id);if(!el)continue;o[id]=el.type==="checkbox"?el.checked:el.value;}return o;
}
function applyFields(o,silent){
  if(!o)return;
  for(const [id,v] of Object.entries(o)){const el=$(id);if(!el)continue;
    if(el.type==="checkbox")el.checked=!!v;else if(el.type!=="file")el.value=v;
    if(!silent)el.dispatchEvent(new Event("input"));}
}
function loadStore(key,def){try{return JSON.parse(localStorage.getItem(key))||def;}catch(e){return def;}}
/* v1.6.6: QuotaExceededError 를 조용히 삼키지 않고 사용자에게 토스트로 알린다 */
let storeQuotaWarnAt=0;
function isQuotaError(e){
  if(!e)return false;
  return e.name==="QuotaExceededError"||e.name==="NS_ERROR_DOM_QUOTA_REACHED"||e.code===22||e.code===1014;
}
function handleStoreQuotaError(key,e){
  try{
    if(typeof state!=="undefined"&&state){state.lastStoreError=key+": "+String(e&&e.name||"QuotaExceededError");state.storeQuotaErrors=(state.storeQuotaErrors||0)+1;}
  }catch(err){}
  const now=Date.now();
  if(now-storeQuotaWarnAt<4000)return;
  storeQuotaWarnAt=now;
  try{toast("⚠ 저장 공간 부족 — 큰 사진·영상(데이터 URL)이 많아 브라우저 저장소가 가득 찼습니다. 오래된 장면·로고의 큰 이미지를 정리하거나 [💾 목록 저장]으로 서버 파일에 백업하세요.");}catch(err){}
}
function saveStore(key,v){
  try{localStorage.setItem(key,JSON.stringify(v));return true;}
  catch(e){
    if(isQuotaError(e))handleStoreQuotaError(key,e);
    else{try{if(typeof state!=="undefined"&&state)state.lastStoreError=key+": "+String(e&&e.message||e);}catch(err){}}
    return false;
  }
}
function refreshMyTpl(kind){
  const sel=$(kind==="news"?"nMyTpl":kind==="fun"?"fMyTpl":null);
  if(sel){
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    sel.innerHTML='<option value="">저장한 내 템플릿…</option>';
    list.forEach((t,i)=>{const o=document.createElement("option");o.value=i;o.textContent=(t.converted?"⟳ ":"")+t.name;sel.appendChild(o);});
  }
  if(typeof renderProdMyTemplates==="function")renderProdMyTemplates();
}
function wireMyTpl(kind){
  const pre=kind==="news"?"n":"f";
  refreshMyTpl(kind);
  const saveBtn=$("btnSave"+(kind==="news"?"News":"Fun")+"Tpl");
  if(saveBtn)saveBtn.addEventListener("click",()=>{
    const name=$(pre+"TplName").value.trim();if(!name){toast("템플릿 이름을 입력하세요");return;}
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    const snap={name,tpl:kind==="news"?state.newsTpl:state.funTpl,
      fields:collectFields(kind==="news"?NEWS_FIELDS:FUN_FIELDS)};
    const i=list.findIndex(t=>t.name===name);
    if(i>=0)list[i]=snap;else list.push(snap);
    saveStore("photoshop-"+kind+"-templates",list);refreshMyTpl(kind);
    toast("내 템플릿으로 저장했습니다: "+name+" — 목록에서 한 번 눌러 바로 적용");
  });
  const loadBtn=$("btnLoad"+(kind==="news"?"News":"Fun")+"Tpl");
  if(loadBtn)loadBtn.addEventListener("click",()=>{
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    const t=list[+$(pre+"MyTpl").value];if(!t){toast("불러올 템플릿을 고르세요");return;}
    if(typeof loadMyTemplateToEditor==="function")loadMyTemplateToEditor(kind,t);
  });
  const delBtn=$("btnDel"+(kind==="news"?"News":"Fun")+"Tpl");
  if(delBtn)delBtn.addEventListener("click",()=>{
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    const i=+$(pre+"MyTpl").value;if(!list[i])return;
    list.splice(i,1);saveStore("photoshop-"+kind+"-templates",list);refreshMyTpl(kind);
    toast("템플릿을 지웠습니다");
  });
}
wireMyTpl("news");wireMyTpl("fun");


/* ---------- AI 자동 누끼 (BiRefNet lite · MIT) ----------
   모델은 처음 한 번만 내려받아 브라우저 보관함에 두고 재사용한다.
   WebGPU가 있으면 768, 없으면 WASM 512로 돌린다. 사진은 밖으로 안 나간다. */
const AI_MODELS={
  webgpu:{size:768,url:"https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/main/birefnet_lite_768_fp16w.onnx"},
  wasm:{size:512,url:"https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/main/birefnet_lite_512_fp16w.onnx"},
};
let aiSessionPromise=null;
function aiProgress(pct,msg){
  const bar=$("aiProg");bar.style.display=pct==null?"none":"block";
  if(pct!=null)bar.firstElementChild.style.width=Math.round(pct*100)+"%";
  if(msg!=null)$("aiStatus").textContent=msg;
}
async function fetchModelCached(url){
  const cacheName="photoshop-ai-v1";
  let cache=null;
  try{cache=await caches.open(cacheName);
    const hit=await cache.match(url);
    if(hit){aiProgress(1,"AI 모델 보관본을 씁니다");return new Uint8Array(await hit.arrayBuffer());}
  }catch(e){}
  aiProgress(0,"AI 모델 내려받는 중… (처음 한 번만, 약 100MB)");
  const resp=await fetch(url);
  if(!resp.ok)throw new Error("모델 내려받기 실패 ("+resp.status+")");
  const total=+resp.headers.get("Content-Length")||0;
  const reader=resp.body.getReader(),chunks=[];let got=0;
  for(;;){const {done,value}=await reader.read();if(done)break;
    chunks.push(value);got+=value.length;
    if(total)aiProgress(got/total,"AI 모델 내려받는 중… "+Math.round(got/total*100)+"%");}
  const bytes=new Uint8Array(got);let off=0;
  for(const c of chunks){bytes.set(c,off);off+=c.length;}
  if(cache){try{await cache.put(url,new Response(bytes.slice()));}catch(e){}}
  return bytes;
}
async function loadAiSession(){
  if(aiSessionPromise)return aiSessionPromise;
  aiSessionPromise=(async()=>{
    const ort=await import("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/ort.webgpu.min.mjs");
    ort.env.wasm.wasmPaths="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/";
    ort.env.wasm.numThreads=1; // 메모리 부족으로 창이 죽지 않게 (GPU가 기본 경로)
    const tries=navigator.gpu?[["webgpu","webgpu"],["wasm","wasm"]]:[["wasm","wasm"]];
    let lastErr=null;
    for(const [kind,provider] of tries){
      try{
        const model=AI_MODELS[kind];
        const bytes=await fetchModelCached(model.url);
        aiProgress(null,"AI 모델 준비 중… ("+(provider==="webgpu"?"GPU":"CPU")+")");
        const session=await ort.InferenceSession.create(bytes,{executionProviders:[provider]});
        aiProgress(null,"AI 준비 완료 ("+(provider==="webgpu"?"GPU 768":"CPU 512")+")");
        return {ort,session,size:model.size};
      }catch(err){lastErr=err;}
    }
    throw lastErr||new Error("AI 모델을 열지 못했습니다");
  })();
  aiSessionPromise.catch(()=>{aiSessionPromise=null;});
  return aiSessionPromise;
}
async function aiCutCanvas(src){
  const {ort,session,size}=await loadAiSession();
  const small=mkCanvas(size,size),sx=small.getContext("2d",{willReadFrequently:true});
  sx.drawImage(src,0,0,size,size);
  const px=sx.getImageData(0,0,size,size).data;
  const mean=[0.485,0.456,0.406],std=[0.229,0.224,0.225];
  const chw=new Float32Array(3*size*size);
  for(let i=0;i<size*size;i++)for(let c=0;c<3;c++)
    chw[c*size*size+i]=(px[i*4+c]/255-mean[c])/std[c];
  const out=await session.run({input_image:new ort.Tensor("float32",chw,[1,3,size,size])});
  const logits=out.output_image?out.output_image.data:Object.values(out)[0].data;
  const maskSmall=mkCanvas(size,size),mx=maskSmall.getContext("2d");
  const mimg=mx.createImageData(size,size);
  for(let i=0;i<size*size;i++){const v=Math.round(sigmoid(logits[i])*255);
    mimg.data[i*4]=v;mimg.data[i*4+1]=v;mimg.data[i*4+2]=v;mimg.data[i*4+3]=255;}
  mx.putImageData(mimg,0,0);
  const maskBig=mkCanvas(src.width,src.height),bx=maskBig.getContext("2d",{willReadFrequently:true});
  bx.imageSmoothingEnabled=true;bx.imageSmoothingQuality="high";
  bx.drawImage(maskSmall,0,0,src.width,src.height);
  const mp=bx.getImageData(0,0,src.width,src.height).data;
  const mask=new Float32Array(src.width*src.height);
  for(let i=0;i<mask.length;i++)mask[i]=mp[i*4]/255;
  const result=cloneCanvas(src),rx=result.getContext("2d",{willReadFrequently:true});
  const img=rx.getImageData(0,0,src.width,src.height);
  applyMask(img.data,mask,+$("aiSens").value/100);
  rx.putImageData(img,0,0);
  return result;
}
async function autoCutCanvas(src){
  try{return await aiCutCanvas(src);}
  catch(err){
    aiProgress(null,"AI 모델을 못 써서 자동 배경 제거로 대신했습니다: "+err.message);
    const result=cloneCanvas(src),rx=result.getContext("2d",{willReadFrequently:true});
    const img=rx.getImageData(0,0,src.width,src.height);
    autoRemoveBackground(img.data,src.width,src.height,42,36);
    rx.putImageData(img,0,0);
    return result;
  }
}
$("btnAiCut").addEventListener("click",async()=>{
  if(!state.img){toast("먼저 사진을 열어 주세요");return;}
  const btn=$("btnAiCut");btn.disabled=true;btn.textContent="🤖 AI 누끼 따는 중…";
  try{
    state.undo.push(cloneCanvas(state.work));if(state.undo.length>10)state.undo.shift();
    state.work=await autoCutCanvas(state.img);
    drawCut();drawPass();toast("AI 자동 누끼 완료");
  }finally{btn.disabled=false;btn.textContent="🤖 AI 자동 누끼";}
});

/* ---------- 여러 장 큐: 웹페이지·캡처·파일 → 자동 누끼 → 하나하나 저장 ---------- */
function renderCutQueue(){
  const box=$("cutQueue");box.innerHTML="";
  state.cutQueue.forEach((item,i)=>{
    const fig=document.createElement("figure");
    const img=document.createElement("img");img.src=item.thumb;img.alt=item.name;
    const cap=document.createElement("figcaption");cap.textContent=(i+1)+". "+item.name;
    const btn=document.createElement("button");btn.textContent="이 장 저장";
    btn.addEventListener("click",()=>saveQueueItem(i));
    fig.append(img,cap,btn);box.appendChild(fig);
  });
  $("btnSaveAllCut").disabled=!state.cutQueue.length;
}
async function saveQueueItem(i){
  const item=state.cutQueue[i];if(!item)return;
  let out=composite(item.canvas,state.bg);
  const fmt=$("fmt").value;
  if(fmt==="jpeg"&&state.bg==="transparent")out=composite(out,"#ffffff");
  await saveCanvas(out,fmt,item.name+"_누끼");
}
$("btnSaveAllCut").addEventListener("click",async()=>{
  for(let i=0;i<state.cutQueue.length;i++){
    aiProgress((i+1)/state.cutQueue.length,"하나하나 저장 중… "+(i+1)+" / "+state.cutQueue.length);
    await saveQueueItem(i);
    await new Promise(r=>setTimeout(r,450));
  }
  aiProgress(null,"전부 하나하나 저장했습니다 ("+state.cutQueue.length+"장)");
});
async function queueCutCanvas(src,name){
  const result=await autoCutCanvas(src);
  const thumbC=mkCanvas(240,Math.max(1,Math.round(240*result.height/result.width)));
  thumbC.getContext("2d").drawImage(result,0,0,thumbC.width,thumbC.height);
  state.cutQueue.push({name:baseName(name),canvas:result,thumb:thumbC.toDataURL("image/png")});
  renderCutQueue();
  return result;
}
async function processCutFiles(files){
  let done=0,failed=0;
  for(const f of files){
    aiProgress(done/files.length,"AI 자동 누끼 중… "+(done+1)+" / "+files.length+" · "+f.name);
    try{
      const c=await fileToCanvas(f);
      if(!state.img){state.img=c;state.name=baseName(f.name);}
      const result=await queueCutCanvas(c,f.name);
      if(done===0){state.work=result;drawCut();drawPass();}
    }catch(err){failed++;}
    done++;
  }
  aiProgress(null,"자동 누끼 완료: "+(done-failed)+"장"+(failed?" (실패 "+failed+"장)":"")+" — 아래에서 하나하나 저장하세요");
  toast("자동 누끼 완료 "+(done-failed)+"장");
}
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
function persistScenes(){saveStore("photoshop-scenes",state.scenes);}

/* 장면 썸네일: 실제 자막을 작게 그려 캐시한다 (내용이 바뀐 장면만 다시 그림) */
const sceneThumbCache=new Map();
function sceneThumb(scene){
  const key=JSON.stringify(scene);
  const hit=sceneThumbCache.get(key);
  if(hit!==undefined)return hit;
  if(!$("page-broadcast").classList.contains("on"))return "";
  const keep=snapshotAll();
  let url="";
  try{
    const base=renderSceneFinal(scene,null);
    const c=mkCanvas(320,180),x=c.getContext("2d");
    x.fillStyle="#101722";x.fillRect(0,0,320,180);
    x.drawImage(base,0,0,320,180);
    url=c.toDataURL("image/jpeg",0.75);
  }catch(e){url="";}
  restoreAll(keep);
  while(sceneThumbCache.size>600)sceneThumbCache.delete(sceneThumbCache.keys().next().value);
  sceneThumbCache.set(key,url);
  return url;
}
/* v1.6.3: 100장 이상 목록을 한 번에 불러올 때 한 프레임에 모든 썸네일을 그리면
   Chromium 렌더러가 버겁다. 위쪽 보이는 줄부터 먼저 그리고, 나머지는 작은 배치로
   나눠 이어 그린다. */
const THUMB_SYNC_BUDGET=24,THUMB_FILL_PER_TICK=12;
let thumbFillTimer=null;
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
if(document.fonts&&document.fonts.ready){
  document.fonts.ready.then(()=>{sceneThumbCache.clear();renderScenes();});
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
let quickTimer=null;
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
        try{sendCgFrame(composeBroadcast(state.scenes[i]),0).then(cgStatusText).catch(()=>{});}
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
/* v1.6.7: 방송송출 · 제작 탭 · 로고 목록 공통 마우스 드래그 순서 변경 (삽입선 표시) */
let listDragInfo=null;
function clearListDragMarks(){
  document.querySelectorAll(".drag-insert-before,.drag-insert-after,.dragging").forEach(el=>el.classList.remove("drag-insert-before","drag-insert-after","dragging"));
}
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
function renderSceneCanvas(scene,now){
  const def=SCENE_DEFS[scene.type];
  let cw=def.w,ch=def.h;
  if(scene.type==="thumb"){const rr=(typeof thumbRatio==="function")?thumbRatio((scene.fields||{}).tRatio):null;if(rr){cw=rr.w;ch=rr.h;}}
  const c=mkCanvas(cw,ch);
  const prevOverride=state._renderElsOverride;
  const prevSpans=state._renderSpansOverride;
  state._renderElsOverride=sceneEls(scene);   // 이 장면 자신의 디자인 요소만 그린다 (선택 상자·세이프가드 없음)
  state._renderSpansOverride=(scene&&scene.spans&&typeof scene.spans==="object")?scene.spans:{};
  applyScene(scene);
  try{
    if(scene.type==="news")drawNews(c,true);
    else if(scene.type==="fun")drawFun(c,true);
    else if(scene.type==="scroll")drawScrollScene(c,now,{sceneId:scene.id,fields:scene.fields||{}});
    else drawThumb(c);
  }finally{state._renderElsOverride=prevOverride;state._renderSpansOverride=prevSpans;}
  return c;
}
function renderSceneFinal(scene,now){
  const c=mkCanvas(1920,1080),x=c.getContext("2d");
  const keep=snapshotAll();
  let base;
  try{base=renderSceneCanvas(scene,now);}finally{restoreAll(keep);}
  const L=sceneLayout(scene);
  x.save();x.translate(960+L.dx,540+L.dy);x.scale(L.scale,L.scale);
  x.drawImage(base,-960,-540,1920,1080);
  x.restore();
  return c;
}
async function exportScenes(each){
  if(!state.scenes.length){toast("내보낼 장면이 없습니다");return;}
  const fmt=$("sceneFmt").value,ext=fmt==="jpeg"?"jpg":fmt;
  const keep=Object.assign(snapshotAll(),{editing:state.editingScene});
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
    applyScene(keep.news);applyScene(keep.fun);applyScene(keep.thumb);applyScene(keep.scroll);
    state.editingScene=keep.editing;drawAll();renderScenes();drawCgPvw(true);
    setTimeout(()=>{$("sceneProg").style.display="none";},800);
  }
}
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
ensureSceneIds(state.scenes);sceneIdSeqInit();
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

/* ---------- 자막 불러오기 (파이널컷 프로 · 프리미어) ----------
   SRT/VTT/FCPXML/프리미어 XML의 자막을 페이지 목록 뒤에 이어 붙인다.
   글자와 시간만 가져오고, 모양은 지금 고른 뉴스/예능 템플릿을 쓴다.
   (모션 템플릿 .mogrt 등의 디자인 자체는 재현할 수 없다.) */
/* 제작: 템플릿을 불러와 새 페이지로 추가하고 바로 급한 수정 칸으로 */
function refreshTplPick(){
  const sel=$("tplPick");if(!sel||document.activeElement===sel)return;
  const keep=sel.value;sel.innerHTML="";
  const group=(label,items)=>{
    if(!items.length)return;
    const g=document.createElement("optgroup");g.label=label;
    for(const [value,name] of items){
      const o=document.createElement("option");o.value=value;o.textContent=name;g.appendChild(o);
    }
    sel.appendChild(g);
  };
  group("뉴스 템플릿",NEWS_TEMPLATES.map(t=>["news:"+t.id,t.name]));
  group("스크롤 템플릿",SCROLL_TEMPLATES.map(t=>["scroll:"+t.id,t.name]));
  group("예능 템플릿",FUN_TEMPLATES.map(t=>["fun:"+t.id,t.name]));
  group("내 뉴스 템플릿",loadStore("photoshop-news-templates",[])
    .map((t,i)=>["mynews:"+i,t.name]));
  group("내 예능 템플릿",loadStore("photoshop-fun-templates",[])
    .map((t,i)=>["myfun:"+i,t.name]));
  if(keep)sel.value=keep;
}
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
state.cgPreview=0;state.cgPgm=-1;state.cgRunning=false;state.cgCursor=0;state.quickLoaded=-1;
syncCgState(null);
$("sceneList").tabIndex=-1;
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
function composeBroadcastSafe(scene,now){
  try{return composeBroadcast(scene,now);}
  catch(err){state.cgLastError=String(err&&err.message||err);return null;}
}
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
state.logoFade=null;state.logoFadeSeq=0;state.logoPgmFadeSeq=0;
state.logoEditDirty=false;
state.logoTplEditKey=null;
state.logoTplDraft=null;
state.logoStyle=(function(){const s=loadStore("photoshop-logo-style",null);const o=(s&&typeof s==="object")?s:{};
  return {weatherLayout:(o.weatherLayout==="oneline"?"oneline":"ubc2col"),weatherRotateSec:Math.max(1,Math.min(60,Math.round(+o.weatherRotateSec||4)))};})();
function logoStyleSave(){saveStore("photoshop-logo-style",state.logoStyle||{});}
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
/* v1.6.20: 전환(크로스페이드) 시간 — 기본 0.45초(기존 동작과 동일) · 0초~3초 조절 · localStorage 저장 */
const LOGO_XFADE_KEY="photoshop-logo-xfade-sec";
state.logoCrossfadeSec=(function(){const v=loadStore(LOGO_XFADE_KEY,null);if(v==null||v==="")return 0.45;const n=+v;return isFinite(n)?Math.max(0,Math.min(3,Math.round(n*20)/20)):0.45;})();
function logoFadeMs(){const n=+state.logoCrossfadeSec;if(!isFinite(n))return 450;return Math.max(0,Math.min(3000,Math.round(n*1000)));}
function setLogoCrossfadeSec(v){
  const n=Math.max(0,Math.min(3,Math.round((+v||0)*20)/20));
  state.logoCrossfadeSec=n;saveStore(LOGO_XFADE_KEY,n);
  const el=$("logoCrossfadeSec");if(el&&document.activeElement!==el)el.value=String(n);
  return n;
}
/* v1.6.16: PGM 미리보기 페이드(로고 송출 OFF·개별 페이드 전환) 상태와 RAF 핸들 */
state.logoPgmFade=null;state.logoPgmFadeRaf=0;
/* v1.6.17: busy/toggling 잠금 방어 — 네트워크 요청이 응답 없이 멈춰 잠금이 굳어도
   잠금은 LOGO_LOCK_STALE_MS(8초)가 지나면 저절로 풀리고, LOGO 송출 OFF 는 잠금과 무관하게 우선 처리된다. */
const LOGO_LOCK_STALE_MS=8000;
function logoOutBusyFresh(){
  if(state.logoOut.busy&&Date.now()-(+state.logoOut.busyAt||0)>LOGO_LOCK_STALE_MS){state.logoOut.busy=false;state.logoOut.busyToken=0;}
  return !!state.logoOut.busy;
}
function logoOutTogglingFresh(){
  if(state.logoOut.toggling&&Date.now()-(+state.logoOut.togglingAt||0)>LOGO_LOCK_STALE_MS){state.logoOut.toggling=false;state.logoOut.togglingToken=0;}
  return !!state.logoOut.toggling;
}
function logoOutLocked(){return logoOutBusyFresh()||logoOutTogglingFresh();}
/* v1.6.18: 잠금 소유권 토큰 — 잠금을 잡을 때마다 증가하는 번호를 저장하고,
   finally 에서는 "내 토큰일 때만" 해제한다. 스테일 해제 뒤 새 작업이 잡은 잠금을
   먼저 멈춰 있던 요청의 finally 가 나중에 풀어버리는 충돌을 막는다. */
function logoOutNextLockToken(){state.logoOut.lockSeq=(+state.logoOut.lockSeq||0)+1;return state.logoOut.lockSeq;}
function logoOutMarkBusy(){state.logoOut.busy=true;state.logoOut.busyAt=Date.now();state.logoOut.busyToken=logoOutNextLockToken();return state.logoOut.busyToken;}
function logoOutReleaseBusy(token){if(token==null||state.logoOut.busyToken===token)state.logoOut.busy=false;}
function logoOutMarkToggling(){state.logoOut.toggling=true;state.logoOut.togglingAt=Date.now();state.logoOut.togglingToken=logoOutNextLockToken();return state.logoOut.togglingToken;}
function logoOutReleaseToggling(token){if(token==null||state.logoOut.togglingToken===token)state.logoOut.toggling=false;}
/* v1.6.18: 송출 세대 번호 — ON/OFF 가 바뀔 때마다 올라가고, 프레임 전송(logoOutPush)은 시작할 때.
   세대를 기억해 두었다가 응답이 돌아왔을 때 세대가 바뀌었으면 그 결과를 무시하고,
   OFF 중이었다면 늦게 도착한 프레임이 로고를 다시 띄우지 않도록 clear 를 한 번 더 보낸다. */
function logoOutBumpGeneration(){state.logoOut.generation=(+state.logoOut.generation||0)+1;return state.logoOut.generation;}
function overlaySettings(){
  return {clockOn:$("ovClockOn").checked,clockPos:$("ovClockPos").value,
    weatherOn:!!($("ovWeatherOn")&&$("ovWeatherOn").checked),
    weatherMode:($("ovWeatherMode")&&$("ovWeatherMode").value)||"rotate",
    weatherCity:($("ovWeatherCity")&&$("ovWeatherCity").value)||"ulsan",
    weatherPos:($("ovWeatherPos")&&$("ovWeatherPos").value)||"tl"};
}
function overlayRectsKey(){return "photoshop-overlay-rects";}
function saveOverlayRects(){saveStore(overlayRectsKey(),state.overlay.rects||{clock:null,weather:null});}
function clearOverlayRect(kind){
  if(!state.overlay.rects)state.overlay.rects={clock:null,weather:null};
  state.overlay.rects[kind]=null;saveOverlayRects();
}
function setOverlayRect(kind,r){
  if(!state.overlay.rects)state.overlay.rects={clock:null,weather:null};
  state.overlay.rects[kind]={x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.w),h:Math.round(r.h)};
  const sel=kind==="clock"?$("ovClockPos"):$("ovWeatherPos");
  if(sel&&[...sel.options].some(o=>o.value==="custom"))sel.value="custom";
  saveOverlayRects();
}
function getOverlayRect(kind,W,H){
  W=W||1920;H=H||1080;
  const R=state.overlay.rects&&state.overlay.rects[kind];
  if(R&&isFinite(R.x)&&isFinite(R.y)&&isFinite(R.w)&&isFinite(R.h))return R;
  const m=48;
  if(kind==="clock"){
    const w=300,h=120;
    let pos=$("ovClockPos").value;if(pos==="custom")pos="tr";
    return {x:pos.endsWith("l")?m:W-m-w,y:pos.startsWith("t")?40:H-m-h,w,h};
  }
  if(kind==="weather"){
    const lay=($("ovWeatherLayout")&&$("ovWeatherLayout").value)||"twoline";
    const base=(typeof weatherLayoutBase==="function")?weatherLayoutBase(lay):{w:420,h:120};
    const w=base.w,h=base.h;
    let pos=($("ovWeatherPos")&&$("ovWeatherPos").value)||"tl";if(pos==="custom")pos="tl";
    return {x:pos.endsWith("l")?m:W-m-w,y:pos.startsWith("t")?40:H-m-h,w,h};
  }
  return {x:m,y:40,w:300,h:120};
}
function saveOverlay(){
  saveStore("photoshop-overlay",Object.assign(overlaySettings(),(typeof clockDesign==="function")?clockDesign():{},
    (typeof weatherDesign==="function")?weatherDesign():{}));
  drawCgPvw(true);
  try{
    if(state.logoOut)logoOutInvalidate();
    if(typeof syncLogoOverlayRectInputs==="function")syncLogoOverlayRectInputs();
    if(typeof drawLogoStage==="function"&&isPageOn("logo"))drawLogoStage();
    if(typeof syncLogoToolButtons==="function")syncLogoToolButtons();
  }catch(e){}
}
function loadOverlay(){
  const s=loadStore("photoshop-overlay",null);
  if(s){
    $("ovClockOn").checked=!!s.clockOn;
    $("ovClockPos").value=s.clockPos||"tr";
    // v1.6.4 시계 디자인 설정 복원
    if($("ovClockFont")){
      if(!$("ovClockFont").options.length&&typeof fillFontSelect==="function")fillFontSelect("ovClockFont","Pretendard");
      if(s.clockFont||s.font)$("ovClockFont").value=s.clockFont||s.font;
    }
    if(s.size!=null&&$("ovClockSize"))$("ovClockSize").value=s.size;
    if(s.color&&$("ovClockColor"))$("ovClockColor").value=s.color;
    if(s.bg&&$("ovClockBg"))$("ovClockBg").value=s.bg;
    if(s.bgAlpha!=null&&$("ovClockBgAlpha")){$("ovClockBgAlpha").value=Math.round(s.bgAlpha*100);if($("ovClockBgAlphaVal"))$("ovClockBgAlphaVal").textContent=Math.round(s.bgAlpha*100)+"%";}
    if(s.radius!=null&&$("ovClockRadius"))$("ovClockRadius").value=s.radius;
    if(s.format&&$("ovClockFormat"))$("ovClockFormat").value=s.format;
    if(typeof s.showDate==="boolean"&&$("ovClockDate"))$("ovClockDate").checked=s.showDate;
    if(typeof s.border==="boolean"&&$("ovClockBorder"))$("ovClockBorder").checked=s.border;
    if(s.clockLayout&&$("ovClockLayout"))$("ovClockLayout").value=clockLayoutMode(s.clockLayout);
    if(typeof s.showWeekday==="boolean"&&$("ovClockWeekday"))$("ovClockWeekday").checked=s.showWeekday;
    if(s.dateSize!=null&&$("ovClockDateSize"))$("ovClockDateSize").value=Math.max(0,+s.dateSize||0);
    if(s.timeDx!=null&&$("ovClockTimeDx"))$("ovClockTimeDx").value=+s.timeDx||0;
    if(s.timeDy!=null&&$("ovClockTimeDy"))$("ovClockTimeDy").value=+s.timeDy||0;
    if(s.dateDx!=null&&$("ovClockDateDx"))$("ovClockDateDx").value=+s.dateDx||0;
    if(s.dateDy!=null&&$("ovClockDateDy"))$("ovClockDateDy").value=+s.dateDy||0;
    if(typeof s.weatherOn==="boolean"&&$("ovWeatherOn"))$("ovWeatherOn").checked=s.weatherOn;
    if(s.weatherMode&&$("ovWeatherMode"))$("ovWeatherMode").value=s.weatherMode;
    if(s.weatherCity&&$("ovWeatherCity"))$("ovWeatherCity").value=s.weatherCity;
    if($("ovWeatherPos")&&s.weatherPos)$("ovWeatherPos").value=s.weatherPos;
    if($("ovWeatherFont")&&s.weatherFont)$("ovWeatherFont").value=s.weatherFont;
    if(s.weatherSize!=null&&$("ovWeatherSize"))$("ovWeatherSize").value=s.weatherSize;
    if(s.weatherColor&&$("ovWeatherColor"))$("ovWeatherColor").value=s.weatherColor;
    if(s.weatherBg&&$("ovWeatherBg"))$("ovWeatherBg").value=s.weatherBg;
    if(s.weatherBgAlpha!=null&&$("ovWeatherBgAlpha"))$("ovWeatherBgAlpha").value=Math.round(s.weatherBgAlpha*100);
    if(s.weatherRadius!=null&&$("ovWeatherRadius"))$("ovWeatherRadius").value=s.weatherRadius;
    if(typeof s.weatherBorder==="boolean"&&$("ovWeatherBorder"))$("ovWeatherBorder").checked=s.weatherBorder;
    if(s.weatherLayout&&$("ovWeatherLayout"))$("ovWeatherLayout").value=weatherLayoutMode(s.weatherLayout);
  }else{
    $("ovClockOn").checked=false;
  }
  const r=loadStore(overlayRectsKey(),null);
  if(r&&typeof r==="object"){
    state.overlay.rects={clock:r.clock||null,weather:r.weather||null};
    if(state.overlay.rects.clock)$("ovClockPos").value="custom";
    if(state.overlay.rects.weather&&$("ovWeatherPos"))$("ovWeatherPos").value="custom";
  }
  syncLayerButtons();
}
async function syncNaverClock(announce){
  try{
    const t0=Date.now();
    const r=await fetch("/api/clock");
    const d=await r.json();
    if(!d.ok)throw new Error(d.error||"실패");
    const t1=Date.now();
    state.overlay.clockOffset=d.epoch_ms+(t1-t0)/2-t1;
    state.overlay.clockSource=d.source||"naver";state.overlay.clockSyncFailed=false;
    $("clockStatus").textContent="네이버 시계 연동 완료 · 차이 "+Math.round(state.overlay.clockOffset)+"ms";
    if(announce)toast("네이버 시계와 맞췄습니다");
  }catch(err){
    state.overlay.clockOffset=0;state.overlay.clockSource="pc";state.overlay.clockSyncFailed=true;
    $("clockStatus").textContent="⚠ 오프라인 — 네이버 연동 실패, 이 컴퓨터 시간으로 표시합니다";
    if(announce)toast("네이버 시계 연동 실패, 컴퓨터 시간으로 표시합니다");
  }
  updateOverlayDataStatusUI();
  drawCgPvw(true);
  try{if(typeof drawLogoStage==="function"&&isPageOn("logo"))drawLogoStage();}catch(e){}
}
["ovClockOn","ovClockPos"]
  .forEach(id=>$(id).addEventListener("input",()=>{
    if(id==="ovClockPos"&&$("ovClockPos").value!=="custom")clearOverlayRect("clock");
    if(id==="ovClockOn"&&$("ovClockOn").checked&&!state.overlay.clockSource)syncNaverClock(false);
    syncLayerButtons();saveOverlay();
    if(typeof updateAttrPanel==="function")updateAttrPanel();
  }));
function syncLayerButtons(){
  const ck=$("btnLayerClock"),wt=$("btnLayerWeather");
  if(ck){const on=$("ovClockOn").checked;ck.classList.toggle("on",on);ck.setAttribute("aria-pressed",on?"true":"false");}
  if(wt){const on=!!($("ovWeatherOn")&&$("ovWeatherOn").checked);wt.classList.toggle("on",on);wt.setAttribute("aria-pressed",on?"true":"false");}
  try{updateOverlayDataStatusUI();}catch(e){}
}
function toggleLayer(kind){
  const box=kind==="clock"?$("ovClockOn"):kind==="weather"?$("ovWeatherOn"):null;
  if(!box)return;
  const on=!box.checked;box.checked=on;
  const kn=shortcutDisplay(kind);
  if(kind==="clock"){
    if(on&&!state.overlay.clockSource)syncNaverClock(false);
    toast(on?"["+kn+"] 시계 레이어 ON AIR — 로고송출(PVW/PGM·LOGO_OUT)에 합성됩니다":"["+kn+"] 시계 레이어 꺼짐");
  }else if(kind==="weather"){
    if(on&&typeof ensureWeatherLoaded==="function")ensureWeatherLoaded(false);
    if(on&&typeof weatherDesign==="function"&&$("ovWeatherFont")&&!$("ovWeatherFont").options.length)fillFontSelect("ovWeatherFont","Pretendard");
    const rs=(state.logoStyle&&state.logoStyle.weatherRotateSec)||4;
    toast(on?"["+kn+"] 날씨 레이어 ON AIR — "+rs+"초마다 주요 도시 순환 · 로고송출에 합성":"["+kn+"] 날씨 레이어 꺼짐");
  }
  syncLayerButtons();saveOverlay();
  if(typeof updateAttrPanel==="function")updateAttrPanel();
}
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
function composeBroadcast(scene,now){
  const c=mkCanvas(1920,1080),x=c.getContext("2d");
  const t=now==null?Date.now():now;   // 라이브 스크롤·시계는 지금 시각으로 그린다
  if(scene)x.drawImage(renderSceneFinal(scene,t),0,0);
  drawBroadcastOverlay(x,1920,1080,t);
  return c;
}
loadOverlay();
function isPageOn(name){const p=$("page-"+name);return !!(p&&p.classList.contains("on"));}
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
  const s=overlaySettings();
  const pg=state.cgRunning?pgmScene():null;
  const sceneGif=sc=>!!(sc&&sc.fields&&isGifSrc(sc.fields.nLogoImg));
  const wOn=!!(s.weatherOn||($("ovWeatherOn")&&$("ovWeatherOn").checked));
  const animated=sc=>!!sc&&(sc.type==="scroll"||sceneGif(sc)||(typeof isVideoSrc==="function"&&sc.fields&&isVideoSrc(sc.fields.nLogoImg)));
  /* v1.6.14: 시계·날씨는 방송송출 PGM에서 빠졌다 — 자막·스크롤 GIF/영상만 프레임 갱신 */
  const anyAnimated=animated(pg);
  /* v1.6.21: 스크롤 '재생 N/N회차' 표시는 켜지는데 PVW/PGM 미리보기가 멈춰 있던 문제.
     종전엔 송출(state.cgRunning)이 켜져 있거나 PVW 장면이 움직이는 장면일 때만 미리보기를 다시 그려서,
     송출 꺼짐 상태에서 PGM에 스크롤을 TAKE하고 ▶스크롤 재생을 누르면(PVW는 다음 장면)
     오프셋 0(오른쪽 바깥)에서 멈춘 프레임만 보였다. 스크롤 시퀀스가 대기·재생 중이거나
     PGM에 움직이는 장면(스크롤·GIF·영상)이 있으면 송출 상태와 무관하게 미리보기를 갱신한다. */
  const scrollSeqNow=state.scrollSeq||{};
  const scrollSeqActive=!!(scrollSeqNow.sceneId&&(scrollSeqNow.phase==="lead"||scrollSeqNow.phase==="playing")&&
    state.scenes.some(sc=>sc&&sc.id===scrollSeqNow.sceneId));
  const pgmAnim=animated(pgmScene());
  // 1) 보이는 방송송출 화면의 PVW/PGM 미리보기만 그린다
  if(!hidden&&isPageOn("broadcast")){
    const pv=pvwScene();
    if(anyAnimated||animated(pv)||scrollSeqActive||pgmAnim)drawCgPvw(true);
  }
  // 2) 송출 중이면 PGM 애니메이션 프레임을 송출로 갱신 (TAKE·페이드 중에는 대기)
  if(anyAnimated&&pg&&!state.cgSending&&!state.cgBusy&&performance.now()>=state.cgFadeUntil){
    let frame=null;
    try{frame=composeBroadcast(pg);}catch(err){state.cgLastError=String(err&&err.message||err);frame=null;}
    if(frame){
      state.cgSending=true;
      sendCgFrame(frame,0).then(d=>{if(d)cgStatusText(d);})
        .catch(err=>{state.cgLastError=String(err&&err.message||err);})
        .finally(()=>{state.cgSending=false;});
    }
  }
  // 3) v1.6.11: 로고송출은 완전 별도 파이프라인 — 실행 중이면 로고 전용 프레임을 /api/logo-out/frame 으로 보낸다
  if(state.logoOut.running&&!state.logoOut.sending&&typeof logoOutTick==="function"){
    try{logoOutTick();}catch(err){state.logoOut.lastError=String(err&&err.message||err);}
  }
},50);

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
function drawCgPgm(){
  const cv=$("cvCgPgm");if(!cv)return;
  const scene=pgmScene();
  const x=cv.getContext("2d");
  if(cv.width!==1920)cv.width=1920;if(cv.height!==1080)cv.height=1080;
  // v1.6.4: PGM 도 매 프레임 clearRect + 검정 배경으로 완전히 새로 그린다 (잔상·중복 표시 0)
  drawStudioBg(x);
  if(!scene){
    state.cgPgmLast=null;
    x.fillStyle="#6d7f95";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";x.textBaseline="middle";
    x.fillText("PGM 없음 — TAKE를 누르면 여기로 나갑니다",960,540);
    try{drawBroadcastOverlay(x,1920,1080);}catch(err){state.cgLastError=String(err&&err.message||err);}
    try{drawPvwSelection(x,null);}catch(err){}
    try{drawElementSelection(x,[],sceneLayout(null),1920,1080);}catch(err){}
    drawSafeAreaGuide(x,1920,1080);
    return;
  }
  // v1.6.3: 합성 중 예외가 나도 PGM 화면을 비우지 않는다 — 마지막 정상 프레임 유지
  const frame=composeBroadcastSafe(scene);
  if(frame){
    state.cgPgmLast=frame;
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
function drawCgPvw(light){
  const scene=pvwScene(),cv=$("cvCgPvw");if(!cv)return;
  const x=cv.getContext("2d");
  if(cv.width!==1920)cv.width=1920;if(cv.height!==1080)cv.height=1080;
  drawStudioBg(x);
  if(!scene){
    state.cgPvwLast=null;
    x.fillStyle="#6d7f95";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";x.textBaseline="middle";
    x.fillText("뉴스자막·예능자막 탭에서 템플릿을 고르고 [방송송출 목록에 추가]하세요",960,540);
  }else{
    const frame=composeBroadcastSafe(scene);
    if(frame){state.cgPvwLast=frame;x.drawImage(frame,0,0);}
    else if(state.cgPvwLast)x.drawImage(state.cgPvwLast,0,0);
  }
  try{drawPvwSelection(x,scene);}catch(err){state.cgLastError=String(err&&err.message||err);}
  try{drawElementSelection(x,scene?sceneEls(scene):[],sceneLayout(scene),1920,1080);}catch(err){}
  drawSafeAreaGuide(x,1920,1080);
  drawCgPgm();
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
      if(pg){try{sendCgFrame(composeBroadcast(pg),0).then(cgStatusText).catch(()=>{});}catch(err){state.cgLastError=String(err&&err.message||err);}}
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
(function cgCanvasPointers(){
  attachCgPointer($("cvCgPvw"),"pvw");
  attachCgPointer($("cvCgPgm"),"pgm");
})();
/* v1.6.18: 서버가 응답 없이 멈춰도 요청이 영구 대기하지 않도록 AbortController 타임아웃을 건다.
   기본 8초, OFF 경로(/api/logo-out/clear·stop)는 3초로 더 짧게 기다리고 타임아웃 시 {ok:false,error:"timeout"}. */
const CG_POST_TIMEOUT_MS=8000;
const CG_POST_SHORT_TIMEOUT_MS=3000;
const CG_POST_SHORT_PATHS={"/api/logo-out/clear":1,"/api/logo-out/stop":1};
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
/* 프레임·비우기 요청 순번 — 서버는 같은 화면(client)의 지난 순번을 버린다 */
const FRAME_CLIENT="c"+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
let frameSeq=0;
function frameHeaders(){return {"Content-Type":"application/octet-stream","X-Frame-Client":FRAME_CLIENT,"X-Frame-Seq":String(++frameSeq)};}
async function cgPost(path,body,timeoutMs){
  if(/\/clear$/.test(path))body=Object.assign({},body,{client:FRAME_CLIENT,seq:++frameSeq});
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
    pill.innerHTML=d.running?"DeckLink <b>ON AIR</b>":"DeckLink <b>OFF</b>";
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
function saveCgSettings(){
  saveStore("photoshop-cg",{ffmpeg:$("cgFfmpeg").value,fill:$("cgFill").value,
    key:$("cgKey").value,format:$("cgFormat").value,shaped:$("cgShaped").value,
    invert:$("cgInvert").checked,fade:$("cgFade").value});
}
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
async function sendCgFrame(canvas,fade){
  const full=mkCanvas(1920,1080),x=full.getContext("2d",{willReadFrequently:true});
  x.drawImage(canvas,0,0,1920,1080);
  const img=x.getImageData(0,0,1920,1080);
  const r=await fetch("/api/cg/frame?fade="+fade,{method:"POST",
    headers:frameHeaders(),body:img.data.buffer});
  return r.json();
}
/* v1.6.3 단일 전환 제어: 수동 TAKE·자동 TAKE·행 버튼 TAKE 모두 cgTake() 하나의
   잠금(transition lock) 경로를 타서 진행 중 중복 요청이 겹치지 않는다.
   예외가 나도 finally에서 반드시 잠금을 풀고, PGM은 마지막 정상 상태를 유지한다. */
let cgTakeSeq=0;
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
      try{d=await sendCgFrame(c,+$("cgFade").value);}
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
  }
}
$("btnCgTake").addEventListener("click",()=>{cgTake();});
$("btnCgStandby").addEventListener("click",()=>standbyScene(state.cgCursor||0,true));
$("btnCgNext").addEventListener("click",()=>{
  if(!state.scenes.length||state.cgBusy)return;
  if(state.cgPgm>=0&&state.cgPreview<=state.cgPgm)
    setCgPreview((state.cgPgm+1)%state.scenes.length);
  renderScenes();drawCgPvw();cgTake();
});
$("btnCgClear").addEventListener("click",async()=>{
  let d=null;
  try{d=await cgPost("/api/cg/clear",{fade:+$("cgFade").value});}
  catch(err){state.cgLastError=String(err&&err.message||err);}
  state.cgPgm=-1;state.cgPgmId=null;state.cgPgmHeld=null;state.cgPgmLast=null;
  if(typeof scrollSeqReset==="function")scrollSeqReset();
  renderScenes();drawCgPvw();if(d)cgStatusText(d);toast("화면을 비웠습니다 (투명)");
});
/* v1.6.7: [⏹ 전체 비우기] — 이 탭(방송송출)의 자막 + F7 시계 + F8 날씨 + 스크롤을 한 번에 끄고 투명(검은) 화면
   v1.6.11: 로고송출은 별도 파이프라인이라 이 비우기가 건드리지 않는다 (🏷️ 로고송출 탭에서 따로 끈다). */
async function clearAllOutput(){
  /* v1.6.8: 버튼/Alt+Esc/Ctrl+Shift+X를 누르면 화면·레이어를 즉시 끄고 DeckLink 송출에도 비우기 신호를 보낸다 */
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
  toast("⏹ 전체 비우기 — 자막·시계·날씨·스크롤을 모두 끄고 화면을 비웠습니다 (Alt+Esc · Ctrl+Shift+X)");
  let d=null;
  try{d=await clearReq;pushed=!!d;}catch(e){}
  return {ok:true,pushed,clock:false,weather:false,scroll:"idle",pgm:null};
}
$("btnCgClearAll").addEventListener("click",()=>{clearAllOutput();});
/* 자막송출 키: ↑↓ 선택 · 엔터 = 스탠바이만 · 스페이스바 = TAKE 송출
   v1.6.3: 글자를 입력하는 칸(input·textarea·select·contentEditable)에 포커스가 있으면
   Enter·Space·Esc 같은 일반 키 단축키는 가로채지 않는다 (본문 입력 방해 금지).
   F7·F8 같은 펑션키 전역 토글만 별도 캡처 핸들러에서 동작한다. */
function isTextEntryTarget(t){
  if(!t)return false;
  const tag=(t.tagName||"").toLowerCase();
  return ["input","textarea","select"].includes(tag)||t.isContentEditable===true||!!(t.closest&&t.closest("[contenteditable='true'],[contenteditable='']"));
}
document.addEventListener("keydown",e=>{
  if(!$("page-broadcast").classList.contains("on"))return;
  if(e.isComposing||e.defaultPrevented)return;
  if(isTextEntryTarget(e.target))return;   // 입력칸 포커스 중에는 아무것도 가로채지 않음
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
$("autoTakeSec").addEventListener("change",()=>{
  state.lastTakeAt=Date.now();
  toast(+$("autoTakeSec").value
    ?"송출 중 "+$("autoTakeSec").value+"초마다 다음 페이지로 자동 TAKE합니다"
    :"자동 넘김을 껐습니다");
});
setInterval(autoTakeTick,500);
renderCgScenes();


/* =====================================================================
   v1.6.1/v1.6.2 제작 탭(뉴스자막·예능자막·↔ 스크롤) · 방송송출 Attributes
   ===================================================================== */
function attrMode(){
  if(state.sel==="clock")return "clock";
  if(state.sel==="weather")return "weather";
  const scene=state.scenes[state.cgCursor||0];
  return scene?scene.type:"none";
}
function setAttrVal(id,v){
  const el=$(id);if(!el||el===document.activeElement)return;
  if(el.tagName==="SELECT"){
    if([...el.options].some(o=>o.value===String(v)))el.value=String(v);
  }else el.value=v;
}
function markToggle(id,on){const b=$(id);if(b)b.classList.toggle("on",!!on);}
function attrColorField(mode,target){
  const T=STYLE_FIELDS[mode];if(!T)return null;
  if(target==="fill")return T.fill;
  if(target==="line")return T.line;
  if(target==="accent")return T.accent||null;
  return null;
}
function updateAttrColorPicker(mode,f){
  const fld=attrColorField(mode,state.attrColorTarget);
  const col=fld&&f?f[fld]:null;
  const pick=$("attrPickColor");
  if(col&&/^#[0-9a-fA-F]{6}$/.test(col)&&pick&&document.activeElement!==pick)pick.value=col;
  document.querySelectorAll("#attrPalette button").forEach(b=>b.classList.toggle("on",!!(col&&String(b.dataset.c).toLowerCase()===String(col).toLowerCase())));
}
function renderAttrPalette(){
  const box=$("attrPalette");if(!box)return;
  box.innerHTML="";
  for(const [hex,name] of ATTR_PALETTE){
    const b=document.createElement("button");b.type="button";b.dataset.c=hex;b.style.background=hex;
    b.title=name+" "+hex+" — 클릭하면 바로 적용";b.setAttribute("aria-label",name);
    box.appendChild(b);
  }
}
function applyAttrColor(hex){
  const mode=attrMode(),i=state.cgCursor||0,scene=state.scenes[i];
  const fld=attrColorField(mode,state.attrColorTarget);
  if(!scene||!fld){toast("색을 바꿀 자막을 먼저 선택하세요");return;}
  updateSceneField(i,fld,hex);
  updateAttrPanel();
  toast((state.attrColorTarget==="fill"?"글자색":state.attrColorTarget==="line"?"테두리색":"배경·강조색")+" 적용 — "+hex);
}
function updateAttrPanel(){
  const block=$("attrBlock");if(!block)return;
  const mode=attrMode();
  block.dataset.mode=mode;
  block.querySelectorAll("[data-modes]").forEach(el=>{
    el.style.display=el.dataset.modes.split(" ").includes(mode)?"":"none";
  });
  const scene=state.scenes[state.cgCursor||0];
  const hint=$("attrHint"),reset=$("btnAttrReset");
  updateCenterSel();
  const targets=ATTR_COLOR_TARGETS[mode]||[];
  if(!targets.includes(state.attrColorTarget))state.attrColorTarget=targets[0]||"fill";
  document.querySelectorAll("#attrColorRow .ctgt").forEach(b=>{
    b.style.display=targets.includes(b.dataset.target)?"":"none";
    b.classList.toggle("on",b.dataset.target===state.attrColorTarget);
  });
  if(state.sel==="cg"&&!scene){
    ["attrX","attrY","attrScale"].forEach(id=>{const el=$(id);if(el){el.value="";el.disabled=true;}});
    if(hint)hint.textContent="페이지가 없습니다 — 뉴스자막·예능자막·스크롤 탭에서 [새 페이지로 목록 추가]를 쓰세요.";
    if(reset)reset.disabled=true;
    ["btnAttrBold","btnAttrItalic","btnAttrShadow"].forEach(id=>markToggle(id,false));
    updateAttrColorPicker(mode,{});
    return;
  }
  ["attrX","attrY","attrScale","attrW","attrH","attrSize","attrStrokeW","attrFill","attrLine","attrSpacing","attrAlign","attrFont","attrPickColor"].forEach(id=>{const el=$(id);if(el)el.disabled=false;});
  if(reset)reset.disabled=false;
  if(mode==="clock"||mode==="weather"){
    const r=getOverlayRect(state.sel,1920,1080);
    setAttrVal("attrX",Math.round(r.x));setAttrVal("attrY",Math.round(r.y));
    setAttrVal("attrW",Math.round(r.w));setAttrVal("attrH",Math.round(r.h));
    if(hint)hint.textContent=(mode==="clock"?"["+shortcutDisplay("clock")+"] 시계":"["+shortcutDisplay("weather")+"] 날씨")+" — PVW에서 끌어 이동, 모서리를 끌어 크기 조절";
    updateAttrColorPicker(mode,{});
    return;
  }
  const L=sceneLayout(scene);
  setAttrVal("attrX",Math.round(L.dx));setAttrVal("attrY",Math.round(L.dy));setAttrVal("attrScale",Math.round(L.scale*100));
  const f=scene.fields||{};
  const T=STYLE_FIELDS[mode]||STYLE_FIELDS.news;
  markToggle("btnAttrBold",f[T.bold]);markToggle("btnAttrItalic",f[T.italic]);markToggle("btnAttrShadow",f[T.shadow]);
  if(mode==="news"||mode==="fun"||mode==="thumb"){
    setAttrVal("attrFont",f[T.font]||(mode==="fun"?"Black Han Sans":"Pretendard"));
    setAttrVal("attrSize",+f[T.size]||(mode==="fun"?150:mode==="thumb"?150:64));
    const fillc=/^#[0-9a-fA-F]{6}$/.test(f[T.fill]||"")?f[T.fill]:(mode==="news"?"#0d2658":"#ffffff");
    setAttrVal("attrFill",fillc);
    const linec=/^#[0-9a-fA-F]{6}$/.test(f[T.line]||"")?f[T.line]:"#101c30";
    setAttrVal("attrLine",linec);
    setAttrVal("attrStrokeW",+f[T.stroke]||0);
    setAttrVal("attrSpacing",+f[T.spacing]||0);
    setAttrVal("attrAlign",f[T.align]||(mode==="fun"?"center":"left"));
    if(hint)hint.textContent="B·I·테두리·그림자·자간·정렬 · PVW 끌어 이동, 모서리 크기 조절";
  }else if(mode==="scroll"){
    setAttrVal("scSpeed",+f.scSpeed||5);
    setAttrVal("scDir",f.scDir||"left");
    setAttrVal("scSize",+f.scSize||56);
    setAttrVal("scBg",/^#[0-9a-fA-F]{6}$/.test(f.scBg||"")?f.scBg:"#0a1a33");
    setAttrVal("scColor",/^#[0-9a-fA-F]{6}$/.test(f.scColor||"")?f.scColor:"#ffffff");
    setAttrVal("attrSpacing",+f.scSpacing||0);
    setAttrVal("attrAlign",f.scAlign||"left");
    if(hint)hint.textContent="스크롤 페이지 — 문구·라벨은 급한 수정, 스타일·속도·색은 여기서 즉시 반영";
  }
  updateAttrColorPicker(mode,f);
}
let attrPersistTimer=null;
function updateSceneField(i,field,value,opts){
  const scene=state.scenes[i];if(!scene)return;
  scene.fields=scene.fields||{};scene.fields[field]=value;
  const main=$(field);
  if(main){
    if(main.type==="checkbox")main.checked=!!value;
    else if(main.value!==String(value))main.value=value;
  }
  const q=$("q-"+field);
  if(q&&document.activeElement!==q){if(q.type==="checkbox")q.checked=!!value;else q.value=value;}
  persistScenes();
  if(opts&&opts.noRedraw)return;
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  if(typeof syncProdValLabels==="function"&&(field==="scSize"||field==="scSpeed"||field==="scDir"))syncProdValLabels();
  drawCgPvw(true);
  if(typeof updateAttrPanel==="function"&&noteAttrFromField(field))updateAttrPanel();
  if(opts&&opts.render)renderScenes();
  clearTimeout(attrPersistTimer);
  attrPersistTimer=setTimeout(()=>{
    const sc=state.scenes[i];
    if(state.cgRunning&&sc&&sceneIsPgm(sc)&&sc.type!=="scroll"&&!state.cgBusy&&performance.now()>=state.cgFadeUntil){
      try{sendCgFrame(composeBroadcast(sc),0).then(cgStatusText).catch(()=>{});}
      catch(err){state.cgLastError=String(err&&err.message||err);}
    }
    if(typeof renderScenes==="function")renderScenes();
  },200);
}
function noteAttrFromField(field){
  // attr panel 입력칸에서 온 변경은 updateAttrPanel이 커서 기준 장면으로 다시 채우므로,
  // 포커스가 없는 다른 필드를 덮지 않도록 가벼운 갱신만 한다.
  return false;
}
function bindAttrInputs(){
  const idx=()=>state.cgCursor||0;
  ["attrX","attrY","attrW","attrH","attrScale"].forEach(id=>{
    const el=$(id);if(!el)return;
    el.addEventListener("input",()=>{
      const i=idx(),scene=state.scenes[i];
      const v=parseFloat(el.value);if(!isFinite(v))return;
      if(state.sel==="clock"||state.sel==="weather"){
        const cur=getOverlayRect(state.sel,1920,1080);
        const nr={x:cur.x,y:cur.y,w:cur.w,h:cur.h};
        if(id==="attrX")nr.x=v;else if(id==="attrY")nr.y=v;
        else if(id==="attrW")nr.w=Math.max(20,v);else if(id==="attrH")nr.h=Math.max(10,v);
        setOverlayRect(state.sel,nr);
      }else if(scene){
        if(id==="attrX")setSceneLayout(scene,{dx:v});
        else if(id==="attrY")setSceneLayout(scene,{dy:v});
        else if(id==="attrScale")setSceneLayout(scene,{scale:Math.max(0.3,Math.min(2.5,v/100))});
        persistScenes();
      }
      drawCgPvw(true);
      clearTimeout(attrPersistTimer);attrPersistTimer=setTimeout(()=>{if(typeof renderScenes==="function")renderScenes();},220);
    });
  });
  const FIELD_MAP={attrFont:"font",attrSize:"size",attrFill:"fill",attrLine:"line",attrStrokeW:"stroke",attrSpacing:"spacing",attrAlign:"align"};
  Object.keys(FIELD_MAP).forEach(id=>{
    const el=$(id);if(!el)return;
    el.addEventListener("input",()=>{
      const i=idx(),scene=state.scenes[i];if(!scene)return;
      const T=STYLE_FIELDS[scene.type];if(!T)return;
      const fld=T[FIELD_MAP[id]];if(!fld)return;
      updateSceneField(i,fld,el.value);
      updateAttrPanel();
    });
  });
  [["btnAttrBold","bold"],["btnAttrItalic","italic"],["btnAttrShadow","shadow"]].forEach(([id,key])=>{
    const b=$(id);if(!b)return;
    b.addEventListener("click",()=>{
      const mode=attrMode(),i=idx(),scene=state.scenes[i];
      if(state.sel==="clock"||state.sel==="weather"){toast("자막을 먼저 선택하세요");return;}
      const T=STYLE_FIELDS[mode];if(!T||!scene)return;
      const fld=T[key];if(!fld)return;
      const cur=!!(scene.fields&&scene.fields[fld]);
      updateSceneField(i,fld,!cur);
      updateAttrPanel();
      toast((key==="bold"?"B 진하게":key==="italic"?"I 기울임":"그림자")+(cur?" 끔":" 켬"));
    });
  });
  const crow=$("attrColorRow");
  if(crow){
    crow.addEventListener("click",e=>{
      const b=e.target.closest("button[data-target]");if(b){state.attrColorTarget=b.dataset.target;updateAttrPanel();}
      const sw=e.target.closest("#attrPalette button[data-c]");
      if(sw)applyAttrColor(sw.dataset.c);
    });
  }
  const pick=$("attrPickColor");
  if(pick)pick.addEventListener("input",()=>applyAttrColor(pick.value));
  [["scSpeed","scSpeed"],["scDir","scDir"],["scSize","scSize"],["scBg","scBg"],["scColor","scColor"],["attrSpacing","scSpacing"],["attrAlign","scAlign"]].forEach(([id,field])=>{
    const el=$(id);if(!el)return;
    el.addEventListener("input",()=>{
      const i=idx(),scene=state.scenes[i];if(!scene||scene.type!=="scroll")return;
      updateSceneField(i,field,el.value);
      updateAttrPanel();
    });
  });
  const resetBtn=$("btnAttrReset");
  if(resetBtn)resetBtn.addEventListener("click",()=>{
    if(state.sel==="clock"||state.sel==="weather"){
      clearOverlayRect(state.sel);
      if(state.sel==="clock")$("ovClockPos").value="tr";else if($("ovWeatherPos"))$("ovWeatherPos").value="tl";
      saveOverlay();updateAttrPanel();toast("기본 위치로 되돌렸습니다");
    }else{
      const i=idx(),scene=state.scenes[i];if(!scene)return;
      setSceneLayout(scene,{dx:0,dy:0,scale:1});persistScenes();updateAttrPanel();drawCgPvw(true);renderScenes();
      toast("위치·크기를 초기화했습니다");
    }
  });
}

/* ---------- v1.6.1/v1.6.2 제작 탭: 템플릿 · 모양 · 컬러 · 내 템플릿(1열 버튼) ---------- */
const PALETTE=[["#0d2658","짙은 남색"],["#0b4ea2","파랑"],["#d92d20","빨강"],["#12805c","초록"],["#f5b301","노랑"],["#101820","검정"],["#ffffff","흰색"],["#f26522","주황"]];
const SHAPE_PRESETS=[["lower","하단 제목바"],["sync","싱크자막"],["breaking","속보 바"],["name","이름자막"],["info","정보 박스"],["tornado","기본 하단바"]];
const PROD_SCROLL_MAP={nsLabel:"scLabel",nsAccent:"scAccent",nsText:"ovTickerText",nsSpeed:"scSpeed",nsDir:"scDir",nsBg:"scBg",nsColor:"scColor",nsSize:"scSize",scRepeat:"scRepeat"};
function selectQuickField(id){const q=$(id);if(q){q.focus();if(q.select)q.select();}}
function prodScrollPreview(){
  const g=id=>{const e=$(id);return e?e.value:"";};
  const c=id=>{const e=$(id);return !!(e&&e.checked);};
  return {label:g("nsLabel"),accent:g("nsAccent"),text:g("nsText"),speed:+g("nsSpeed")||5,dir:g("nsDir")||"left",
    bg:g("nsBg")||"#0a1a33",color:g("nsColor")||"#ffffff",size:+g("nsSize")||56,font:g("scFont")||"Pretendard",
    bold:c("scBold"),italic:c("scItalic"),shadow:c("scShadow"),line:g("scLine")||"#101820",stroke:+g("scStroke")||0,
    spacing:+g("scSpacing")||0,align:g("scAlign")||"left"};
}
function drawScrollPreview(){
  const cv=$("cvScroll");if(!cv)return;
  drawScrollScene(cv,Date.now(),{fields:prodScrollPreview(),preview:true});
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
}
function syncProdValLabels(){
  const p=[["nSize","nSizeVal",""],["fSize","fSizeVal",""],["fStroke","fStrokeVal",""],["fX","fXVal","%"],
    ["fY","fYVal","%"],["fRot","fRotVal","°"],["nsSpeed","nsSpeedVal",""],["nsSize","nsSizeVal",""]];
  for(const [id,lid,suf] of p){const el=$(id),lb=$(lid);if(el&&lb)lb.textContent=el.value+(suf||"");}
}
function markScrollTplButtons(current){
  document.querySelectorAll("#newsScrollTpl button").forEach(b=>b.classList.toggle("on",b.dataset.tpl===current));
}
function selectScrollTemplate(t){
  t=t||SCROLL_TEMPLATES[0];
  state.scrollTpl=t.id;
  prodScrollFill(scrollFieldsFromTemplate(t));
  syncProdValLabels();
  markScrollTplButtons(t.id);
  drawScrollPreview();drawCgPvw(true);
  toast("스크롤 템플릿 '"+t.name+"' — 문구·스타일·속도를 고치고 [새 페이지로 목록 추가]를 누르세요");
}
function markShapePreset(){
  const cur=$("nShape")?$("nShape").value:"";
  document.querySelectorAll("#newsShapePresets button").forEach(b=>b.classList.toggle("on",b.dataset.shape===cur));
}
function applyShapePreset(shape){
  if(!$("nShape"))return;
  $("nShape").value=shape;
  const t=NEWS_TEMPLATES.find(x=>x.shape===shape);
  if(t){applyNewsTemplate(t);return;}
  $("nShape").dispatchEvent(new Event("input"));
  markShapePreset();
  const nm=(SHAPE_PRESETS.find(s=>s[0]===shape)||[,""])[1];
  toast("자막 모양 프리셋 — "+nm);
}
function applyPaletteColor(hex){
  if(!$("nAccent"))return;
  $("nAccent").value=hex;$("nAccent").dispatchEvent(new Event("input"));
  toast("컬러 팔레트 적용 — "+hex);
}
function renderProdTemplates(){
  renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
  renderTplButtons("funTpl",FUN_TEMPLATES,state.funTpl);
  const sb=$("newsScrollTpl");
  if(sb){sb.innerHTML="";SCROLL_TEMPLATES.forEach(t=>{
    const b=document.createElement("button");b.type="button";b.dataset.tpl=t.id;b.className="scroll";
    b.textContent="↔ "+t.name;b.title=t.name+" — 누르면 스크롤 띠자막 편집기로 불러옵니다";
    b.addEventListener("click",()=>selectScrollTemplate(t));sb.appendChild(b);});}
  const sp=$("newsShapePresets");
  if(sp){sp.innerHTML="";SHAPE_PRESETS.forEach(([v,n])=>{
    const b=document.createElement("button");b.type="button";b.dataset.shape=v;b.textContent=n;
    b.title="뉴스 자막 모양을 '"+n+"'(으)로";b.classList.toggle("on",$("nShape")&&$("nShape").value===v);
    b.addEventListener("click",()=>applyShapePreset(v));sp.appendChild(b);});}
  const pal=$("newsPalette");
  if(pal){pal.innerHTML="";PALETTE.forEach(([hex,name])=>{
    const b=document.createElement("button");b.type="button";b.style.background=hex;b.title=name+" "+hex;
    b.addEventListener("click",()=>applyPaletteColor(hex));pal.appendChild(b);});}
  renderProdMyTemplates();
  markScrollTplButtons(state.scrollTpl);
}
function renderProdMyTemplates(){
  for(const kind of ["news","fun"]){
    const box=$(kind==="news"?"newsMyTplBtns":"funMyTplBtns");if(!box)continue;
    box.innerHTML="";
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    if(!list.length){
      const e=document.createElement("div");e.className="tpl-empty";
      e.textContent="저장한 내 템플릿이 없습니다 — 위에서 이름을 정해 [저장]하면 여기에 1열 버튼으로 쌓입니다.";
      box.appendChild(e);continue;
    }
    list.forEach((t,idx)=>{
      const row=document.createElement("div");row.className="mytpl-row";
      const use=document.createElement("button");use.type="button";use.className="mytpl-use";
      use.textContent=(t.converted?"⟳ ":"")+(t.name||"내 템플릿");
      if(t.converted)use.classList.add("conv");
      use.title=(t.converted?"변환 템플릿 · ":"내 템플릿 · ")+(t.name||"")+" — 누르면 바로 적용됩니다";
      use.addEventListener("click",()=>loadMyTemplateToEditor(kind,t));
      const del=document.createElement("button");del.type="button";del.className="mytpl-del";del.textContent="×";
      del.title="이 내 템플릿 삭제";
      del.addEventListener("click",e=>{
        e.stopPropagation();
        const l=loadStore("photoshop-"+kind+"-templates",[]);
        if(!l[idx])return;l.splice(idx,1);saveStore("photoshop-"+kind+"-templates",l);
        refreshMyTpl(kind);renderProdMyTemplates();toast("내 템플릿을 지웠습니다: "+(t.name||""));
      });
      row.append(use,del);box.appendChild(row);
    });
  }
}
function loadMyTemplateToEditor(kind,t){
  if(!t)return;
  state.editingScene=-1;state.quickLoaded=-1;
  if(kind==="news"){
    state.newsTpl=(t.tpl&&NEWS_TEMPLATES.some(x=>x.id===t.tpl))?t.tpl:"lower";
    renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
    const fields=Object.assign({},NEWS_DEFAULTS,{nTitle:t.name||"제목을 입력하세요"},t.fields||{});
    applyFields(fields);
    if(fields.nBg)loadBgImage(fields.nBg);
    if(fields.nLogoImg){gifState(fields.nLogoImg);drawBitmapOrImage(mkCanvas(4,4).getContext("2d"),fields.nLogoImg,0,0,1,1);}
    updateNewsLogoPreview();
  }else{
    state.funTpl=t.tpl||"runningman";renderTplButtons("funTpl",FUN_TEMPLATES,state.funTpl);
    if(typeof renderFunPack==="function")renderFunPack(state.funTpl);
    const fields=Object.assign({},FUN_DEFAULTS,{fText:t.name||"자막"},t.fields||{});
    applyFields(fields);
    if(fields.fBg)loadBgImage(fields.fBg);
  }
  syncProdValLabels();markShapePreset();syncProdStyleButtons();drawAll();drawCgPvw(true);renderProdLists();
  toast("템플릿 '"+(t.name||"").trim()+"'을 바로 적용했습니다 — 글자만 바꿔 [새 페이지로 목록 추가]");
}

/* ---------- v1.6.1/v1.6.2 제작 탭 왼쪽: 방송송출 목록(페이지 목록) — 누르면 편집기로 불러오기 ---------- */
function renderProdLists(){
  for(const [id,cid] of [["newsSceneList","newsListCount"],["funSceneList","funListCount"],["scrollSceneList","scrollListCount"]]){
    const box=$(id);if(!box)continue;
    box.innerHTML="";
    const cnt=$(cid);if(cnt)cnt.textContent=state.scenes.length+"장";
    if(!state.scenes.length){
      const e=document.createElement("p");e.className="hint";
      e.style.cssText="display:block;margin:4px 0;font-size:12px";
      e.textContent="아직 페이지가 없습니다. 템플릿을 고르고 [새 페이지로 목록 추가]를 누르세요.";
      box.appendChild(e);continue;
    }
    state.scenes.forEach((scene,i)=>{
      const row=document.createElement("div");
      const on=state.prodEditing&&state.prodEditing.index===i;
      row.className="prow draggable"+(on?" on":"");
      row.draggable=true;
      row.dataset.i=i;row.title=(i+1)+"번 · "+sceneTitle(scene)+" — 누르면 이 편집기로 불러옵니다 · 끌어 순서 변경 · 오른쪽 버튼 메뉴";
      const num=document.createElement("b");num.textContent=String(i+1).padStart(3,"0");
      const title=document.createElement("span");title.className="ptitle";title.textContent=sceneTitle(scene);
      const kind=document.createElement("span");kind.className="pkind";kind.textContent=sceneKindName(scene);
      row.append(num,title,kind);
      row.addEventListener("click",()=>loadSceneIntoProd(i));
      box.appendChild(row);
    });
    const onRow=box.querySelector(".prow.on");if(onRow)onRow.scrollIntoView({block:"nearest"});
  }
  updateProdEditUI();
}
function updateProdEditUI(){
  const pe=state.prodEditing;
  const scene=pe?state.scenes[pe.index]:null;
  const label=scene?((pe.index+1)+"번 항목 편집 중 · "+sceneTitle(scene)):"목록에서 편집할 페이지를 누르세요";
  for(const [st,btn] of [["newsProdStatus","btnNewsUpdate"],["funProdStatus","btnFunUpdate"],["scrollProdStatus","btnScrollUpdate"]]){
    const s=$(st),b=$(btn);
    if(s)s.textContent=label;
    if(b)b.disabled=!scene;
  }
}
function loadSceneIntoProd(i){
  const scene=state.scenes[i];if(!scene){toast("불러올 페이지가 없습니다");return;}
  state.editingScene=-1;state.quickLoaded=-1;
  const tab=scene.type==="scroll"?"scroll":scene.type==="fun"?"fun":scene.type==="thumb"?"thumb":"news";
  applyScene(scene);
  if(scene.type==="scroll"){
    state.scrollTpl=scene.tpl||"scroll_lower";
    prodScrollFill(Object.assign(scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl)),scene.fields||{}));
    markScrollTplButtons(state.scrollTpl);
  }
  state.prodEditing={index:i,type:scene.type};
  if(!(Array.isArray(scene.elements)&&scene.elements.some(e=>e&&e.id===state.selEl)))state.selEl=null;
  if(!$("page-"+tab).classList.contains("on"))openPage(tab);
  syncProdValLabels();markShapePreset();syncProdStyleButtons();updateNewsLogoPreview();
  if(typeof syncElementInspector==="function"&&(scene.type==="news"||scene.type==="fun"))syncElementInspector(scene.type);
  drawAll();drawCgPvw(true);renderProdLists();
  toast((i+1)+"번 페이지를 편집기로 불러왔습니다 — 고친 뒤 [목록 항목 수정 저장]");
}
function updateProdScene(){
  const pe=state.prodEditing;
  if(!pe||!state.scenes[pe.index]){toast("먼저 왼쪽 목록에서 편집할 페이지를 누르세요");return;}
  const i=pe.index,prev=state.scenes[i],type=pe.type;
  let snap;
  if(type==="scroll")snap={type:"scroll",tpl:state.scrollTpl||"scroll_lower",
    fields:Object.assign({},scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl||"scroll_lower")),collectProdScrollFields(),collectProdScrollStyle())};
  else snap=snapshotScene(type);
  snap.id=prev.id||newSceneId();         // v1.6.3: 수정 저장해도 장면 id 유지 (PGM/PVW 추적)
  if(prev.layout)snap.layout=prev.layout;
  if(prev.cue)snap.cue=prev.cue;
  if(prev.spans&&typeof prev.spans==="object")snap.spans=prev.spans;
  if(type==="news"||type==="fun"||type==="thumb")snap.elements=JSON.parse(JSON.stringify(currentElements(type)));
  state.scenes[i]=snap;persistScenes();renderScenes();drawCgPvw(true);
  toast((i+1)+"번 목록 항목을 수정 저장했습니다 — "+sceneTitle(snap));
}
function addProdScrollScene(){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  const scene={id:newSceneId(),type:"scroll",tpl:state.scrollTpl||"scroll_lower",
    fields:Object.assign({},scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl||"scroll_lower")),collectProdScrollFields(),collectProdScrollStyle())};
  state.scenes.push(scene);
  ensureSceneIds(state.scenes);
  const i=state.scenes.length-1;
  state.editingScene=-1;state.quickLoaded=-1;
  state.prodEditing={index:i,type:"scroll"};
  persistScenes();renderScenes();drawCgPvw(true);
  toast("↔ 방송송출 "+(i+1)+"번 페이지로 추가했습니다 — 계속 고치면 [목록 항목 수정 저장]으로 반영하세요");
}
/* ---------- 템플릿 변환 추가 (파이널컷 .moti/.zip · 다빈치 .setting/.drfx · 프리미어 .mogrt · 자막틀 PNG/JPG) ---------- */
let tplConvertTarget="news";
async function convertTemplateFile(file,kind){
  try{
    toast("템플릿 변환 중… "+file.name);
    const buf=await file.arrayBuffer();
    const r=await fetch("/api/templates/convert?name="+encodeURIComponent(file.name)+"&kind="+encodeURIComponent(kind),
      {method:"POST",headers:{"Content-Type":"application/octet-stream"},body:buf});
    const d=await r.json();
    if(!d.ok)throw new Error(d.message||"변환하지 못했습니다");
    const tpl=d.template||{};
    const key="photoshop-"+kind+"-templates";
    const list=loadStore(key,[]);
    let nm=tpl.name||baseName(file.name),n=2;
    while(list.some(x=>x.name===nm)){nm=baseName(file.name)+" ("+(n++)+")";}
    const snap={name:nm,tpl:tpl.tpl||(kind==="news"?"lower":"runningman"),fields:tpl.fields||{},converted:true,source:tpl.source||""};
    list.push(snap);saveStore(key,list);refreshMyTpl(kind);renderProdMyTemplates();
    if(snap.fields.nBg)loadBgImage(snap.fields.nBg);
    if(snap.fields.fBg)loadBgImage(snap.fields.fBg);
    toast("내 템플릿으로 변환 완료: "+nm+(tpl.note?" · "+tpl.note:""));
  }catch(err){toast("템플릿 변환 실패: "+err.message);}
}

/* ---------- 누끼 → 예능/뉴스자막 원클릭 전달 ---------- */
function sendCutTo(target){
  const src=state.work||state.img;
  if(!src){toast("먼저 누끼·변환 탭에서 사진을 열어 주세요");return;}
  state.img=cloneCanvas(src);
  const type=target==="fun"?"fun":"news";
  let url="";
  try{url=canvasToDataUrl(src);}catch(e){}
  state.clipImg=url;state.cutClipboard=url;state.cutClipboardName=String(state.name||"누끼").replace(/\.[^.]+$/,"");
  if(target==="fun")$("fPhoto").checked=true;else $("nPhoto").checked=true;
  openPage(type);
  if(url){
    addImageElementToType(type,url,false).then(()=>{
      renderProdLists();
      toast((type==="fun"?"🎉 예능자막":"📰 뉴스자막")+" 페이지에 누끼 이미지를 이미지 레이어로 추가했습니다 — 끌어서 위치, 모서리로 크기 조절, 하단에서 꾸미기");
    });
  }else{
    drawAll();
    toast("누끼 이미지를 "+(type==="fun"?"예능자막":"뉴스자막")+" 배경으로 보냈습니다");
  }
}

/* ---------- v1.6.2 뉴스자막 PNG/GIF 로고 업로드 ---------- */
function updateNewsLogoPreview(){
  const img=$("newsLogoPreview"),st=$("newsLogoStatus");
  const src=$("nLogoImg")?$("nLogoImg").value.trim():"";
  if(!img)return;
  if(src){
    if(img.dataset.src!==src){img.dataset.src=src;img.src=src;}
    img.hidden=false;
    if(st)st.textContent=isGifSrc(src)?"GIF 로고 — 왼쪽 블록에서 계속 움직입니다":"로고 이미지 — 왼쪽 블록에 표시됩니다";
  }else{
    img.hidden=true;img.removeAttribute("src");img.dataset.src="";
    if(st)st.textContent="PNG/GIF를 올리면 왼쪽 블록에 표시됩니다 (GIF는 계속 재생)";
  }
}
function bindNewsLogoUI(){
  const inp=$("nLogoFile");
  if(inp)inp.addEventListener("change",async e=>{
    const f=e.target.files[0];e.target.value="";if(!f)return;
    try{
      toast("로고 올리는 중… "+f.name);
      const buf=await f.arrayBuffer();
      const r=await fetch("/api/logo/upload?name="+encodeURIComponent(f.name),
        {method:"POST",headers:{"Content-Type":"application/octet-stream"},body:buf});
      const d=await r.json();
      if(!d.ok)throw new Error(d.message||"올리지 못했습니다");
      const oldLogo=$("nLogoImg").value;
      $("nLogoImg").value=d.url;
      $("nLogoPos").value="leftblock";
      gifState(d.url);
      updateNewsLogoPreview();drawNews();drawCgPvw(true);
      $("nLogoImg").dispatchEvent(new Event("input",{bubbles:true}));
      if(oldLogo&&oldLogo!==d.url)releaseGifIfUnused(oldLogo);
      toast(isGifSrc(d.url)?"GIF 로고를 왼쪽 블록에 넣었습니다 — PVW·PGM·송출에서 계속 재생됩니다":"로고를 넣었습니다");
    }catch(err){toast("로고 올리기 실패: "+err.message);}
  });
  const clr=$("btnNewsLogoClear");
  if(clr)clr.addEventListener("click",()=>{
    if(!$("nLogoImg").value){toast("올린 로고가 없습니다");return;}
    const oldLogo=$("nLogoImg").value;
    $("nLogoImg").value="";
    updateNewsLogoPreview();drawNews();drawCgPvw(true);
    $("nLogoImg").dispatchEvent(new Event("input",{bubbles:true}));
    releaseGifIfUnused(oldLogo);
    toast("로고 이미지를 지웠습니다 — 라벨 글자가 표시됩니다");
  });
  const nli=$("nLogoImg");
  if(nli)nli.addEventListener("input",()=>{updateNewsLogoPreview();drawNews();});
}
/* ---------- v1.6.2 제작 탭 스타일 토글 버튼 ---------- */
function syncProdStyleButtons(){
  const p=[["btnNewsBold","nBold"],["btnNewsItalic","nItalic"],["btnNewsShadow","nShadow"],
    ["btnFunBold","fBold"],["btnFunItalic","fItalic"],["btnFunShadow","fShadow"],
    ["btnScrollBold","scBold"],["btnScrollItalic","scItalic"],["btnScrollShadow","scShadow"]];
  for(const [bid,fid] of p){const b=$(bid),c=$(fid);if(b&&c)b.classList.toggle("on",!!c.checked);}
}
function bindProdStyleToggle(btnId,fieldId,drawFn){
  const b=$(btnId),c=$(fieldId);if(!b||!c)return;
  b.addEventListener("click",()=>{
    c.checked=!c.checked;
    c.dispatchEvent(new Event("input",{bubbles:true}));
    syncProdStyleButtons();
    if(drawFn)drawFn();
    drawCgPvw(true);
  });
}

/* ---------- v1.6.2 목록 저장 · 불러오기 · 전체 PNG 일괄 내보내기 ---------- */
function sceneListFileName(){
  const d=new Date(),p=n=>String(n).padStart(2,"0");
  return "PhotoShop_방송목록_"+d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+"_"+p(d.getHours())+p(d.getMinutes())+".json";
}
function saveSceneListFile(){
  const shapes=(typeof customShapesList==="function"?customShapesList():[]);
  const payload={app:"PhotoShop",appName:"LiveCG Studio",kind:"scene-list",backupVersion:1,version:"1.6.24",savedAt:new Date().toISOString(),
    scenes:state.scenes,customShapes:shapes,customShapesVersion:(typeof CUSTOM_SHAPES_BACKUP_VERSION==="number"?CUSTOM_SHAPES_BACKUP_VERSION:1)};
  download(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),sceneListFileName());
  toast("💾 페이지 목록 "+state.scenes.length+"장을 저장했습니다 (뉴스·예능·스크롤·변환 · 프리셋 "+shapes.length+"개 · backupVersion 1)");
}
/* ---------- v1.6.3 목록 파일 검증(JSON 스키마·필수 필드·누락 기본값·이전 버전 호환) ----------
   배열 그대로 or {scenes:[...]} 둘 다 받아 들임(v1.6.2 이하 형식 포함).
   모르는 필드는 버리고, 잘못된 장면은 건너 뛰어 skipped로 센다. */
const SCENE_LIST_MAX_BYTES=20*1024*1024;
const THUMB_POSITIONS=["left","center","bottom","right"];
function validateSceneData(data,maxScenes){
  maxScenes=maxScenes||SCENE_MAX;
  const out={ok:false,scenes:[],skipped:0,truncated:false,error:"",backupVersion:0};
  let raw;
  if(Array.isArray(data))raw=data;
  else if(data&&typeof data==="object"&&Array.isArray(data.scenes))raw=data.scenes;
  else{out.error="장면 목록 JSON 형식이 아닙니다 (scenes 배열이 필요합니다)";return out;}
  if(data&&!Array.isArray(data)&&data.backupVersion!=null){
    const bv=+data.backupVersion;
    if(!isFinite(bv)||bv<1||bv>1){out.error="지원하지 않는 목록 백업 버전입니다 (backupVersion="+data.backupVersion+") — 더 새로운 버전의 LiveCG Studio에서 저장한 파일일 수 있습니다";return out;}
    out.backupVersion=bv;
  }
  if(!raw.length){out.error="장면 목록이 비어 있습니다";return out;}
  const seen=new Set();
  for(const s of raw){
    if(!s||typeof s!=="object"||Array.isArray(s)||typeof s.type!=="string"||!SCENE_DEFS[s.type]){out.skipped++;continue;}
    const def=SCENE_DEFS[s.type];
    let bad=false;
    const fields={};
    if(s.fields!=null&&(typeof s.fields!=="object"||Array.isArray(s.fields))){out.skipped++;continue;}
    if(s.fields){
      for(const [k,v] of Object.entries(s.fields)){
        if(!def.fields.includes(k))continue;
        if(typeof v==="string"){
          if(v.length>1000000){bad=true;break;}
          fields[k]=v;
        }else if(typeof v==="number"||typeof v==="boolean")fields[k]=v;
        else if(v==null)continue;
        else if(typeof v==="object")continue;   // 중첩 객체 같은 손상 필드는 버린다
        else fields[k]=String(v);
      }
    }
    if(bad){out.skipped++;continue;}
    // 누락 필드는 안전 기본값으로 보완
    const defaults=defaultsFor(s.type)||{};
    for(const [k,dv] of Object.entries(defaults))if(!(k in fields))fields[k]=dv;
    let tpl=typeof s.tpl==="string"?s.tpl:"";
    if(s.type==="news"){if(!(NEWS_TEMPLATES.some(t=>t.id===tpl)||tpl==="blank"))tpl="lower";}
    else if(s.type==="fun"){if(!FUN_TEMPLATES.some(t=>t.id===tpl))tpl=FUN_TEMPLATES[0].id;}
    else if(s.type==="scroll"){if(!SCROLL_TEMPLATES.some(t=>t.id===tpl))tpl=SCROLL_TEMPLATES[0].id;}
    else if(s.type==="thumb"){if(!THUMB_POSITIONS.includes(tpl))tpl="left";}
    const scene={type:s.type,tpl,fields};
    let id=(typeof s.id==="string"&&s.id&&s.id.length<=128&&!seen.has(s.id))?s.id:newSceneId();
    seen.add(id);scene.id=id;
    if(s.layout&&typeof s.layout==="object"&&!Array.isArray(s.layout)){
      const dx=+s.layout.dx,dy=+s.layout.dy,sc=+s.layout.scale;
      if(isFinite(dx)||isFinite(dy)||isFinite(sc)){
        scene.layout={dx:isFinite(dx)?Math.max(-1600,Math.min(1600,Math.round(dx))):0,
          dy:isFinite(dy)?Math.max(-900,Math.min(900,Math.round(dy))):0,
          scale:isFinite(sc)?Math.max(0.3,Math.min(2.5,sc)):1};
      }
    }
    if(typeof s.cue==="string"&&s.cue.length<=80)scene.cue=s.cue;
    if(s.spans&&typeof s.spans==="object"&&!Array.isArray(s.spans)){
      const sp={};
      for(const [k,v] of Object.entries(s.spans)){
        if(typeof k!=="string"||!k||k.length>40||!Array.isArray(v))continue;
        const arr=(typeof normalizeSpans==="function")?normalizeSpans(v,20000):[];
        if(arr.length)sp[k]=arr;
      }
      if(Object.keys(sp).length)scene.spans=sp;
    }
    const els=(typeof sanitizeElements==="function")?sanitizeElements(s.elements):[];
    if(els.length||tpl==="blank")scene.elements=els;
    out.scenes.push(scene);
    if(out.scenes.length>=maxScenes){out.truncated=raw.length>out.scenes.length;break;}
  }
  if(!out.scenes.length){out.error="불러올 수 있는 장면이 없습니다 (장면 데이터가 손상되었거나 지원하지 않는 형식입니다)";return out;}
  out.ok=true;
  return out;
}
function applyLoadedScenes(scenes,append){
  const clean=scenes.filter(s=>s&&SCENE_DEFS[s.type]).slice(0,SCENE_MAX);
  if(!clean.length)throw new Error("페이지 목록이 비어 있습니다");
  ensureSceneIds(clean);
  const prevPgm=pgmScene();
  const prevPreviewId=state.cgPreviewId, prevCursorId=state.cgCursorId;
  let added=0;
  if(append){
    const room=Math.max(0,SCENE_MAX-state.scenes.length);
    added=Math.min(room,clean.length);
    const existing=new Set(state.scenes.map(s=>s&&s.id));
    for(const s of clean.slice(0,added)){
      if(existing.has(s.id))s.id=newSceneId();
      existing.add(s.id);
      if(!s.fields||typeof s.fields!=="object")s.fields={};
    }
    state.scenes=state.scenes.concat(clean.slice(0,added));
  }else{
    state.scenes=clean;
    added=clean.length;
  }
  state.editingScene=-1;state.quickLoaded=-1;state.prodEditing=null;
  syncCgState(prevPgm);                 // 송출 중이면 PGM/PVW를 장면 id로 이어서 유지
  if(!append){
    if(sceneIndexById(prevPreviewId)<0)setCgPreview(0);
    if(sceneIndexById(prevCursorId)<0)setCgCursor(state.cgPreview||0);
  }
  sceneThumbCache.clear();
  persistScenes();renderScenes();drawCgPvw(true);renderProdLists();updateAttrPanel();
  return added;
}
/* 목록 불러오기 확인창: 이어 붙이기 · 덮어쓰기 · 취소를 분명히 고르게 한다 (Esc/취소 = 아무것도 안 바꿈) */
let pendingListLoad=null;
function escapeHtml(s){return String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function ensureListLoadModal(){
  let mask=$("listLoadModal");
  if(mask)return mask;
  mask=document.createElement("div");mask.id="listLoadModal";mask.className="list-load-mask";mask.hidden=true;
  mask.innerHTML='<div class="list-load-card" role="dialog" aria-modal="true" aria-labelledby="listLoadTitle">'
    +'<h3 id="listLoadTitle">목록을 이어 붙일까요, 덮어쓸까요?</h3>'
    +'<p id="listLoadInfo"></p>'
    +'<div class="list-load-btns">'
    +'<button type="button" id="btnListAppend" class="act">이어 붙이기</button>'
    +'<button type="button" id="btnListOverwrite" class="act warn">덮어쓰기</button>'
    +'<button type="button" id="btnListCancel" class="act ghost">취소</button>'
    +'</div></div>';
  document.body.appendChild(mask);
  $("btnListCancel").addEventListener("click",closeListLoadModal);
  mask.addEventListener("click",e=>{if(e.target===mask)closeListLoadModal();});
  $("btnListAppend").addEventListener("click",()=>{
    if(!pendingListLoad)return;
    const info=pendingListLoad;
    try{
      const n=applyLoadedScenes(info.scenes,true);
      const st=applyPendingListShapes(info);
      closeListLoadModal();
      toast("📂 이어 붙이기 완료 — +"+n+"장"+(info.skipped?" · 잘못된 항목 "+info.skipped+"개 제외":"")+st);
    }catch(err){toast("목록 불러오기 실패: "+err.message);}
  });
  $("btnListOverwrite").addEventListener("click",()=>{
    if(!pendingListLoad)return;
    const info=pendingListLoad;
    try{
      const n=applyLoadedScenes(info.scenes,false);
      const st=applyPendingListShapes(info);
      closeListLoadModal();
      toast("📂 덮어쓰기 완료 — 총 "+n+"장"+(info.skipped?" · 잘못된 항목 "+info.skipped+"개 제외":"")+st);
    }catch(err){toast("목록 불러오기 실패: "+err.message);}
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!mask.hidden)closeListLoadModal();
  });
  return mask;
}
function closeListLoadModal(){
  pendingListLoad=null;
  const mask=$("listLoadModal");if(mask)mask.hidden=true;
}
function applyPendingListShapes(info){
  if(!info||info.shapesApplied||!Array.isArray(info.shapes)||!info.shapes.length)return "";
  info.shapesApplied=true;
  try{
    const r=(typeof importCustomShapesDetailed==="function")?importCustomShapesDetailed(info.shapes):null;
    if(!r)return "";
    return " · 프리셋 "+r.added+"개 추가 / "+r.overwritten+"개 덮어씀"+(r.skipped?" ("+r.skipped+"개 제외)":"");
  }catch(e){return "";}
}
function openListLoadModal(info){
  const mask=ensureListLoadModal();
  pendingListLoad=info;
  const room=Math.max(0,SCENE_MAX-state.scenes.length);
  const fit=Math.min(room,info.total);
  $("listLoadInfo").innerHTML=
    "<b>"+escapeHtml(info.name||"목록 파일")+"</b> — 올바른 페이지 <b>"+info.total+"장</b>"
    +(info.skipped?" · 잘못된 항목 "+info.skipped+"개 제외":"")
    +(info.truncated?" · 최대 "+SCENE_MAX+"장까지만 불러옵니다":"")
    +(info.backupVersion?" · backupVersion "+info.backupVersion:" (구버전 형식)")
    +(info.shapeCount?"<br>내 모양 프리셋 <b>"+info.shapeCount+"개</b>도 함께 불러옵니다.":"")
    +"<br>지금 목록에 <b>"+state.scenes.length+"장</b>이 있습니다."
    +"<br>이어 붙이기: "+fit+"장 추가"+(info.total>fit?" (나머지 "+(info.total-fit)+"장 제외)":"")
    +"<br>덮어쓰기: 지금 목록을 지우고 "+info.total+"장으로 바꿉니다"
    +(state.cgRunning?"<br><b>송출 중입니다</b> — 지금 송출 중인 장면은 새 목록에 있으면 그대로 유지됩니다.":"");
  $("btnListAppend").disabled=room<=0;
  $("btnListAppend").textContent="이어 붙이기 (+"+fit+"장)";
  $("btnListOverwrite").textContent="덮어쓰기 ("+info.total+"장)";
  mask.hidden=false;
  $("btnListCancel").focus();          // 실수로 Enter를 눌러도 덮어쓰지 않게 취소에 포커스
}
async function loadSceneListFile(file){
  try{
    if(file.size>SCENE_LIST_MAX_BYTES)throw new Error("파일이 너무 큽니다 (최대 20MB)");
    const text=await file.text();
    if(!text||!text.trim())throw new Error("빈 파일입니다");
    let data;
    try{data=JSON.parse(text);}
    catch(e){throw new Error("JSON을 읽지 못했습니다 — 손상되었거나 목록 파일이 아닙니다");}
    const parsed=validateSceneData(data,SCENE_MAX);
    if(!parsed.ok)throw new Error(parsed.error||"목록이 올바르지 않습니다");
    let shapeRaw=null;
    if(data&&typeof data==="object"&&!Array.isArray(data)&&data.customShapes!=null){
      const sv=(typeof validateCustomShapesBackup==="function")?validateCustomShapesBackup(data.customShapes):null;
      if(sv&&sv.ok)shapeRaw=sv.shapes;else if(sv&&sv.error)toast("프리셋 데이터 형식이 올바르지 않아 목록만 불러옵니다: "+sv.error);
    }
    const info={name:file.name,total:parsed.scenes.length,skipped:parsed.skipped,truncated:!!parsed.truncated,scenes:parsed.scenes,
      backupVersion:parsed.backupVersion||0,shapes:shapeRaw,shapeCount:shapeRaw?shapeRaw.length:0,shapesApplied:false};
    if(!state.scenes.length){
      const n=applyLoadedScenes(parsed.scenes,false);
      const st=applyPendingListShapes(info);
      toast("📂 "+n+"장을 불러왔습니다"+(info.skipped?" · 잘못된 항목 "+info.skipped+"개 제외":"")+st);
      return;
    }
    openListLoadModal(info);
  }catch(err){toast("목록 불러오기 실패: "+err.message);}
}
function safeFileName(s){return String(s||"자막").replace(/[\\/:*?"<>|\r\n]+/g,"_").replace(/\s+/g," ").trim().slice(0,40)||"자막";}
async function exportAllPngZip(){
  if(!state.scenes.length){toast("내보낼 장면이 없습니다");return;}
  const keep=Object.assign(snapshotAll(),{editing:state.editingScene});
  const bar=$("sceneProg"),st=$("sceneStatus");
  const files=[];
  try{
    if(bar)bar.style.display="block";
    for(let i=0;i<state.scenes.length;i++){
      const scene=state.scenes[i];
      if(bar)bar.firstElementChild.style.width=Math.round((i+1)/state.scenes.length*100)+"%";
      if(st)st.textContent="전체 PNG 내보내는 중… "+(i+1)+" / "+state.scenes.length;
      const c=renderSceneFinal(scene,null);       // 1920×1080 (투명 유지)
      const blob=await canvasBlob(c,"png");
      files.push({name:String(i+1).padStart(3,"0")+"_"+safeFileName(sceneTitle(scene))+".png",
        data:new Uint8Array(await blob.arrayBuffer())});
    }
    download(makeZip(files),"PhotoShop_방송목록_전체PNG_"+state.scenes.length+"장.zip");
    if(st)st.textContent="전체 PNG "+files.length+"장을 ZIP으로 한꺼번에 내보냈습니다";
    toast("🖼 전체 PNG "+files.length+"장을 한꺼번에 내보냈습니다 (ZIP)");
  }catch(err){toast("전체 PNG 내보내기 실패: "+err.message);}
  finally{
    applyScene(keep.news);applyScene(keep.fun);applyScene(keep.thumb);applyScene(keep.scroll);
    state.editingScene=keep.editing;drawAll();renderScenes();drawCgPvw(true);
    setTimeout(()=>{if(bar)bar.style.display="none";},800);
  }
}
function bindListIO(){
  document.querySelectorAll(".listSaveBtn").forEach(b=>b.addEventListener("click",saveSceneListFile));
  document.querySelectorAll(".listLoadBtn").forEach(b=>b.addEventListener("click",()=>{
    const box=b.closest(".list-io")||b.parentElement;
    const inp=(box&&box.querySelector(".listFileInput"))||document.querySelector(".listFileInput");
    if(inp)inp.click();
  }));
  document.querySelectorAll(".listFileInput").forEach(inp=>inp.addEventListener("change",async e=>{
    const f=e.target.files[0];e.target.value="";if(f)await loadSceneListFile(f);
  }));
  document.querySelectorAll(".listPngBtn").forEach(b=>b.addEventListener("click",exportAllPngZip));
}

/* ---------- v1.6.2 단축키 설정 · ⚙ 설정 탭 ---------- */
const SHORTCUT_INFO=[["standby","스탠바이 (PVW로 올리기)"],["take","TAKE (PGM 송출)"],["clear","화면 비우기"],["clock","시계 레이어 토글"],["weather","날씨 레이어 토글"]];
function normalizeKey(e){
  if(!e)return "";
  if(e.code==="Space"||e.key===" ")return "Space";
  if(e.key==="Escape"||e.key==="Esc")return "Escape";
  return e.key||"";
}
function shortcutDisplay(action){const k=SHORTCUTS[action]||SHORTCUT_DEFAULTS[action]||"";return k==="Escape"?"Esc":k;}
function matchShortcut(e,action){const a=SHORTCUTS[action];if(!a)return false;return normalizeKey(e)===a;}
function saveShortcuts(){try{localStorage.setItem("photoshop-shortcuts",JSON.stringify(SHORTCUTS));}catch(e){}}
function updateShortcutLabels(){
  const set=(id,t)=>{const el=$(id);if(el)el.textContent=t;};
  for(const k of ["clock","weather","standby","take","clear"]){set("kbd"+k[0].toUpperCase()+k.slice(1),shortcutDisplay(k));set("kg"+k[0].toUpperCase()+k.slice(1),shortcutDisplay(k));}
  set("tagClock",shortcutDisplay("clock"));set("tagWeather",shortcutDisplay("weather"));
  const qh=$("quickHint");if(qh)qh.textContent=shortcutDisplay("standby")+" = 스탠바이 · "+shortcutDisplay("take")+" = TAKE";
  const lh=$("lpHint");if(lh)lh.textContent="장면 플레이리스트 · ↑↓ 선택 · "+shortcutDisplay("standby")+" = 스탠바이만 · "+shortcutDisplay("take")+" = TAKE";
  const bc=$("btnLayerClock"),bt=$("btnCgTake"),bs=$("btnCgStandby"),bclr=$("btnCgClear");
  if(bc)bc.title=shortcutDisplay("clock")+" — 방송사 시계 상시 레이어 (페이지가 바뀌어도 유지)";
  const bw=$("btnLayerWeather");if(bw)bw.title=shortcutDisplay("weather")+" — 전국 현재 날씨 상시 레이어 (페이지가 바뀌어도 유지)";
  if(bt)bt.title=shortcutDisplay("take")+" — 스탠바이 장면을 PGM으로 송출";
  if(bs)bs.title=shortcutDisplay("standby")+" — 선택 장면을 PVW 스탠바이로";
  if(bclr)bclr.title=shortcutDisplay("clear")+" — 화면 비우기 (투명)";
}
let listeningAction=null;
function renderShortcutList(){
  const box=$("shortcutList");if(!box)return;
  box.innerHTML="";
  const warnEl=$("shortcutWarn");
  if(warnEl){
    const conf=findShortcutConflicts(SHORTCUTS);
    if(conf.length)warnEl.textContent="⚠ 중복 단축키: "+conf.map(c=>c.key+" ("+c.actions.map(a=>SHORTCUT_ACTION_NAMES[a]||a).join(", ")+")").join(" · ")+" — 다시 지정하면 자동으로 자리를 바꿉니다";
    else if(SHORTCUT_WARNINGS.length)warnEl.textContent="⚠ 이전 저장 단축키의 겹침을 자동으로 정리했습니다: "+SHORTCUT_WARNINGS.join(", ");
    else warnEl.textContent="겹치는 단축키 없음 — 다른 동작과 겹치는 키를 누르면 자동으로 자리를 바꾸고 알려 줍니다";
    warnEl.dataset.state=conf.length?"warn":"ok";
  }
  for(const [action,name] of SHORTCUT_INFO){
    const row=document.createElement("div");row.className="sc-row";
    const nm=document.createElement("span");nm.className="sc-name";nm.textContent=name;
    const btn=document.createElement("button");btn.type="button";
    btn.className="sc-key"+(listeningAction===action?" listening":"");
    btn.dataset.action=action;
    btn.textContent=listeningAction===action?"키를 누르세요…":shortcutDisplay(action);
    btn.title="누른 뒤 원하는 키를 누르세요 (다른 동작과 겹치면 자리를 바꿉니다)";
    btn.addEventListener("click",()=>{listeningAction=action;renderShortcutList();toast(name+" — 원하는 키를 누르세요");});
    row.append(nm,btn);box.appendChild(row);
  }
}
function assignShortcut(action,key){
  if(!action||!key)return;
  let swapped=[];
  if(!["Shift","Control","Alt","Meta","CapsLock","Tab"].includes(key)){
    const old=SHORTCUTS[action];
    for(const k in SHORTCUTS)if(k!==action&&SHORTCUTS[k]===key){SHORTCUTS[k]=old;swapped.push(SHORTCUT_ACTION_NAMES[k]||k);}
    SHORTCUTS[action]=key;
    const clean=sanitizeShortcuts(SHORTCUTS,SHORTCUT_DEFAULTS);
    SHORTCUTS=clean.shortcuts;
    if(clean.fixed.length)swapped=[];   // sanitize 가 추가로 정리한 경우
    saveShortcuts();
  }
  listeningAction=null;updateShortcutLabels();renderShortcutList();
  toast("단축키 변경 — "+shortcutDisplay(action)+" ("+(SHORTCUT_INFO.find(x=>x[0]===action)||[,""])[1]+")"+(swapped.length?" · "+swapped.join(", ")+" 키와 자리를 바꿨습니다":""));
}
window.addEventListener("keydown",e=>{
  if(!listeningAction)return;
  if(e.isComposing)return;
  e.preventDefault();e.stopPropagation();
  if(e.repeat)return;
  assignShortcut(listeningAction,normalizeKey(e));
},true);
function bindShortcutSettings(){
  renderShortcutList();
  const rst=$("btnShortcutReset");
  if(rst)rst.addEventListener("click",()=>{
    SHORTCUTS=Object.assign({},SHORTCUT_DEFAULTS);saveShortcuts();updateShortcutLabels();renderShortcutList();
    toast("단축키를 기본값으로 되돌렸습니다");
  });
}
function updateFontInfo(){
  const el=$("settingsFontInfo");if(!el)return;
  el.textContent="기본 "+FONTS.length+"종 + 내가 추가한 폰트 "+USER_FONTS.length+"종 · 총 "+allFonts().length+"종을 뉴스·예능·스크롤·방송송출 글꼴 선택에서 모두 씁니다.";
}
function bindSettingsUI(){
  const os=$("btnOpenSettings");
  if(os)os.addEventListener("click",()=>openPage("settings"));
  bindShortcutSettings();
  updateFontInfo();renderShortcutList();updateShortcutLabels();
}

/* ---------- v1.6.2 미리보기 작업창: 드래그 위치/크기 · 클릭 시 글자 입력칸 포커스 ---------- */
function attachProdCanvasDrag(cv,type,redraw){
  if(!cv)return;
  let drag=null;
  function dimsNow(){return type==="thumb"?{w:(+cv.width||1280),h:(+cv.height||720)}:{w:1920,h:1080};}
  function pt(e){const r=cv.getBoundingClientRect();const d=dimsNow();return {x:(e.clientX-r.left)*d.w/Math.max(1,r.width),y:(e.clientY-r.top)*d.h/Math.max(1,r.height)};}
  function curScene(){
    try{if(typeof designScene==="function"){const ds=designScene(type);if(ds)return ds;}}catch(err){}
    const pe=state.prodEditing;return pe&&pe.type===type&&state.scenes[pe.index]?state.scenes[pe.index]:null;
  }
  /* v1.6.8: 예능 메인 자막 글자 + 말풍선 배경 바(드로잉 박스 그대로)의 장면 좌표 히트 검사 */
  function funMainTextBox(){
    if(type!=="fun")return null;
    const txt=String(($("fText")&&$("fText").value)||"");
    const lines=txt.split("\n").filter(s=>s.trim()!=="");
    if(!lines.length)return null;
    const size=+(($("fSize")&&$("fSize").value)||150),stroke=+(($("fStroke")&&$("fStroke").value)||0);
    const fx=+(($("fX")&&$("fX").value)||50),fy=+(($("fY")&&$("fY").value)||78);
    const rot=+(($("fRot")&&$("fRot").value)||0)*Math.PI/180;
    try{
      if(!funMainTextBox._c)funMainTextBox._c=mkCanvas(8,8).getContext("2d");
      const x=funMainTextBox._c;
      const fam=($("fFont")&&$("fFont").value)||"Black Han Sans";
      const single=typeof MULTIWEIGHT_FONTS!=="undefined"&&!MULTIWEIGHT_FONTS.has(fam);
      x.font=`${($("fItalic")&&$("fItalic").checked)?"italic ":""}${($("fBold")&&$("fBold").checked)?900:800} ${size}px ${typeof fontFamily==="function"?fontFamily(fam):FONT}`;
      const maxW=Math.max(10,...lines.map(ln=>x.measureText(ln).width));
      const totalH=size*1.16*lines.length;
      const bubble=!!(typeof FUN_STYLES!=="undefined"&&FUN_STYLES[state.funTpl]&&FUN_STYLES[state.funTpl].bubble&&size>0);
      const pad=Math.max(24,stroke*2+24);
      let halfW=maxW/2+pad,yMin=-totalH/2-pad,yMax=totalH/2+pad;
      if(bubble){halfW=maxW/2+56;yMin=-totalH/2-40;yMax=totalH/2+104;}
      const cx=1920*fx/100,cy=1080*fy/100;
      return {cx,cy,rot,xMin:-halfW,xMax:halfW,yMin,yMax};
    }catch(err){return null;}
  }
  function funMainTextHit(q,box){
    if(!box)return false;
    const dx=q.x-box.cx,dy=q.y-box.cy;
    const c=Math.cos(-box.rot),s=Math.sin(-box.rot);
    const rx=dx*c-dy*s,ry=dx*s+dy*c;
    return rx>=box.xMin&&rx<=box.xMax&&ry>=box.yMin&&ry<=box.yMax;
  }
  function curEls(){return (type==="news"||type==="fun"||type==="thumb")?currentElements(type):[];}
  cv.style.cursor="grab";
  cv.title="요소를 끌어 이동 · 모서리 핸들로 크기 조절 · 빈 곳을 끌면 자막 전체 이동 · 클릭하면 글자 입력칸";
  cv.addEventListener("pointerdown",e=>{
    if(e.button!==undefined&&e.button!==0)return;
    const scene=curScene(),p=pt(e);
    const dims=dimsNow();
    const L=scene?sceneLayout(scene):{dx:0,dy:0,scale:1};
    if(type==="news"||type==="fun"||type==="thumb"){
      const list=curEls();
      const q=type==="thumb"?{x:p.x,y:p.y}:canvasToSceneXY(p.x,p.y,L,dims.w,dims.h);
      const sel=list.find(x=>x&&x.id===state.selEl);
      if(sel){
        const hr=type==="thumb"?{x:sel.x+sel.w,y:sel.y+sel.h}:sceneToCanvasXY(sel.x+sel.w,sel.y+sel.h,L,dims.w,dims.h);
        const thr=Math.max(22,dims.w*0.022);
        if(Math.abs(p.x-hr.x)<thr&&Math.abs(p.y-hr.y)<thr){
          drag={mode:"el-resize",el:sel,startQ:q,orig:{x:sel.x,y:sel.y,w:sel.w,h:sel.h},moved:false,cx:e.clientX,cy:e.clientY};
          try{cv.setPointerCapture(e.pointerId);}catch(err){}
          e.preventDefault();return;
        }
      }
      const hit=elementAt(list,q.x,q.y);
      if(hit){
        state.selEl=hit.id;
        if(typeof syncElementInspector==="function")syncElementInspector(type);
        drag={mode:"el-move",el:hit,startQ:q,orig:{x:hit.x,y:hit.y,w:hit.w,h:hit.h},moved:false,cx:e.clientX,cy:e.clientY};
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        if(redraw)redraw();
        e.preventDefault();return;
      }
      if(state.selEl){state.selEl=null;if(typeof syncElementInspector==="function")syncElementInspector(type);if(redraw)redraw();}
      // v1.6.8: 예능 메인 자막 글자를 클릭·드래그하면 자막 위치(fX/fY)가 따라 움직인다
      if(type==="fun"&&funMainTextHit(q,funMainTextBox())){
        drag={mode:"fun-text",startQ:q,orig:{fx:+(($("fX")&&$("fX").value)||50),fy:+(($("fY")&&$("fY").value)||78)},moved:false,cx:e.clientX,cy:e.clientY};
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        if(redraw)redraw();
        e.preventDefault();return;
      }
      // v1.6.6: 싱크자막 이름·직함 박스 직접 드래그 → nNameDx/nNameDy 즉시 저장
      if(type==="news"&&scene&&$("nShape")&&$("nShape").value==="sync"){
        const sf=collectFields(NEWS_FIELDS);
        if(syncNameHit(sf,q)){
          drag={mode:"sync-name",startQ:q,orig:{dx:+($("nNameDx")&&$("nNameDx").value)||0,dy:+($("nNameDy")&&$("nNameDy").value)||0},moved:false,cx:e.clientX,cy:e.clientY};
          try{cv.setPointerCapture(e.pointerId);}catch(err){}
          cv.style.cursor="grabbing";
          if(redraw)redraw();
          e.preventDefault();return;
        }
      }
    }
    if(type==="thumb"){
      // 썸네일 빈 곳 드래그 = 배경 사진 위치 이동
      drag={mode:"thumb-bg",start:p,orig:{x:state.thumb.x||0,y:state.thumb.y||0},moved:false,cx:e.clientX,cy:e.clientY};
      try{cv.setPointerCapture(e.pointerId);}catch(err){}
      e.preventDefault();return;
    }
    if(!scene){drag={mode:"none",start:p,moved:false,cx:e.clientX,cy:e.clientY};return;}
    const lay=sceneLayout(scene);
    const bb={x:lay.dx-dims.w/2*(lay.scale-1),y:lay.dy-dims.h/2*(lay.scale-1),w:dims.w*lay.scale,h:dims.h*lay.scale};
    const corner=Math.abs(p.x-(bb.x+bb.w))<Math.max(50,dims.w*0.045)&&Math.abs(p.y-(bb.y+bb.h))<Math.max(50,dims.h*0.045);
    drag={mode:corner?"resize":"move",start:p,orig:{dx:lay.dx,dy:lay.dy,scale:lay.scale},moved:false,cx:e.clientX,cy:e.clientY};
    try{cv.setPointerCapture(e.pointerId);}catch(err){}
    e.preventDefault();
  });
  function onMove(e){
    if(!drag)return;
    if(Math.abs(e.clientX-drag.cx)+Math.abs(e.clientY-drag.cy)>4)drag.moved=true;
    const scene=curScene();
    const p=pt(e);
    if(drag.mode==="sync-name"){
      const dims=dimsNow();
      const L=scene?sceneLayout(scene):{dx:0,dy:0,scale:1};
      const q=canvasToSceneXY(p.x,p.y,L,dims.w,dims.h);
      const nx=Math.round(Math.max(-1000,Math.min(1000,drag.orig.dx+(q.x-drag.startQ.x))));
      const ny=Math.round(Math.max(-1000,Math.min(1000,drag.orig.dy+(q.y-drag.startQ.y))));
      if($("nNameDx"))$("nNameDx").value=nx;
      if($("nNameDy"))$("nNameDy").value=ny;
      if(scene){scene.fields=Object.assign({},scene.fields||{},{nNameDx:String(nx),nNameDy:String(ny)});persistScenes();}
      if(typeof redrawForType==="function")redrawForType(type);else drawNews();
      if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
      e.preventDefault();return;
    }
    if(drag.mode==="fun-text"){
      const dims=dimsNow();
      const L=scene?sceneLayout(scene):{dx:0,dy:0,scale:1};
      const q=canvasToSceneXY(p.x,p.y,L,dims.w,dims.h);
      const nfx=Math.round(Math.max(2,Math.min(98,drag.orig.fx+(q.x-drag.startQ.x)/1920*100)));
      const nfy=Math.round(Math.max(2,Math.min(98,drag.orig.fy+(q.y-drag.startQ.y)/1080*100)));
      if($("fX"))$("fX").value=nfx;
      if($("fY"))$("fY").value=nfy;
      if(typeof syncProdValLabels==="function")try{syncProdValLabels();}catch(err){}
      if(scene){
        scene.fields=Object.assign({},scene.fields||{},{fX:String(nfx),fY:String(nfy)});
        if(state.workEditing){try{saveWorkList(state.workEditing.kind);}catch(err){}}
        else if(state.editingScene>=0||state.prodEditing){persistScenes();}
      }
      if(typeof redrawForType==="function")redrawForType(type);else drawFun();
      if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
      e.preventDefault();return;
    }
    if(drag.mode==="el-move"||drag.mode==="el-resize"){
      const el=drag.el;
      const dims=dimsNow();
      const L=scene?sceneLayout(scene):{dx:0,dy:0,scale:1};
      const q=type==="thumb"?{x:p.x,y:p.y}:canvasToSceneXY(p.x,p.y,L,dims.w,dims.h);
      if(drag.mode==="el-move"){
        el.x=Math.round(Math.max(-el.w+40,Math.min(dims.w-40,drag.orig.x+(q.x-drag.startQ.x))));
        el.y=Math.round(Math.max(-el.h+30,Math.min(dims.h-30,drag.orig.y+(q.y-drag.startQ.y))));
      }else{
        el.w=Math.max(24,Math.round(drag.orig.w+(q.x-drag.startQ.x)));
        el.h=Math.max(16,Math.round(drag.orig.h+(q.y-drag.startQ.y)));
      }
      if(scene)persistScenes();
      if(type==="thumb"&&typeof syncThumbSceneFields==="function")syncThumbSceneFields();
      if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
      if(typeof syncElementInspector==="function")syncElementInspector(type);
      if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
      return;
    }
    if(drag.mode==="thumb-bg"){
      if(Math.abs(e.clientX-drag.cx)+Math.abs(e.clientY-drag.cy)>3)drag.moved=true;
      state.thumb.x=Math.round(drag.orig.x+(p.x-drag.start.x));
      state.thumb.y=Math.round(drag.orig.y+(p.y-drag.start.y));
      drawThumb();
      return;
    }
    if(!scene||drag.mode==="none")return;
    if(drag.mode==="move"){
      setSceneLayout(scene,{dx:Math.max(-1600,Math.min(1600,drag.orig.dx+(p.x-drag.start.x))),
        dy:Math.max(-900,Math.min(900,drag.orig.dy+(p.y-drag.start.y)))});
    }else{
      const newW=Math.max(240,p.x-(drag.orig.dx-dims.w/2*(drag.orig.scale-1)));
      const ns=Math.max(0.3,Math.min(2.5,newW/dims.w));
      setSceneLayout(scene,{dx:drag.orig.dx,scale:ns});
    }
    persistScenes();
    if(redraw)redraw();
    if(state.prodEditing&&state.cgCursor===state.prodEditing.index&&typeof updateAttrPanel==="function")updateAttrPanel();
  }
  function onUp(){
    if(!drag)return;const d=drag;drag=null;
    if(d.mode==="sync-name"){
      if(d.moved){persistScenes();if(redraw)redraw();if(typeof renderScenes==="function")renderScenes();toast("이름·직함 위치를 저장했습니다");}
      return;
    }
    if(d.mode==="thumb-bg"){
      if(d.moved){drawThumb();syncThumbSceneFields();toast("배경 사진 위치를 옮겼습니다");}
      return;
    }
    if(d.mode==="fun-text"){
      if(d.moved){
        if(state.workEditing){try{scheduleWorkListRefresh(state.workEditing.kind);}catch(e){}}
        if(redraw)redraw();
        toast("예능 메인 자막 위치를 저장했습니다");
      }else{
        focusProdText(type);
      }
      return;
    }
    if(d.mode==="el-move"||d.mode==="el-resize"){
      if(d.moved){
        if(typeof scheduleThumbRefresh==="function")scheduleThumbRefresh();
        toast(d.mode==="el-move"?"요소 위치를 저장했습니다":"요소 크기를 저장했습니다");
      }else if(d.mode==="el-move"&&d.el&&(d.el.kind==="text"||d.el.kind==="sticker")&&typeof inspectorEl==="function"){
        const t=inspectorEl(type,"ElText");if(t){t.focus();if(t.select)try{t.select();}catch(e){}}
      }
      return;
    }
    if(d.moved){
      persistScenes();if(redraw)redraw();if(typeof renderScenes==="function")renderScenes();
      toast("위치를 저장했습니다");
    }else{
      focusProdText(type);
      toast("글자 입력칸으로 이동했습니다 — 바로 타이핑해 고치세요");
    }
  }
  window.addEventListener("pointermove",onMove);
  window.addEventListener("pointerup",onUp);
  window.addEventListener("pointercancel",onUp);
  cv.addEventListener("dblclick",e=>{
    e.preventDefault();
    if(typeof openInlineFromCanvas==="function"&&openInlineFromCanvas(cv,type,e))return;
    focusProdText(type);
  });
}

function initTornadoUI(){
  refreshFontSelects();updateFontInfo();
  bindAttrInputs();renderAttrPalette();
  renderProdTemplates();
  ["btnNewsUpdate","btnFunUpdate","btnScrollUpdate"].forEach(id=>{const b=$(id);if(b)b.addEventListener("click",updateProdScene);});
  if($("btnNewsScrollScene"))$("btnNewsScrollScene").addEventListener("click",addProdScrollScene);
  ["nsLabel","nsText","nsSpeed","nsDir","nsSize","nsAccent","nsBg","nsColor","scFont","scBold","scItalic","scLine","scStroke","scShadow","scSpacing","scAlign"].forEach(id=>{
    const el=$(id);if(el)el.addEventListener("input",()=>{syncProdValLabels();drawScrollPreview();syncProdStyleButtons();});
  });
  if($("nShape"))$("nShape").addEventListener("input",markShapePreset);
  prodScrollFill(scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]));
  syncProdValLabels();renderProdLists();syncProdStyleButtons();updateNewsLogoPreview();
  bindProdStyleToggle("btnNewsBold","nBold",drawNews);
  bindProdStyleToggle("btnNewsItalic","nItalic",drawNews);
  bindProdStyleToggle("btnNewsShadow","nShadow",drawNews);
  bindProdStyleToggle("btnFunBold","fBold",drawFun);
  bindProdStyleToggle("btnFunItalic","fItalic",drawFun);
  bindProdStyleToggle("btnFunShadow","fShadow",drawFun);
  bindProdStyleToggle("btnScrollBold","scBold",drawScrollPreview);
  bindProdStyleToggle("btnScrollItalic","scItalic",drawScrollPreview);
  bindProdStyleToggle("btnScrollShadow","scShadow",drawScrollPreview);
  bindNewsLogoUI();bindListIO();bindSettingsUI();
  attachProdCanvasDrag($("cvNews"),"news",()=>drawNews());
  attachProdCanvasDrag($("cvFun"),"fun",()=>drawFun());
  attachProdCanvasDrag($("cvScroll"),"scroll",()=>drawScrollPreview());
  attachProdCanvasDrag($("cvThumb"),"thumb",()=>drawThumb());
  (function scrollProdAnim(){
    let last=0;
    function tick(t){
      if(t-last>33){
        last=t;
        if(document.getElementById("page-scroll")&&$("page-scroll").classList.contains("on")&&$("cvScroll"))
          drawScrollPreview();
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  })();
  const vl=$("btnViewList"),vt=$("btnViewThumb");
  const setView=v=>{
    state.sceneView=v;
    try{localStorage.setItem("photoshop-scene-view",v);}catch(e){}
    if(vl)vl.classList.toggle("on",v==="list");
    if(vt)vt.classList.toggle("on",v==="thumb");
    renderScenes();
  };
  if(vl)vl.addEventListener("click",()=>setView("list"));
  if(vt)vt.addEventListener("click",()=>setView("thumb"));
  try{const sv=localStorage.getItem("photoshop-scene-view");if(sv==="thumb")setView("thumb");}catch(e){}
  if($("btnSendToFun"))$("btnSendToFun").addEventListener("click",()=>sendCutTo("fun"));
  if($("btnSendToNews"))$("btnSendToNews").addEventListener("click",()=>sendCutTo("news"));
  ["nFont","fFont","tFont","scFont"].forEach(id=>{const el=$(id);if(el)el.addEventListener("input",updateFontPrev);});
  document.querySelectorAll(".btnFontAdd").forEach(b=>b.addEventListener("click",()=>{
    window.__fontSelectTarget=b.closest("#attrBlock")?"attrFont":b.closest("#page-news")?"nFont":b.closest("#page-fun")?"fFont":b.closest("#page-scroll")?"scFont":b.closest("#page-thumb")?"tFont":null;
    $("fontFile").click();
  }));
  document.querySelectorAll(".btnNoonnu").forEach(b=>b.addEventListener("click",()=>{
    window.open("https://noonnu.cc/","_blank","noopener");
    toast("눈누(noonnu.cc) 무료 폰트 사이트를 열었습니다 — 받은 폰트를 [+ 폰트 추가]로 넣으세요");
  }));
  if($("fontFile"))$("fontFile").addEventListener("change",e=>{
    const files=[...e.target.files];e.target.value="";if(files.length)addUserFontFiles(files);
  });
  document.querySelectorAll(".btnTplConvert").forEach(b=>b.addEventListener("click",()=>{
    tplConvertTarget=b.dataset.kind||"news";
    $("tplConvertFile").click();
  }));
  if($("tplConvertFile"))$("tplConvertFile").addEventListener("change",async e=>{
    const f=e.target.files[0];e.target.value="";if(!f)return;
    await convertTemplateFile(f,tplConvertTarget==="fun"?"fun":"news");
  });
  if(typeof syncUserFonts==="function")syncUserFonts();
  fetch("/api/ai/status").then(r=>r.json()).then(d=>{
    const el=$("aiGpuStatus");
    const dev=d.device||"CPU";const prov=(d.providers||["CPUExecutionProvider"]).join(", ");
    const msg=d.gpu?("⚡ AI 자동 누끼·GPU 가속: "+dev+" ("+prov+") 자동 감지 — GPU 우선 사용")
      :("AI 자동 누끼 가속: CPU 모드 ("+prov+") · 브라우저 WebGPU는 자동 사용");
    if(el)el.textContent=msg;
    const sg=$("settingsGpuStatus");if(sg)sg.textContent=msg;
  }).catch(()=>{});
  updateShortcutLabels();
  updateAttrPanel();
  drawScrollPreview();
  drawCgPvw();
  if(typeof refreshCgStatus==="function")refreshCgStatus();
}

/* =====================================================================
   v1.6.5: 스크롤 송출 시퀀스 · 인라인 편집 · 부분 서식(spans) ·
           시계 배치 옵션 · F8 전국 현재 날씨 · F9 영상 로고(무한 루프) ·
           커스텀 모양 프리셋 · 썸네일 스튜디오 대개편
   ===================================================================== */
state.draftSpans={news:{},fun:{},thumb:{}};
state.thumb={x:0,y:0,pos:"left"};

/* ---------- 1) 부분 서식(spans) 렌더링 도우미 ---------- */
function splitTwoLinesOff(x,text,maxW,maxLines){
  const src=String(text==null?"":text);
  const paras=[];let pos=0;
  for(const raw of src.split("\n")){
    const t=raw.trim();
    if(t){const at=src.indexOf(raw,pos),lead=raw.indexOf(t);paras.push({text:t,offset:Math.max(0,at+(lead>0?lead:0))});}
    pos+=raw.length+1;
  }
  const out=[];
  for(const p of paras){
    if(out.length>=maxLines)break;
    if(x.measureText(p.text).width<=maxW||out.length>=maxLines-1){out.push(p);continue;}
    const words=p.text.split(/\s+/);let l1="",l2="";
    if(words.length>1){
      for(const w of words){const trial=l1?l1+" "+w:w;if(!l1||x.measureText(trial).width<=maxW)l1=trial;else break;}
      if(l1&&l1.length<p.text.length)l2=p.text.slice(l1.length).trim();else l1="";
    }
    if(!l1){const i=Math.max(1,Math.ceil(p.text.length/2));l1=p.text.slice(0,i);l2=p.text.slice(i).trim();}
    out.push({text:l1,offset:p.offset});
    if(l2&&out.length<maxLines){const o2=p.offset+p.text.indexOf(l2,l1.length);out.push({text:l2,offset:o2<0?p.offset+l1.length:o2});}
  }
  return out;
}
function splitPlainLinesOff(text){
  const src=String(text==null?"":text),out=[];let pos=0;
  for(const raw of src.split("\n")){
    const t=raw.trim();
    if(t){const at=src.indexOf(raw,pos),lead=raw.indexOf(t);out.push({text:t,offset:Math.max(0,at+(lead>0?lead:0))});}
    pos+=raw.length+1;
  }
  return out;
}
/* 한 줄을 spans(부분 서식)에 따라 구간별로 나눠 그린다. anchorX 기준으로 align 정렬. */
function paintRichLine(x,lineText,lineOffset,anchorX,y,align,st,opts,spans){
  const text=String(lineText==null?"":lineText);
  if(!text)return 0;
  const fam=opts.family||FONT;
  const baseSize=Math.max(1,+opts.size||32);
  const baseFill=opts.fill||"#ffffff";
  const baseBold=!!st.bold;
  const baseItalic=!!st.italic;
  const off=Math.max(0,+lineOffset||0);
  let lineSpans=(Array.isArray(spans)?spans:[]).filter(s=>s&&s.end>off&&s.start<off+text.length)
    .map(s=>({start:Math.max(0,s.start-off),end:Math.min(text.length,s.end-off),color:s.color,bold:s.bold,italic:s.italic,size:s.size}));
  const runs=[];
  let cur=null;
  for(let i=0;i<text.length;i++){
    const s=spanStyleAt(lineSpans,i);
    const key=spanStyleKey(s);
    if(cur&&cur.key===key){cur.end=i+1;cur.text+=text[i];}
    else{cur={start:i,end:i+1,text:text[i],key,color:s.color,bold:s.bold,italic:s.italic,size:s.size};runs.push(cur);}
  }
  const prevAlign=x.textAlign,prevLB=x.letterSpacing,prevLineJoin=x.lineJoin;
  x.save();
  x.textAlign="left";
  x.lineJoin="round";
  if(typeof prevLB==="string")try{x.letterSpacing=st.spacing?Math.max(-4,Math.min(20,st.spacing))+"px":"0px";}catch(e){}
  const measured=runs.map(r=>{
    const bold=r.bold==null?baseBold:!!r.bold,italic=r.italic==null?baseItalic:!!r.italic;
    const size=Math.max(4,Math.round(baseSize*(r.size||1)*10)/10);
    x.font=`${italic?"italic ":""}${bold?900:800} ${size}px ${fam}`;
    return {r,bold,italic,size,w:x.measureText(r.text).width};
  });
  const total=measured.reduce((a,m)=>a+m.w,0);
  let cx=align==="center"?anchorX-total/2:align==="right"?anchorX-total:anchorX;
  for(const m of measured){
    const r=m.r,fill=r.color||baseFill;
    const single=!!opts.single;
    if(opts.doubleShadow){
      x.save();x.shadowColor="rgba(0,0,0,.55)";x.shadowBlur=Math.max(2,m.size*0.05);x.shadowOffsetX=0;x.shadowOffsetY=Math.max(3,m.size*0.06);
      x.fillStyle="rgba(0,0,0,.85)";
      x.font=`${m.italic?"italic ":""}${m.bold?900:800} ${m.size}px ${fam}`;
      x.fillText(r.text,cx,y+m.size*0.10);x.restore();
      x.save();x.fillStyle="rgba(0,0,0,.45)";
      x.font=`${m.italic?"italic ":""}${m.bold?900:800} ${m.size}px ${fam}`;
      x.fillText(r.text,cx,y+m.size*0.19);x.restore();
    }
    paintStyledText(x,r.text,cx,y,{bold:m.bold,italic:m.italic,shadow:st.shadow,line:st.line,stroke:st.stroke,spacing:st.spacing,align:"left"},{size:m.size,fill,single});
    cx+=m.w;
  }
  x.restore();
  x.textAlign=prevAlign;
  return total;
}
function getFieldSpans(type,field){
  const ov=state._renderSpansOverride;
  let spans=null;
  if(ov&&typeof ov==="object")spans=ov[field];
  else{
    const sc=designScene(type);
    if(sc)spans=(sc.spans||{})[field];
    else spans=((state.draftSpans&&state.draftSpans[type])||{})[field];
  }
  return Array.isArray(spans)?spans:[];
}
function setFieldSpans(type,field,spans){
  const srcEl=$(field);
  const txt=String((srcEl&&"value" in srcEl?srcEl.value:"")||"");
  const len=txt.length;
  const clean=normalizeSpans(spans,len||2e9,txt||undefined);
  const sc=designScene(type);
  if(sc){sc.spans=sc.spans||{};if(clean.length)sc.spans[field]=clean;else delete sc.spans[field];persistScenes();}
  else{if(!state.draftSpans)state.draftSpans={news:{},fun:{},thumb:{}};if(!state.draftSpans[type])state.draftSpans[type]={};
    if(clean.length)state.draftSpans[type][field]=clean;else delete state.draftSpans[type][field];}
  return clean;
}

/* ---------- 2) 디자인 요소(텍스트·도형·이미지·스티커) — 부분 서식·회전·외곽선·이중 그림자 ---------- */
function defaultElement(kind){
  const e={id:newElementId(),kind:kind||"text",x:560,y:620,w:800,h:110,
    text:"새 자막 텍스트",font:"Pretendard",size:72,bold:true,italic:false,
    color:"#ffffff",bg:"#0d2658",bgAlpha:kind==="text"?0.9:0.95,radius:16,
    borderColor:"#ffffff",borderW:0,shadow:kind==="text",align:"left",opacity:1,
    spacing:0,rotate:0,outlineColor:"#ffffff",outlineW:0,doubleShadow:false,highlight:"",sticker:"",spans:[],imgSrc:""};
  if(kind==="rect"){e.x=360;e.y=760;e.w=1200;e.h=150;e.bg="#0d2658";e.bgAlpha=0.95;e.radius=18;e.text="";}
  if(kind==="image"){e.x=660;e.y=560;e.w=600;e.h=340;e.bgAlpha=0;e.radius=0;e.text="";}
  if(kind==="sticker"){e.x=80;e.y=60;e.w=200;e.h=84;e.bg="#d92d20";e.bgAlpha=1;e.radius=14;e.text="속보";e.color="#ffffff";
    e.font="Black Han Sans";e.size=54;e.bold=true;e.shadow=true;e.align="center";e.sticker="badge";e.borderW=0;}
  return e;
}
const SIL_CACHE=new Map();
function stickerSilhouette(src,oc){
  const key=String(src).slice(0,80)+"|"+oc;
  let hit=SIL_CACHE.get(key);if(hit)return hit;
  if(isVideoSrc(src))return null;
  const g=gifState(src);
  if(!g||!g.img||!g.img.complete||!g.img.naturalWidth)return null;
  const im=g.img;
  const c=mkCanvas(im.naturalWidth,im.naturalHeight),cx=c.getContext("2d");
  cx.drawImage(im,0,0);
  cx.globalCompositeOperation="source-in";cx.fillStyle=oc||"#ffffff";cx.fillRect(0,0,c.width,c.height);
  SIL_CACHE.set(key,c);
  if(SIL_CACHE.size>24)SIL_CACHE.delete(SIL_CACHE.keys().next().value);
  return c;
}
function drawStickerOutline(x,src,bx,by,bw,bh,ow,oc){
  if(!(ow>0)||!src)return false;
  const sil=stickerSilhouette(src,oc);if(!sil)return false;
  x.save();x.shadowColor="transparent";x.shadowBlur=0;
  const steps=Math.max(10,Math.min(32,Math.ceil(ow/2)));
  for(let i=0;i<steps;i++){
    const a=i/steps*Math.PI*2;
    x.drawImage(sil,bx+Math.cos(a)*ow,by+Math.sin(a)*ow,bw,bh);
  }
  x.restore();return true;
}
function drawStickerShape(x,el,bx,by,bw,bh,rad){
  const bg=el.bg||"#d92d20",alpha=el.bgAlpha==null?1:+el.bgAlpha;
  const kind=el.sticker||"badge";
  x.save();
  if(kind==="arrow"){
    const a=Math.min(bw,bh)*0.46,shaftH=bh*0.5,cy=by+bh/2;
    x.beginPath();
    x.moveTo(bx,cy-shaftH/2);x.lineTo(bx+bw-a,cy-shaftH/2);x.lineTo(bx+bw-a,by);
    x.lineTo(bx+bw,cy);x.lineTo(bx+bw-a,by+bh);x.lineTo(bx+bw-a,cy+shaftH/2);
    x.lineTo(bx,cy+shaftH/2);x.closePath();
    if(alpha>0){x.fillStyle=hexToRgba(bg,alpha);x.fill();}
    if((+el.borderW||0)>0){x.strokeStyle=el.borderColor||"#ffffff";x.lineWidth=+el.borderW;x.lineJoin="round";x.stroke();}
  }else if(kind==="circle"){
    x.beginPath();x.ellipse(bx+bw/2,by+bh/2,bw/2,bh/2,0,0,Math.PI*2);
    if(alpha>0){x.fillStyle=hexToRgba(bg,alpha);x.fill();}
    const lw=Math.max(4,+el.borderW||8);x.strokeStyle=el.borderColor||"#ff2d2d";x.lineWidth=lw;x.stroke();
  }else if(kind==="box"){
    rr(x,bx,by,bw,bh,rad);
    if(alpha>0){x.fillStyle=hexToRgba(bg,alpha);x.fill();}
    const lw=Math.max(3,+el.borderW||8);x.strokeStyle=el.borderColor||"#ffe600";x.lineWidth=lw;x.stroke();
  }else{
    if(alpha>0){x.fillStyle=hexToRgba(bg,alpha);rr(x,bx,by,bw,bh,rad);x.fill();}
    if((+el.borderW||0)>0){x.strokeStyle=el.borderColor||"#ffffff";x.lineWidth=+el.borderW;rr(x,bx,by,bw,bh,rad);x.stroke();}
  }
  x.restore();
}
function drawDesignElement(x,el){
  if(!el)return;
  x.save();
  x.globalAlpha=Math.max(0,Math.min(1,el.opacity==null?1:+el.opacity));
  const bx=+el.x||0,by=+el.y||0,bw=Math.max(4,+el.w||4),bh=Math.max(4,+el.h||4);
  const rot=(+el.rotate||0)*Math.PI/180;
  if(rot){x.translate(bx+bw/2,by+bh/2);x.rotate(rot);x.translate(-(bx+bw/2),-(by+bh/2));}
  const rad=Math.max(0,Math.min(+el.radius||0,Math.min(bw,bh)/2));
  const bAlpha=el.bgAlpha==null?1:+el.bgAlpha;
  const hasBox=(el.kind==="rect")||(el.kind==="text")||el.kind==="sticker";
  const doubleSh=!!el.doubleShadow;
  // 형광펜 바 (글자 뒤 강조)
  if(el.highlight&&el.kind!=="image"&&el.kind!=="sticker"){
    x.save();
    x.fillStyle=hexToRgba(el.highlight,0.82);
    rr(x,bx+bw*0.02,by+bh*0.50,bw*0.96,Math.max(6,bh*0.44),Math.max(2,bh*0.08));x.fill();
    x.restore();
  }
  if(hasBox&&el.kind!=="sticker"&&el.bg&&bAlpha>0){
    x.save();
    if(el.shadow||doubleSh){
      x.shadowColor="rgba(0,0,0,.55)";x.shadowBlur=Math.max(4,Math.min(bw,bh)*(doubleSh?0.16:0.10));
      x.shadowOffsetX=doubleSh?Math.max(3,bh*0.05):0;x.shadowOffsetY=Math.max(3,bh*(doubleSh?0.10:0.04));
    }
    x.fillStyle=hexToRgba(el.bg,bAlpha);
    rr(x,bx,by,bw,bh,rad);x.fill();
    x.restore();
    if(doubleSh){
      x.save();x.strokeStyle="rgba(0,0,0,.55)";x.lineWidth=Math.max(3,bh*0.05);
      rr(x,bx+bh*0.05,by+bh*0.10,bw,bh,rad);x.stroke();x.restore();
    }
  }
  if(el.kind==="sticker"){
    x.save();
    if(el.shadow||doubleSh){x.shadowColor="rgba(0,0,0,.65)";x.shadowBlur=doubleSh?26:16;x.shadowOffsetX=0;x.shadowOffsetY=doubleSh?12:7;}
    drawStickerShape(x,el,bx,by,bw,bh,rad);
    x.restore();
    if(el.sticker==="badge"||!el.sticker){
      const text=String(el.text==null?"":el.text);
      if(text){
        const fam=el.font||"Black Han Sans";
        const single=!MULTIWEIGHT_FONTS.has(fam);
        let size=Math.max(10,+el.size||54);
        x.font=`${el.italic?"italic ":""}${el.bold?900:800} ${size}px ${fontFamily(fam)}`;
        const tw=Math.max(1,x.measureText(text.split("\n")[0]||text).width);
        const maxW=Math.max(10,bw-24);
        if(tw>maxW)size=Math.max(8,Math.floor(size*maxW/tw));
        x.textBaseline="middle";
        const st={bold:!!el.bold,italic:!!el.italic,shadow:!!el.shadow,line:el.borderColor||"#101820",stroke:+el.borderW||0,spacing:+el.spacing||0,align:"center"};
        const lines=splitPlainLinesOff(text);
        const lh=size*1.14,tot=lh*lines.length;
        lines.forEach((ln,i)=>{
          paintRichLine(x,ln.text,ln.offset,bx+bw/2,by+bh/2-tot/2+lh*(i+0.5),"center",st,
            {size,fill:el.color||"#ffffff",single,family:fontFamily(fam),doubleShadow:doubleSh},el.spans||[]);
        });
      }
    }
  }else if(el.kind==="image"){
    if(el.shadow||doubleSh){
      x.save();x.shadowColor="rgba(0,0,0,.65)";x.shadowBlur=doubleSh?40:28;x.shadowOffsetX=doubleSh?10:0;x.shadowOffsetY=doubleSh?18:10;
      x.fillStyle="rgba(0,0,0,.02)";rr(x,bx,by,bw,bh,rad);x.fill();x.restore();
    }
    if(el.imgSrc){
      const ow=Math.max(0,+el.outlineW||0);
      if(ow>0)drawStickerOutline(x,el.imgSrc,bx,by,bw,bh,ow,el.outlineColor||"#ffffff");
      if(rad>0){x.save();rr(x,bx,by,bw,bh,rad);x.clip();drawBitmapOrImage(x,el.imgSrc,bx,by,bw,bh);x.restore();}
      else drawBitmapOrImage(x,el.imgSrc,bx,by,bw,bh);
    }
  }else if(el.kind==="text"){
    const text=String(el.text==null?"":el.text);
    const lines=splitPlainLinesOff(text);
    const fam=el.font||"Pretendard";
    const single=!MULTIWEIGHT_FONTS.has(fam);
    let size=Math.max(8,+el.size||72);
    const padX=Math.min(bw*0.08,40);
    x.font=`${el.italic?"italic ":""}${el.bold?900:800} ${size}px ${fontFamily(fam)}`;
    try{x.letterSpacing=Math.max(-4,Math.min(24,+el.spacing||0))+"px";}catch(e){}
    let widest=0;
    for(const ln of lines)widest=Math.max(widest,x.measureText(ln.text).width);
    const maxW=Math.max(10,bw-padX*2);
    let fitScale=1;
    if(widest>maxW)fitScale=Math.max(0.22,maxW/widest);
    const maxH=Math.max(10,bh-6);
    if(size*1.18*lines.length*fitScale>maxH)fitScale=Math.min(fitScale,Math.max(0.22,maxH/(size*1.18*lines.length)));
    if(fitScale<1)size=Math.max(6,Math.floor(size*fitScale));
    try{x.letterSpacing="0px";}catch(e){}
    x.textBaseline="middle";
    const lh=size*1.18,totalH=lh*lines.length;
    const align=el.align||"left";
    const tx=align==="center"?bx+bw/2:align==="right"?bx+bw-padX:bx+padX;
    const st={bold:!!el.bold,italic:!!el.italic,shadow:!!el.shadow,line:el.borderColor||"#101820",
      stroke:+el.borderW||0,spacing:+el.spacing||0,align};
    lines.forEach((ln,i)=>{
      const py=by+bh/2-totalH/2+lh*(i+0.5);
      paintRichLine(x,ln.text,ln.offset,tx,py,align,st,
        {size,fill:el.color||"#ffffff",single,family:fontFamily(fam),doubleShadow:doubleSh},el.spans||[]);
    });
  }
  if((+el.borderW||0)>0&&el.kind!=="text"&&el.kind!=="sticker"){
    x.save();x.strokeStyle=el.borderColor||"#ffffff";x.lineWidth=+el.borderW||0;
    const lw=x.lineWidth/2;rr(x,bx+lw,by+lw,Math.max(1,bw-lw*2),Math.max(1,bh-lw*2),Math.max(0,rad-lw));x.stroke();x.restore();
  }
  x.restore();
}

/* ---------- 3) 예능자막 글자 — 부분 서식(spans) 포함 ---------- */
function drawFunText(x,linesIgnored,W,H){
  const famName=$("fFont").value||"Black Han Sans";
  FONT=fontFamily(famName);
  const st=textStyleFromIds("f");
  const single=!MULTIWEIGHT_FONTS.has(famName);
  const fill=$("fFill").value||"#ffe600";
  const size=+$("fSize").value,stroke=+$("fStroke").value;
  const cx=W*+$("fX").value/100,cy=H*+$("fY").value/100;
  const rawLines=splitPlainLinesOff($("fText").value);
  if(!rawLines.length)return;
  const spans=getFieldSpans("fun","fText");
  x.save();x.translate(cx,cy);x.rotate(+$("fRot").value*Math.PI/180);
  try{x.letterSpacing=Math.max(-4,Math.min(20,st.spacing||0))+"px";}catch(e){}
  const weight=st.bold?900:800;
  x.font=`${st.italic?"italic ":""}${weight} ${size}px ${FONT}`;
  x.textAlign=st.align==="center"?"center":st.align==="right"?"right":"left";x.textBaseline="middle";
  const lh=size*1.16,totalH=lh*rawLines.length;
  const maxW=Math.max(...rawLines.map(l=>x.measureText(l.text).width));
  if(FUN_STYLES[state.funTpl]&&FUN_STYLES[state.funTpl].bubble&&size>0){
    x.fillStyle="rgba(255,255,255,.97)";
    rr(x,-maxW/2-56,-totalH/2-40,maxW+112,totalH+80,44);x.fill();
    x.beginPath();x.moveTo(-40,totalH/2+36);x.lineTo(30,totalH/2+36);x.lineTo(-6,totalH/2+104);x.closePath();x.fill();
  }
  const anchor=st.align==="center"?0:st.align==="right"?maxW/2:-maxW/2;
  rawLines.forEach((ln,i)=>{
    const yy=-totalH/2+lh*(i+.5);
    paintRichLine(x,ln.text,ln.offset,anchor,yy,st.align==="left"?"left":st.align,
      {bold:st.bold,italic:st.italic,shadow:st.shadow,line:$("fLine").value,stroke,spacing:st.spacing,align:st.align},
      {size,fill,single,family:FONT},spans);
  });
  x.restore();
}

/* ---------- 4) 스크롤 송출 시퀀스: TAKE → 앞 로고·배경 대기 → [▶ 스크롤 재생] N회 반복 → 자동 아웃 ---------- */
state.scrollSeq={sceneId:null,phase:"idle",startedAt:0,repeats:2};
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
let scrollScratch=null;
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
function scrollSeqBeginLead(scene){
  if(!scene)return;
  const reps=Math.max(1,Math.min(5,Math.round(+((scene.fields||{}).scRepeat||2))));
  state.scrollSeq={sceneId:scene.id,phase:"lead",startedAt:Date.now(),repeats:reps};
  updateScrollSeqUI();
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
  toast("▶ 스크롤 재생 — "+reps+"회 반복 후 자동으로 아웃됩니다 ("+where+")");
  drawCgPvw();
  return true;
}
function scrollSeqReset(){
  state.scrollSeq={sceneId:null,phase:"idle",startedAt:0,repeats:2};
  updateScrollSeqUI();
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
  const isPgm=!!(s.sceneId&&state.cgPgmId===s.sceneId);
  if(isPgm){
    state.cgPgm=-1;state.cgPgmId=null;state.cgPgmHeld=null;state.cgPgmLast=null;
    if(state.cgRunning){try{cgPost("/api/cg/clear",{fade:+$("cgFade").value}).then(d=>{if(d)cgStatusText(d);}).catch(()=>{});}catch(e){}}
  }
  updateScrollSeqUI(now);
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
  if(!s||s.phase!=="playing")return;
  scrollSeqAutoOut(s.sceneId,now==null?Date.now():now);
}
function drawScrollScene(cv,now,opts){
  const x=cv.getContext("2d"),W=1920,H=1080;
  if(cv.width!==W)cv.width=W;if(cv.height!==H)cv.height=H;
  x.clearRect(0,0,W,H);
  if(opts&&opts.preview){x.fillStyle="#000";x.fillRect(0,0,W,H);}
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
    const base=(state.overlay&&state.overlay.tickerStart)?state.overlay.tickerStart:Date.now();
    const elapsed=(now!=null?(now-base):1500);
    offset=((elapsed/1000*B.speedPx)%B.span+B.span)%B.span;
  }
  const prelay=(cv.id==="cvScroll"&&!sceneId)?previewLayoutFor("scroll"):null;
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
  if(staticShot||!(sceneId&&seq&&seq.phase==="lead")){
    x.save();x.beginPath();x.rect(labW,y,W-labW,bandH);x.clip();
    try{x.letterSpacing=B.spacing+"px";}catch(e){}
    x.font=`${st.italic?"italic ":""}${B.weight} ${B.size}px ${FF}`;x.textAlign="left";x.textBaseline="middle";
    let tx;
    if(staticShot)tx=labW+28;                 // 정지 미리보기: 문구 첫머리가 라벨 오른쪽에서 시작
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
  x.textAlign="left";x.textBaseline="alphabetic";
  if(prelay)previewTransformEnd(x,prelay);
  if(opts&&opts.preview)drawSafeAreaGuide(x,W,H);
}
$("btnScrollPlay").addEventListener("click",()=>scrollSeqPlay());
if($("btnScrollPlayProd"))$("btnScrollPlayProd").addEventListener("click",()=>scrollSeqPlay());
if($("btnScrollStop"))$("btnScrollStop").addEventListener("click",()=>scrollSeqStopNow());
if($("btnScrollPlayBig"))$("btnScrollPlayBig").addEventListener("click",()=>scrollSeqPlay());
if($("btnScrollStopBig"))$("btnScrollStopBig").addEventListener("click",()=>scrollSeqStopNow());
updateScrollSeqUI();
setInterval(()=>scrollSeqTick(Date.now()),120);

/* ---------- 5) F9 로고: 영상(WebM/MOV/MP4) 무한 루프 ---------- */
const VIDEO_STATES=new Map();
function isVideoSrc(src){return !!src&&(/^data:video\//i.test(src)||/\.(webm|mp4|mov)(\?|#|$)/i.test(String(src)));}
function isVideoFile(f){return !!(f&&(/\.(webm|mp4|mov)$/i.test(f.name||"")||/^video\//i.test(f.type||"")));}
function videoState(src){
  if(!src)return null;
  let v=VIDEO_STATES.get(src);
  if(v)return v;
  const el=document.createElement("video");
  el.muted=true;el.defaultMuted=true;el.loop=true;el.autoplay=true;el.playsInline=true;el.preload="auto";
  el.setAttribute("muted","");el.setAttribute("playsinline","");el.setAttribute("autoplay","");el.setAttribute("loop","");
  v={src,el,w:0,h:0,ready:false,loop:true,muted:true,autoplay:true};
  VIDEO_STATES.set(src,v);
  const kick=()=>{try{const p=el.play();if(p&&p.catch)p.catch(()=>{});}catch(e){}};
  const ready=()=>{
    v.ready=true;v.w=el.videoWidth||0;v.h=el.videoHeight||0;kick();
    if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
    if(typeof drawNews==="function"&&$("page-news")&&$("page-news").classList.contains("on"))drawNews();
    if(typeof sceneThumbCache!=="undefined")sceneThumbCache.clear();
  };
  el.addEventListener("loadeddata",ready);el.addEventListener("canplay",ready);el.addEventListener("playing",ready);
  el.addEventListener("error",()=>{v.error=true;});
  el.src=src;
  try{el.load();kick();}catch(e){}
  return v;
}
function drawBitmapOrImage(ctx,src,x,y,w,h){
  if(!src)return false;
  if(isVideoSrc(src)){
    const v=videoState(src);
    if(v&&v.el&&v.el.readyState>=2&&v.el.videoWidth>0){
      try{ctx.drawImage(v.el,x,y,w,h);return true;}catch(e){}
    }
    return false;
  }
  const g=gifState(src);
  if(!g)return false;
  if(g.isGif&&g.ready&&g.bitmaps&&g.bitmaps.length){
    const now=performance.now();g.lastUsed=now;g.graceUntil=now+GIF_LIMITS.evictGraceMs;
    const idx=gifCurrentIndex(g,now);
    const bm=g.bitmaps[idx]||g.bitmaps.find(Boolean);
    if(bm){ctx.drawImage(bm,x,y,w,h);return true;}
  }
  if(g.img&&g.img.complete&&g.img.naturalWidth>0){ctx.drawImage(g.img,x,y,w,h);return true;}
  return false;
}
/* v1.6.11: 방송송출(PGM)의 단일 로고 오버레이는 제거 — 로고는 🏷️ 로고송출 탭의
   로고 아이템(state.logoItems)과 별도 DeckLink Fill/Key 출력(LOGO_OUT)이 맡는다. */

/* ---------- 6) 시계(F7) 레이아웃 배치 옵션 · 요일 ---------- */
function clockDesign(){
  const val=(id,d)=>{const e=$(id);return e&&e.value!==""&&e.value!=null?e.value:d;};
  const chk=(id,d)=>{const e=$(id);return e?!!e.checked:d;};
  return {
    clockFont:val("ovClockFont","Pretendard"),
    size:+val("ovClockSize",54)||54,
    color:val("ovClockColor","#ffffff"),
    bg:val("ovClockBg","#081428"),
    bgAlpha:($("ovClockBgAlpha")?(+$("ovClockBgAlpha").value)/100:0.9),
    radius:+val("ovClockRadius",16)||0,
    format:val("ovClockFormat","hms24"),
    showDate:chk("ovClockDate",true),
    border:chk("ovClockBorder",true),
    clockLayout:clockLayoutMode(val("ovClockLayout","clockDate")),
    showWeekday:chk("ovClockWeekday",true),
    dateSize:(()=>{const n=+val("ovClockDateSize",0);return isFinite(n)&&n>0?Math.max(8,Math.min(120,n)):0;})(),
    timeDx:(()=>{const n=+val("ovClockTimeDx",0);return isFinite(n)?n:0;})(),
    timeDy:(()=>{const n=+val("ovClockTimeDy",0);return isFinite(n)?n:0;})(),
    dateDx:(()=>{const n=+val("ovClockDateDx",0);return isFinite(n)?n:0;})(),
    dateDy:(()=>{const n=+val("ovClockDateDy",0);return isFinite(n)?n:0;})(),
    _val:null,
  };
}
/* v1.6.6: 두 줄 높이를 계산해 자동 축소·배분(clockLayoutPlan) — 크기 54/60/80/96 × 형식 × 요일 × 배치에서
   글자가 서로 겹치거나 하단 테두리에 닿지 않는다. 날짜·시간은 개별 크기(dateSize)와 오프셋(dx/dy)으로 따로 조절. */
let _clockHitCtx=null;
function clockHitMeasureCtx(){
  if(!_clockHitCtx){const c=document.createElement("canvas");c.width=4;c.height=4;_clockHitCtx=c.getContext("2d");}
  return _clockHitCtx;
}
function clockPlanForDesign(c,now){
  const d=new Date((now||Date.now())+state.overlay.clockOffset);
  const pad=n=>String(n).padStart(2,"0");
  const h24=d.getHours(),mi=pad(d.getMinutes()),se=pad(d.getSeconds());
  let time;
  if(c.format==="hm24")time=pad(h24)+":"+mi;
  else if(c.format==="hms12"){const hh=h24%12||12;time=(h24<12?"오전 ":"오후 ")+pad(hh)+":"+mi+":"+se;}
  else if(c.format==="hm12"){const hh=h24%12||12;time=(h24<12?"오전 ":"오후 ")+pad(hh)+":"+mi;}
  else time=pad(h24)+":"+mi+":"+se;
  const date=clockDateString(d,c.showWeekday!==false);
  const bw=300,bh=120,fam=fontFamily(c.clockFont);
  const layout=clockLayoutMode(c.clockLayout);
  const size=Math.max(8,Math.min(120,+c.size||54));
  const sx=clockHitMeasureCtx();
  const measure=(txt,wt,fs)=>{sx.font=`${wt} ${fs}px ${fam}`;return sx.measureText(txt).width;};
  const plan=clockLayoutPlan({w:bw,h:bh,size,dateSize:c.dateSize||0,
    timeDx:c.timeDx||0,timeDy:c.timeDy||0,dateDx:c.dateDx||0,dateDy:c.dateDy||0,
    time,date,showDate:c.showDate,layout,measure});
  return {plan,bw,bh,fam,layout,size,time,date};
}
/* 시계 상자(오버레이 rect) 안에서 시간/날짜 글자 행의 캔버스 좌표 영역 — PVW/PGM 직접 드래그 히트 검사용 */
function clockRowBoxes(r,now){
  const c=clockDesign();
  const {plan,bw,bh,fam}=clockPlanForDesign(c,now);
  const sx=r.w/bw,sy=r.h/bh,ctx=clockHitMeasureCtx();
  return plan.rows.map(row=>{
    ctx.font=`${row.weight} ${row.fontSize}px ${fam}`;
    const tw=ctx.measureText(row.text).width;
    const x0=row.align==="center"?row.x-tw/2:row.align==="right"?row.x-tw:row.x;
    return {role:row.role,x:r.x+x0*sx,y:r.y+(row.y-row.fontSize*0.52)*sy,w:tw*sx,h:row.fontSize*1.04*sy};
  });
}
function hitClockRow(r,p,now){
  const boxes=clockRowBoxes(r,now);
  for(const b of boxes){
    if(p.x>=b.x-4&&p.x<=b.x+b.w+4&&p.y>=b.y-4&&p.y<=b.y+b.h+4)return b.role;
  }
  return null;
}
function drawClockBox(x,r,now){
  const c=clockDesign();
  const bw=300,bh=120,rad=Math.max(0,Math.min(60,+c.radius||0));
  const {plan,fam}=clockPlanForDesign(c,now);
  x.save();x.translate(r.x,r.y);x.scale(r.w/bw,r.h/bh);
  if(c.bgAlpha>0){x.fillStyle=hexToRgba(c.bg,c.bgAlpha);rr(x,0,0,bw,bh,rad);x.fill();}
  if(c.border){x.strokeStyle="rgba(143,208,255,.55)";x.lineWidth=2;rr(x,1,1,bw-2,bh-2,Math.max(0,rad-1));x.stroke();}
  x.textBaseline="middle";
  try{x.letterSpacing="0px";}catch(e){}
  for(const row of plan.rows){
    x.font=`${row.weight} ${row.fontSize}px ${fam}`;
    x.textAlign=row.align;x.fillStyle=c.color;
    x.globalAlpha=row.role==="date"?0.88:1;
    x.fillText(row.text,row.x,row.y);
  }
  x.globalAlpha=1;x.restore();
}

/* ---------- 7) F8 전국 현재 날씨 상시 레이어 ---------- */
const WEATHER_CITY_LIST=[["ulsan","울산"],["busan","부산"],["seoul","서울"],["incheon","인천"],["daejeon","대전"],
  ["daegu","대구"],["gwangju","광주"],["jeju","제주"],["chuncheon","춘천"],["jeonju","전주"]];
const WEATHER_CONFIG_KEY="photoshop-weather-config";
function weatherConfig(){
  let c=null;try{c=loadStore(WEATHER_CONFIG_KEY,null);}catch(e){}
  const intervalMin=Math.max(1,Math.min(180,Math.round(+(c&&c.intervalMin)||10)));
  let ids=Array.isArray(c&&c.cityIds)?c.cityIds.filter(id=>WEATHER_CITY_LIST.some(x=>x[0]===id)):[];
  if(!ids.length)ids=WEATHER_CITY_LIST.map(x=>x[0]);
  ids=[...new Set(ids)];
  return {intervalMin,cityIds:ids};
}
function saveWeatherConfig(cfg){
  const c=weatherConfig();
  let ids=cfg&&Array.isArray(cfg.cityIds)?[...new Set(cfg.cityIds.filter(id=>WEATHER_CITY_LIST.some(x=>x[0]===id)))]:c.cityIds;
  if(!ids.length)ids=c.cityIds;
  const next={intervalMin:Math.max(1,Math.min(180,Math.round(+(cfg&&cfg.intervalMin)||c.intervalMin))),cityIds:ids};
  saveStore(WEATHER_CONFIG_KEY,next);
  return next;
}
state.weather={cities:[],updated:0,source:"",rotIdx:0,rotTick:null,lastRotate:Date.now(),loading:false,error:"",ok:false,offline:false,fetchedAt:0};
function weatherDesign(){
  const val=(id,d)=>{const e=$(id);return e&&e.value!==""&&e.value!=null?e.value:d;};
  const chk=(id,d)=>{const e=$(id);return e?!!e.checked:d;};
  return {weatherFont:val("ovWeatherFont","Pretendard"),weatherSize:+val("ovWeatherSize",44)||44,
    weatherColor:val("ovWeatherColor","#ffffff"),weatherBg:val("ovWeatherBg","#06203a"),
    weatherBgAlpha:($("ovWeatherBgAlpha")?(+$("ovWeatherBgAlpha").value)/100:0.88),
    weatherRadius:+val("ovWeatherRadius",16)||0,
    weatherBorder:chk("ovWeatherBorder",true),
    weatherLayout:weatherLayoutMode(val("ovWeatherLayout","twoline"))};
}
function weatherCacheSave(){
  if(!state.weather.ok||!state.weather.cities.some(c=>c&&c.temp!=null))return;   // 폴백/가짜 값은 캐시에 저장하지 않는다
  try{saveStore("photoshop-weather-cache",{cities:state.weather.cities,updated:state.weather.updated,source:state.weather.source,ok:true});}catch(e){}
}
function weatherCacheLoad(){
  const c=loadStore("photoshop-weather-cache",null);
  if(c&&Array.isArray(c.cities)&&c.cities.length&&c.cities.some(x=>x&&x.temp!=null)){
    state.weather.cities=c.cities;state.weather.updated=c.updated||0;state.weather.source=c.source||"cache";state.weather.ok=true;
  }
}
function weatherFreshnessNow(now){return weatherFreshness(state.weather.updated,now==null?Date.now():now,WEATHER_MAX_AGE_MS);}
function weatherVisibleCities(){
  const cfg=weatherConfig();
  const all=(state.weather.cities&&state.weather.cities.length)?state.weather.cities
    :WEATHER_CITY_LIST.map(([id,name])=>({id,name,temp:null,label:"알 수 없음",icon:"--"}));
  const out=[];
  for(const id of cfg.cityIds){const c=all.find(x=>x&&x.id===id);if(c)out.push(c);}
  return out.length?out:all;
}
function updateWeatherStatusUI(now){
  const st=$("ovWeatherStatus"),cfg=weatherConfig(),fr=weatherFreshnessNow(now),list=weatherVisibleCities();
  if(st){
    if(fr.fresh){
      const d=new Date(state.weather.updated),hh=String(d.getHours()).padStart(2,"0"),mm=String(d.getMinutes()).padStart(2,"0");
      const src=state.weather.source==="open-meteo"?"Open-Meteo":state.weather.source==="fallback"?"오프라인":state.weather.source==="last"?"마지막 정상 값":"캐시";
      st.textContent=(state.weather.offline?"⚠ 오프라인 · ":"")+src+" · "+hh+":"+mm+" 갱신 ("+fr.ageMin+"분 전) · "+cfg.intervalMin+"분마다 자동 · 도시 "+list.length+"곳";
      st.dataset.state=state.weather.offline?"offline":"ok";
    }else{
      st.textContent=(state.weather.offline?"⚠ 오프라인 — ":"")+(fr.missing?"정상 날씨 데이터가 없습니다":"데이터가 오래됨 ("+fr.ageMin+"분 전, 30분 초과)")+" · 방송 화면에는 기온 대신 --℃ 표시";
      st.dataset.state=fr.missing?"offline":"stale";
    }
  }
  const chip=$("weatherDataChip");
  if(chip){
    const on=!!($("ovWeatherOn")&&$("ovWeatherOn").checked);
    chip.textContent=!on?"날씨: 꺼짐":(fr.fresh?(state.weather.offline?"날씨: 오프라인(정상 값 표시)":"날씨: 정상"):(fr.missing?"날씨: 데이터 없음(--℃)":"날씨: 오래됨(--℃)"));
    chip.dataset.state=!on?"off":(fr.fresh?"ok":"stale");
  }
}
function updateOverlayDataStatusUI(now){
  updateWeatherStatusUI(now);
  const ck=$("clockDataChip");
  if(ck){
    const on=!!($("ovClockOn")&&$("ovClockOn").checked),src=state.overlay.clockSource||"pc";
    ck.textContent=!on?"시계: 꺼짐":(src==="naver"?"시계: 네이버 시간 연동":("시계: PC 시간 기준"+(state.overlay.clockSyncFailed?" (오프라인)":"")));
    ck.dataset.state=!on?"off":(src==="naver"?"ok":"stale");
  }
  if(typeof updateLogoRemoteUI==="function")updateLogoRemoteUI();
}
async function fetchWeather(force,announce){
  if(state.weather.loading)return state.weather;
  state.weather.loading=true;
  const st=$("ovWeatherStatus");
  if(st&&force)st.textContent="날씨 새로고침 중…";
  try{
    const r=await fetch("/api/weather"+(force?"?force=1":""));
    const d=await r.json();
    const isReal=d&&d.ok!==false&&!d.fallback&&Array.isArray(d.cities)&&d.cities.length&&d.cities.some(c=>c&&c.temp!=null);
    if(isReal){
      const src=d.source||"open-meteo";
      const serverMs=(+d.updated_at||0)*1000;
      const newer=src==="open-meteo"||!state.weather.ok||!state.weather.updated||serverMs>=state.weather.updated;
      if(newer){
        state.weather.cities=d.cities;
        state.weather.updated=serverMs||Date.now();
        state.weather.source=src;
        state.weather.ok=true;
        weatherCacheSave();
      }
      state.weather.offline=src==="last";
      state.weather.error=d.error||"";
      state.weather.fetchedAt=Date.now();
    }else{
      // 오프라인/실패: 마지막 정상 캐시를 덮어쓰지 않는다
      state.weather.offline=true;
      state.weather.error=(d&&d.error)||"오프라인";
      const hasCache=state.weather.ok&&state.weather.cities.some(c=>c&&c.temp!=null)&&state.weather.updated>0;
      if(!hasCache){
        state.weather.cities=(d&&Array.isArray(d.cities)&&d.cities.length)
          ?d.cities.map(c=>Object.assign({},c,{temp:null,label:"알 수 없음",icon:"--"}))
          :WEATHER_CITY_LIST.map(([id,name])=>({id,name,temp:null,label:"알 수 없음",icon:"--"}));
        state.weather.updated=0;state.weather.ok=false;state.weather.source="fallback";
      }
    }
  }catch(err){
    state.weather.offline=true;
    state.weather.error=String(err&&err.message||err);
  }finally{
    state.weather.loading=false;
    updateWeatherStatusUI();
    try{drawCgPvw(true);}catch(e){}
  }
  if(announce){
    const fr=weatherFreshnessNow();
    toast(fr.fresh?("전국 날씨 새로고침 완료 ("+(state.weather.source||"")+")"):"날씨를 불러오지 못했습니다 — 방송에는 --℃ 로 표시합니다");
  }
  return state.weather;
}
function ensureWeatherLoaded(force){return fetchWeather(!!force,!!force);}
function currentWeatherCity(){
  const mode=($("ovWeatherMode")&&$("ovWeatherMode").value)||"rotate";
  const cid=($("ovWeatherCity")&&$("ovWeatherCity").value)||"ulsan";
  const list=weatherVisibleCities();
  return weatherDisplayCity(list,mode,cid,state.weather.rotIdx)||list[0]||{id:"",name:"",temp:null,label:"알 수 없음",icon:"--"};
}
function weatherBoxModel(now){
  const city=currentWeatherCity();
  const fr=weatherFreshnessNow(now);
  const view=weatherViewFor(city,fr);
  return {city,freshness:fr,view};
}
function drawWeatherBox(x,r,now){
  const m=weatherBoxModel(now),c=weatherDesign();
  const layout=weatherLayoutMode(c.weatherLayout);
  const ubcStyle=layout==="ubc2col";
  const base=(typeof weatherLayoutBase==="function")?weatherLayoutBase(layout):{w:420,h:120};
  const bw=base.w,bh=base.h,rad=Math.max(0,Math.min(60,+c.weatherRadius||0));
  const fam=fontFamily(c.weatherFont);
  x.save();x.translate(r.x,r.y);x.scale(r.w/bw,r.h/bh);
  /* v1.6.12: UBC 2열 스타일은 파란 배경 박스·테두리 없이 투명 배경 위 깔끔한 흰 글자 + | 구분선 */
  if(!ubcStyle&&c.weatherBgAlpha>0){x.fillStyle=hexToRgba(c.weatherBg,c.weatherBgAlpha);rr(x,0,0,bw,bh,rad);x.fill();}
  if(!ubcStyle&&c.weatherBorder!==false){
    x.strokeStyle=m.freshness.fresh?"rgba(143,208,255,.55)":"rgba(255,180,90,.75)";x.lineWidth=2;
    rr(x,1,1,bw-2,bh-2,Math.max(0,rad-1));x.stroke();
  }
  const size=Math.max(12,Math.min(120,+c.weatherSize||44));
  const v=m.view;
  const measure=(txt,wt,fs)=>{x.font=`${wt} ${fs}px ${fam}`;return x.measureText(String(txt==null?"":txt)).width;};
  const plan=(typeof weatherLayoutPlan==="function")
    ?weatherLayoutPlan({w:bw,h:bh,size,layout,name:v.name,tempText:v.tempText,label:v.label,icon:v.icon,measure})
    :null;
  x.textBaseline="middle";try{x.letterSpacing="0px";}catch(e){}
  if(plan){
    if(ubcStyle){
      drawUbcPlan(x,plan,c.weatherColor,fam,{});
    }else{
      for(const row of plan.rows){
        x.font=`${row.weight} ${row.fontSize}px ${fam}`;
        x.textAlign=row.align;x.globalAlpha=row.alpha;
        x.fillStyle=c.weatherColor;
        x.fillText(row.text,row.x,row.y);
      }
    }
  }else{
    x.textAlign="center";
    x.font=m.freshness.fresh?`${Math.round(size*1.15)}px ${fam}`:`800 ${Math.round(size*0.8)}px ${fam}`;
    x.fillStyle=c.weatherColor;x.fillText(v.icon,44,bh*0.52);
    x.textAlign="left";x.fillStyle=c.weatherColor;x.globalAlpha=.88;
    x.font=`800 ${Math.max(11,Math.round(size*0.40))}px ${fam}`;x.fillText(v.name,86,bh*0.24);
    x.globalAlpha=1;x.font=`900 ${size}px ${fam}`;x.fillText(v.tempText,86,bh*0.64);
    if(v.label){x.font=`800 ${Math.round(size*0.5)}px ${fam}`;x.globalAlpha=.92;x.textAlign="right";x.fillText(v.label,bw-14,bh*0.64);}
  }
  x.globalAlpha=1;x.restore();
}
function weatherRotateMs(){return Math.max(1000,Math.round(((state.logoStyle&&state.logoStyle.weatherRotateSec)||4)*1000));}
function weatherRotateIndex(now,intervalMs){const ms=Math.max(500,+intervalMs||4000);return Math.floor((+now||Date.now())/ms);}
function weatherTick(now){
  const wOn=!!($("ovWeatherOn")&&$("ovWeatherOn").checked);
  if(!wOn)return;
  const mode=($("ovWeatherMode")&&$("ovWeatherMode").value)||"rotate";
  if(mode!=="rotate")return;
  const t=now==null?Date.now():now;
  const idx=weatherRotateIndex(t,weatherRotateMs());
  if(idx!==state.weather.rotTick){
    state.weather.rotTick=idx;state.weather.rotIdx=idx;state.weather.lastRotate=t;
    if(typeof updateAttrPanel==="function")updateAttrPanel();
  }
}
let weatherRefreshTimer=null;
function armWeatherRefresh(){
  if(weatherRefreshTimer){clearInterval(weatherRefreshTimer);weatherRefreshTimer=null;}
  const min=weatherConfig().intervalMin;
  weatherRefreshTimer=setInterval(()=>{if($("ovWeatherOn")&&$("ovWeatherOn").checked)fetchWeather(false,false);},min*60*1000);
}
setInterval(()=>{weatherTick(Date.now());if($("ovWeatherOn")&&$("ovWeatherOn").checked&&isPageOn("broadcast"))drawCgPvw(true);},4000);
setInterval(()=>{updateOverlayDataStatusUI();},30000);

/* =====================================================================
   v1.6.6: 🏷 로고 탭 — 멀티 로고·공지 레이어 / 플레이리스트 / 프로그램별 세트 프리셋
   ===================================================================== */
const LOGO_ITEMS_KEY="photoshop-logo-items",LOGO_PRESETS_KEY="photoshop-logo-presets",LOGO_LOOP_KEY="photoshop-logo-loop";
/* v1.6.13: 로고 기본 위치 — 1920×1080 우상단(오른쪽 여백 120 · 위 56). 슬롯 너비에 맞춰 x = 1920 - 120 - w */
const LOGO_CANVAS_W=1920, LOGO_CANVAS_H=1080, LOGO_DEFAULT_MARGIN_RIGHT=120, LOGO_DEFAULT_TOP=56;
function logoDefaultPos(w){return {x:Math.max(0,LOGO_CANVAS_W-LOGO_DEFAULT_MARGIN_RIGHT-Math.round(+w||0)), y:LOGO_DEFAULT_TOP};}
function logoItemsSave(){
  logoPlayReconcile();
  if(state.logoOut)logoOutInvalidate();   /* v1.6.20: 목록 변경도 송출 프레임 갱신 대상(세대 rev 증가) */
  const r=saveStore(LOGO_ITEMS_KEY,state.logoItems||[]);
  /* v1.6.19: 로고 세트를 편집모드로 고치는 중이면 바뀐 구성(항목·순서·표시 시간·이름)을 그 세트에 바로 반영·저장 */
  try{if(state.logoEditingPresetId&&typeof logoSyncEditingPreset==="function")logoSyncEditingPreset();}catch(e){}
  return r;
}
/* v1.6.20: 재생 중 현재 항목을 배열 인덱스가 아니라 고유 ID(curId)로 추적 —
   목록에 항목이 추가·삭제·순서 변경돼 인덱스가 밀려도 현재 PGM 이 바뀌지 않게 한다. */
function logoPlayReconcile(){
  const pl=state.logoPlay;if(!pl)return;
  if(pl.playing&&pl.curId){
    const i=(state.logoItems||[]).findIndex(x=>x&&x.id===pl.curId);
    if(i>=0)pl.idx=i;
  }
}
function logoPlayCmdBump(){state.logoPlay.cmdSeq=(+state.logoPlay.cmdSeq||0)+1;return state.logoPlay.cmdSeq;}
function logoPresetsSave(){return saveStore(LOGO_PRESETS_KEY,state.logoPresets||[]);}
function newLogoId(){return "lg"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function logoItemById(id){return (state.logoItems||[]).find(x=>x&&x.id===id)||null;}
function logoSelected(){return logoItemById(state.logoSelected);}
/* v1.6.19: 수동 스위처 흐름 도우미 — 목록의 아래 줄(또는 자동 재생 순서의 다음 항목)을 PVW 스탠바이로 올린다.
   · 마지막 항목이면 순환하지 않고 그대로 유지(직관적 기본값). */
function logoIndexById(id){return (state.logoItems||[]).findIndex(x=>x&&x.id===id);}
function logoNextItemIdAfter(id){
  const items=state.logoItems||[];const i=logoIndexById(id);
  if(i<0)return null;
  return items[Math.min(items.length-1,i+1)].id;
}
function logoOnAirId(now){
  if(state.logoOverlap)return null;
  if(state.logoPlay.playing){
    const st=logoPlaylistState(now==null?Date.now():now);
    const it=st&&(state.logoItems||[])[st.idx];
    if(it)return it.id;
  }
  return state.logoPgmId||null;
}
function logoPlayCmdSnapshot(){
  const sel=logoSelected();
  return {manual:state.logoPlay.manual===true&&!!sel,selId:sel?sel.id:null,
    mode:state.logoPlay.mode,sectionIds:Array.isArray(state.logoPlay.sectionIds)?state.logoPlay.sectionIds.slice():null,
    cmdSeq:+state.logoPlay.cmdSeq||0};
}
function logoAutoStandbyAfter(id){
  const nid=logoNextItemIdAfter(id);
  if(nid&&nid!==state.logoSelected){state.logoSelected=nid;return nid;}
  return null;
}
/* v1.6.19: 자동 세트/플레이리스트 타이머를 멈추되 지금 송출 중인 로고는 PGM 에 고정한다(Enter 스탠바이 시 ON AIR 가 비지 않게) */
function logoStopAutoKeepAir(now){
  const t=now==null?Date.now():now;
  if(state.logoPlay.playing){
    const st=logoPlaylistState(t);
    const onId=(st&&st.id)||((state.logoItems||[])[st&&st.idx]||{}).id||null;
    if(onId)state.logoPgmId=onId;
  }
  state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;
  state.logoPlay.mode="all";state.logoPlay.sectionIds=null;
  logoFadeInvalidate();
  state.logoPlay.manual=true;logoPlayCmdBump();
  state.logoOut.dirty=true;state.logoOut.pushRev=(+state.logoOut.pushRev||0)+1;
  return true;
}
/* v1.6.20: 자동 재생 중 수동 전환(선택·스탠바이 등) — 현재 PGM 은 그대로 두고 자동 타이머만 정지한다 */
function logoManualTakeover(now){
  if(!state.logoPlay.playing)return false;
  return logoStopAutoKeepAir(now);
}
function logoPlaySeq(){
  const items=state.logoItems||[];
  /* v1.6.7: 선택 구간 실행(시작 → 다음 슬롯 유지) 모드에서는 지정한 두 슬롯만 순서대로 */
  if(state.logoPlay&&state.logoPlay.mode==="section"&&Array.isArray(state.logoPlay.sectionIds)){
    return state.logoPlay.sectionIds.map(id=>{
      const i=items.findIndex(it=>it&&it.id===id);
      return i>=0?{it:items[i],i}:null;
    }).filter(Boolean);
  }
  return items.map((it,i)=>({it,i})).filter(v=>v.it&&v.it.on);
}
function logoPlaylistState(now){
  const seq=logoPlaySeq();
  if(!seq.length)return null;
  const nowMs=now==null?Date.now():+now;
  const holdLast=state.logoPlay&&state.logoPlay.mode==="section";
  const items=state.logoItems||[];
  /* v1.6.20: 현재 항목은 고유 ID(curId) 우선으로 찾는다 — 삭제·추가·순서 변경에도 PGM 유지 */
  let pos=-1;
  if(state.logoPlay.curId){
    const ci=items.findIndex(x=>x&&x.id===state.logoPlay.curId);
    if(ci>=0)pos=seq.findIndex(x=>x.i===ci);
  }
  if(pos<0)pos=seq.findIndex(x=>x.i===state.logoPlay.idx);
  if(pos<0)pos=0;
  let el=Math.max(0,nowMs-(+state.logoPlay.startedAt||nowMs));
  let guard=0;
  while(guard++<seq.length+2){
    const cur=seq[pos],dur=Math.max(0,+cur.it.duration||0);
    const isLast=pos+1>=seq.length;
    /* 구간 모드의 마지막(다음) 슬롯: 표시 시간과 상관없이 여기서 멈춰 계속 유지 */
    if(holdLast&&isLast)return {idx:cur.i,id:cur.it.id,pos,dur:0,elapsed:0,total:seq.length,ended:false,hold:true};
    if(dur<=0)return {idx:cur.i,id:cur.it.id,pos,dur:0,elapsed:el,total:seq.length,ended:false};
    if(el<dur*1000)return {idx:cur.i,id:cur.it.id,pos,dur,elapsed:el,total:seq.length,ended:false};
    el-=dur*1000;
    if(!isLast)pos++;
    else if(state.logoPlay.loop&&!holdLast)pos=0;
    else return {idx:cur.i,id:cur.it.id,pos,dur,elapsed:dur*1000,total:seq.length,ended:true};
  }
  const last=seq[Math.min(pos,seq.length-1)];
  return {idx:last.i,id:last.it.id,pos:Math.min(pos,seq.length-1),dur:0,elapsed:0,total:seq.length,ended:false};
}
/* v1.6.20: 긴 프레임 지연·절전 복귀 시 dt 를 1.5초로 제한해 재생 시간이 한꺼번에 건너뛰지 않게 한다 */
const LOGO_PLAYLIST_MAX_DT_MS=1500;
function logoPlaylistTick(now){
  if(!state.logoPlay.playing)return false;
  const t=now==null?Date.now():+now;
  const last=+state.logoPlay.lastTickAt||0;
  if(last>0){
    const dt=t-last;
    if(dt>LOGO_PLAYLIST_MAX_DT_MS){state.logoPlay.startedAt=(+state.logoPlay.startedAt||t)+(dt-LOGO_PLAYLIST_MAX_DT_MS);}
    else if(dt<0){state.logoPlay.startedAt=(+state.logoPlay.startedAt||t)-dt;}   /* 시계가 뒤로 간 경우 */
  }
  state.logoPlay.lastTickAt=t;
  const st=logoPlaylistState(t);
  if(!st){state.logoPlay.playing=false;return true;}
  const items=state.logoItems||[];
  const oldIdx=state.logoPlay.idx;
  const oldId=state.logoPlay.curId||((items[oldIdx]||{}).id||null);
  const changed=oldId?(st.id!==oldId):(st.idx!==oldIdx);
  state.logoPlay.idx=st.idx;state.logoPlay.curId=st.id;
  if(st.ended){
    /* v1.6.19: 반복 없는 전체 순환이 끝나도 마지막 로고를 PGM 에 유지(깜빡 빈 화면이 되지 않게)
       v1.6.20: 순환(반복)은 명시적 설정(loop=true)일 때만 — 기본은 마지막 항목 유지 */
    state.logoPlay.playing=false;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;
    state.logoPgmId=st.id||((items[st.idx]||{}).id)||state.logoPgmId;
    return true;
  }
  /* v1.6.13: 항목이 바뀌면 startedAt을 현재 항목의 시작 시점으로 맞춘다 — 표시 시간이 지날 때마다
     한 항목씩 정확히 넘어가도록(이전에는 경과 시간이 누적돼 다음 틱에서 연속으로 건너뛰었다) */
  if(changed&&st.dur>0){
    state.logoPlay.startedAt=t-Math.max(0,+st.elapsed||0);
  }
  /* v1.6.14: A → B 전환 시 이전 슬롯 → 새 슬롯 크로스페이드 시작(실제 전환 시점 기준)
     v1.6.20: 설정된 크로스페이드 시간(logoFadeMs)으로 LOGO_OUT 서버 프레임에도 페이드를 보낸다 (화면해설고지 ↔ 로고 포함) */
  if(changed){
    const from=oldId?logoItemById(oldId):null,to=items[st.idx];
    const at=t-Math.max(0,+st.elapsed||0);
    if(from&&to&&from.id!==to.id){
      const fms=logoFadeMs();
      if(fms>0){
        state.logoOut.fadeUntil=t+fms;
        logoOutInvalidate();
        if(state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir&&!state.logoOut.toggling){try{logoOutPush(fms);}catch(e){}}
      }
      logoFadeBegin(from.id,to.id,at);
    }else logoFadeInvalidate();
    /* v1.6.19: 로고 세트(구간) 자동 재생 중에는 PVW 스탠바이를 그 순서의 다음 항목으로 함께 옮긴다(마지막 유지면 그대로) */
    if(state.logoPlay.mode==="section"){
      const seq=logoPlaySeq();
      const pos=seq.findIndex(x=>x.i===st.idx);
      if(pos>=0&&pos+1<seq.length&&seq[pos+1].it)state.logoSelected=seq[pos+1].it.id;
    }
  }
  return changed;
}
function logoPgmItem(){return logoItemById(state.logoPgmId);}
function logoIsUbc(it){return !!(it&&(it.kind==="ubc"||it.kind==="ubcweather"));}
function logoItemDynamic(it){return !!(it&&(it.kind==="ubc"||it.kind==="ubcweather"));}
/* v1.6.12: 기본 단일 슬롯 절체 — PGM에 올라간 슬롯 하나만 그린다.
   플레이리스트/선택 구간 실행 중에는 그 진행 순서를 따르고, 겹침 표시(logoOverlap)를 켠 경우에만 체크한 항목을 모두 그린다. */
function logoActiveList(now){
  const items=state.logoItems||[];
  if(!items.length)return [];
  if(state.logoMaster===false)return [];
  if(state.logoOverlap)return state.logoOverlapCleared?[]:items.filter(it=>it&&it.on);
  if(state.logoPlay.playing){
    if(+state.logoPlay.startedAt<=0)state.logoPlay.startedAt=now==null?Date.now():now;
    const st=logoPlaylistState(now);
    if(st)return [items[st.idx]].filter(Boolean);
  }
  const pg=logoItemById(state.logoPgmId);
  return pg?[pg]:[];
}
/* v1.6.13: 투명 배경 위 실제 UBC·SBS 방송 워드마크(굵고 둥근 벡터 패스) + 2줄 시계 — 은은한 그림자·얇은 외곽선으로 밝은 영상 위에서도 읽히게. */
function drawUbcPlan(x,plan,col,fam,opt){
  opt=opt||{};
  x.save();
  x.textBaseline="middle";x.textAlign="center";x.lineJoin="round";
  try{x.letterSpacing="0px";}catch(e){}
  for(const r of plan.rows||[]){
    const a=r.alpha==null?1:r.alpha;
    if(r.wordmark){
      /* v1.6.13: 1줄 UBC·SBS 는 글꼴 대신 실제 로고 모양의 벡터 글리프 패스로 선명하게 그린다 */
      const capH=+r.capH||r.fontSize*0.72;
      const left=(r.left!=null)?+r.left:((+r.x||0)-(+r.maxW||ubcWordmarkWidth(r.text,capH))/2);
      const polys=ubcWordmarkPaths(r.text,left,r.y-capH/2,capH);
      const path=new Path2D();
      for(const poly of polys){
        if(!poly.length)continue;
        path.moveTo(poly[0][0],poly[0][1]);
        for(let i=1;i<poly.length;i++)path.lineTo(poly[i][0],poly[i][1]);
        path.closePath();
      }
      x.save();
      x.globalAlpha*=a;
      x.shadowColor="rgba(0,0,0,.60)";x.shadowBlur=Math.max(2,capH*0.11);x.shadowOffsetY=Math.max(1,capH*0.045);
      x.strokeStyle="rgba(8,10,14,.42)";x.lineWidth=Math.max(1,capH*0.03);
      x.stroke(path);
      x.restore();
      x.save();
      x.globalAlpha*=a;
      if(opt.gradient){
        const g=x.createLinearGradient(0,r.y-capH*0.5,0,r.y+capH*0.5);
        g.addColorStop(0,"#ffffff");g.addColorStop(0.52,col);g.addColorStop(1,"#d7dadf");
        x.fillStyle=g;
      }else x.fillStyle=col;
      x.fill(path,"evenodd");
      x.restore();
      continue;
    }
    const sx=(+r.sx>0&&+r.sx<1)?+r.sx:1;
    const soft=(r.role==="date"||r.role==="time"||r.role==="live");
    x.font=`${r.weight} ${r.fontSize}px ${fam}`;
    x.textAlign=r.align||"center";
    x.save();
    x.globalAlpha*=a;
    x.translate(r.x,r.y);
    if(sx!==1)x.scale(sx,1);
    x.shadowColor="rgba(0,0,0,.68)";x.shadowBlur=Math.max(2,r.fontSize*(soft?0.09:0.085));x.shadowOffsetY=Math.max(1,r.fontSize*(soft?0.038:0.035));
    x.strokeStyle=soft?"rgba(8,10,14,.55)":"rgba(8,10,14,.72)";x.lineWidth=Math.max(1.1,r.fontSize*(soft?0.03:0.042));
    x.strokeText(r.text,0,0);
    x.restore();
    x.save();
    x.globalAlpha*=a;
    x.translate(r.x,r.y);
    if(sx!==1)x.scale(sx,1);
    if(r.color){x.fillStyle=r.color;}
    else if(opt.gradient&&r.role!=="live"&&r.role!=="sep"&&r.role!=="date"&&r.role!=="time"){
      const g=x.createLinearGradient(0,-r.fontSize*0.44,0,r.fontSize*0.44);
      g.addColorStop(0,"#ffffff");g.addColorStop(0.52,col);g.addColorStop(1,"#cfd2d6");
      x.fillStyle=g;
    }else if(r.role==="live"){x.fillStyle="#ffffff";}
    else if(soft&&opt.gradient){x.fillStyle="#ffffff";}
    else x.fillStyle=col;
    x.fillText(r.text,0,0);
    x.restore();
  }
  for(const b of plan.bars||[]){
    x.save();
    x.shadowColor="rgba(0,0,0,.65)";x.shadowBlur=4;x.shadowOffsetY=1;
    x.fillStyle="rgba(10,12,16,.55)";x.fillRect(b.x-1,b.y-1,b.w+2,b.h+2);
    x.restore();
    x.fillStyle=b.color||col;x.fillRect(b.x,b.y,b.w,b.h);
  }
  x.restore();
}
/* v1.6.14: 🏷️ 로고송출 탭으로 이관된 시계·날씨 전역 설정(원래 방송송출 F7/F8 설정) */
function logoClockLayerOn(){const e=$("ovClockOn");return !!(e&&e.checked);}
function logoWeatherLayerOn(){const e=$("ovWeatherOn");return !!(e&&e.checked);}
function logoGlobalClockOpts(){
  const de=$("ovClockDate"),fe=$("ovClockFormat"),ce=$("ovClockColor");
  const fmt=fe?String(fe.value||"hms24"):"hms24";
  return {showDate:de?!!de.checked:true,hour12:/12$/.test(fmt),clockColor:(ce&&ce.value)?ce.value:""};
}
function logoSlotClockOpts(it){
  const g=logoGlobalClockOpts();
  return {showDate:(it&&typeof it.showDate==="boolean")?it.showDate:g.showDate,
    hour12:(it&&typeof it.hour12==="boolean")?it.hour12:g.hour12,
    clockColor:(it&&it.clockColor)?it.clockColor:g.clockColor,
    clockScale:(it&&it.clockScale!=null&&isFinite(+it.clockScale))?+it.clockScale:100,
    liveText:(it&&it.liveText!=null&&it.liveText!=="")?String(it.liveText):"LIVE"};
}
function logoNoticeDesign(it){
  it=it||{};
  return {title:it.noticeTitle!=null?String(it.noticeTitle):"화면해설방송 제작 고지",
    sub:it.noticeSub!=null?String(it.noticeSub):"이 프로그램은 화면해설방송으로 제작되었습니다",
    font:it.font||"Pretendard",
    titleSize:Math.max(0,+it.titleSize||0),subSize:Math.max(0,+it.subSize||0),
    lineGap:Math.max(0,+it.lineGap||0),
    color:it.color||"#f3f4f6",bg:it.bg||"#000000",bgAlpha:(it.bgAlpha==null?0:Math.max(0,Math.min(1,+it.bgAlpha))),
    radius:Math.max(0,+it.radius||0),
    border:it.border===true,borderColor:it.borderColor||it.color||"#f3f4f6",borderW:Math.max(0,+it.borderW||3),
    align:(it.align==="center"?"center":"left")};
}
/* v1.6.14: 화면해설 고지·공지 배너를 실시간 캔버스로 그린다 — 문구·폰트·크기·줄간격·색·배경·둥글기·테두리 전부 편집 가능 */
function drawNoticeItem(x,it,now){
  const bx=+it.x||0,by=+it.y||0,w=Math.max(20,+it.w||900),h=Math.max(10,+it.h||170);
  const d=logoNoticeDesign(it),fam=fontFamily(d.font);
  x.save();x.translate(bx,by);
  if(d.bgAlpha>0){x.fillStyle=hexToRgba(d.bg,d.bgAlpha);rr(x,0,0,w,h,d.radius);x.fill();}
  if(d.border&&d.borderW>0){x.strokeStyle=d.borderColor;x.lineWidth=d.borderW;rr(x,d.borderW/2,d.borderW/2,w-d.borderW,h-d.borderW,Math.max(0,d.radius-d.borderW/2));x.stroke();}
  const padX=Math.round(h*0.12);
  const tFs=d.titleSize||Math.max(8,Math.round(h*0.34));
  const sFs=d.subSize||Math.max(8,Math.round(h*0.20));
  const gap=d.lineGap||Math.round(h*0.10);
  const total=tFs+(d.sub?gap:0)+(d.sub?sFs:0);
  const top=Math.max(0,(h-total)/2);
  const y1=top+tFs/2;
  const y2=top+tFs+gap+sFs/2;
  const ruleY=top+tFs+(d.sub?gap/2:0);
  const maxW=Math.max(10,w-padX*2);
  const fit=(txt,wt,fs)=>{let f=fs;x.font=`${wt} ${f}px ${fam}`;const tw=x.measureText(String(txt||"")).width;if(tw>maxW&&tw>0)f=Math.max(7,Math.floor(f*maxW/tw));return f;};
  const f1=fit(d.title,900,tFs),f2=fit(d.sub,800,sFs);
  x.textAlign=d.align==="center"?"center":"left";x.textBaseline="middle";x.lineJoin="round";
  const tx=d.align==="center"?w/2:padX;
  x.save();
  x.shadowColor="rgba(0,0,0,.72)";x.shadowBlur=Math.max(4,h*0.045);x.shadowOffsetY=Math.max(2,h*0.02);
  x.font=`900 ${f1}px ${fam}`;x.strokeStyle="rgba(8,10,14,.70)";x.lineWidth=Math.max(1.4,f1*0.045);x.strokeText(d.title,tx,y1);
  x.fillStyle=d.color;x.fillText(d.title,tx,y1);
  if(d.sub){
    x.font=`800 ${f2}px ${fam}`;x.strokeStyle="rgba(8,10,14,.66)";x.lineWidth=Math.max(1.1,f2*0.04);x.strokeText(d.sub,tx,y2);
    x.fillStyle=d.color;x.fillText(d.sub,tx,y2);
  }
  x.restore();
  if(d.sub){x.save();x.shadowColor="rgba(0,0,0,.65)";x.shadowBlur=4;x.shadowOffsetY=1;x.fillStyle=d.color;x.globalAlpha=0.9;x.fillRect(padX,ruleY,w-padX*2,Math.max(2,Math.round(h*0.015)));x.restore();}
  x.restore();
}
/* v1.6.12: UBC 로고(투명 PNG 대신 매 프레임 캔버스로 그려 실시간 시계를 반영) */
function drawUbcLogoItem(x,it,now){
  const bx=+it.x||0,by=+it.y||0,w=Math.max(4,+it.w||300),h=Math.max(4,+it.h||100);
  const fam=fontFamily("Pretendard"),col=it.color||"#f3f4f6";
  const co=logoSlotClockOpts(it);
  const plan=ubcLogoPlan({w,h,topMode:it.topMode,topText:it.topText,clock:!!it.clock,live:!!it.live,now,
    clockScale:co.clockScale,showDate:co.showDate,hour12:co.hour12,clockColor:co.clockColor,liveText:co.liveText,
    measure:(t,wt,fs)=>{x.font=`${wt} ${fs}px ${fam}`;return x.measureText(String(t)).width;}});
  x.save();x.translate(bx,by);
  drawUbcPlan(x,plan,col,fam,{gradient:true});
  x.restore();
}
/* v1.6.12: UBC 2열 날씨 로고 — 울산 | 맑음 / 3°C (원하면 위에 21(월) | 07:02 시계·LIVE 줄 추가)
   v1.6.14: 배치·글꼴·크기·색·테두리·도시 순환/고정을 🏷️ 로고송출 날씨 컨트롤에서 편집 */
function drawUbcWeatherItem(x,it,now){
  const bx=+it.x||0,by=+it.y||0,w=Math.max(4,+it.w||360),h=Math.max(4,+it.h||170);
  const wd=(typeof weatherDesign==="function")?weatherDesign():{weatherFont:"Pretendard",weatherSize:44,weatherColor:"#ffffff",weatherBg:"#06203a",weatherBgAlpha:.88,weatherRadius:0,weatherBorder:true,weatherLayout:"ubc2col"};
  const fam=fontFamily(it.font||wd.weatherFont||"Pretendard"),col=it.color||wd.weatherColor||"#f3f4f6";
  const layout=it.wxLayout||wd.weatherLayout||"ubc2col";
  const m=weatherBoxModel(now),v=m.view;
  const measure=(t,wt,fs)=>{x.font=`${wt} ${fs}px ${fam}`;return x.measureText(String(t)).width;};
  const co=logoSlotClockOpts(it);
  x.save();x.translate(bx,by);
  let wy=0,wh=h;
  if(it.clock){
    const ch=Math.round(h*0.30);
    const cl=ubcClockLineLayout({w,h:ch,now,live:!!it.live,liveText:co.liveText,showDate:co.showDate,hour12:co.hour12,fs:ch*0.9*Math.min(1.8,co.clockScale/100),measure});
    if(co.clockColor)for(const r of cl.rows)r.color=co.clockColor;
    drawUbcPlan(x,cl,it.color||"#f3f4f6",fam,{gradient:true});
    wy=ch;wh=h-ch;
  }
  const scale=Math.max(0.4,Math.min(2.2,(+wd.weatherSize||44)/44));
  const size=Math.max(12,Math.round(wh*0.42*scale));
  x.save();x.translate(0,wy);
  if(weatherLayoutMode(layout)==="ubc2col"){
    const plan=weatherLayoutPlan({w,h:wh,size,layout:"ubc2col",name:v.name,tempText:v.tempText,label:v.label,icon:v.icon,measure});
    drawUbcPlan(x,plan,col,fam,{});
  }else{
    const base=weatherLayoutBase(layout),bw=base.w,bh=base.h;
    const bw2=Math.max(40,w),bh2=Math.max(24,wh);x.save();x.scale(bw2/bw,bh2/bh);
    if(it.wxBorder!=null?it.wxBorder:wd.weatherBorder!==false){x.strokeStyle="rgba(143,208,255,.55)";x.lineWidth=2;rr(x,1,1,bw-2,bh-2,Math.max(0,Math.min(60,+wd.weatherRadius||0)));x.stroke();}
    const plan=weatherLayoutPlan({w:bw,h:bh,size:Math.max(12,Math.min(120,+wd.weatherSize||44)),layout,name:v.name,tempText:v.tempText,label:v.label,icon:v.icon,measure});
    drawUbcPlan(x,plan,col,fam,{});
    x.restore();
  }
  x.restore();
  x.restore();
}
function drawLogoItemAt(x,it,now){
  if(!it)return;
  const alpha=Math.max(0,Math.min(1,it.alpha==null?1:+it.alpha));
  if(alpha<=0)return;
  const prev=x.globalAlpha;
  x.save();x.globalAlpha=prev*alpha;
  if(it.kind==="ubc")drawUbcLogoItem(x,it,now);
  else if(it.kind==="ubcweather")drawUbcWeatherItem(x,it,now);
  else if(it.kind==="notice")drawNoticeItem(x,it,now);
  else if(it.src)drawBitmapOrImage(x,it.src,+it.x||0,+it.y||0,Math.max(4,+it.w||200),Math.max(4,+it.h||100));
  x.restore();x.globalAlpha=prev;
}
/* v1.6.14: 로고 전환 크로스페이드(기본 0.45초) — PVW/PGM 미리보기와 LOGO_OUT 송출 프레임에 동일 적용 */
const LOGO_FADE_MS=450;
/* v1.6.16: PGM 미리보기 페이드 — 서버 LOGO_OUT 페이드와 같은 시간으로 부드럽게 그린다.
   kind: "out"(from→투명) · "in"(투명→to) · "cross"(from→to)
   v1.6.20: 페이드마다 세대(seq)를 찍어 연속 TAKE 때 이전 페이드 작업이 새 송출 상태를 덮지 않게 한다.
   지속 시간은 사용자 설정 logoFadeMs() 를 쓴다 (0초 = 하드컷). */
function logoPgmFadeStart(fadeObj){
  const dur=(fadeObj&&fadeObj.dur!=null)?Math.max(0,+fadeObj.dur):logoFadeMs();
  if(!(dur>0)){state.logoPgmFade=null;try{drawLogoStage();}catch(e){}return;}
  const seq=(state.logoPgmFadeSeq=(+state.logoPgmFadeSeq||0)+1);
  state.logoPgmFade=Object.assign({kind:"out",startAt:Date.now(),dur},fadeObj||{},{dur,seq});
  if(state.logoPgmFadeRaf)return;
  if(typeof requestAnimationFrame!=="function"){state.logoPgmFade=null;return;}
  const step=()=>{
    state.logoPgmFadeRaf=0;
    const f=state.logoPgmFade;if(!f){try{drawLogoStage();}catch(e){}return;}
    try{if($("page-logo")&&$("page-logo").classList.contains("on"))drawLogoOutputPreviews(Date.now());}catch(e){}
    if(Date.now()-f.startAt>=f.dur){if(state.logoPgmFade===f)state.logoPgmFade=null;try{drawLogoStage();}catch(e){}return;}
    state.logoPgmFadeRaf=requestAnimationFrame(step);
  };
  state.logoPgmFadeRaf=requestAnimationFrame(step);
}
function logoFadeBegin(fromId,toId,at){
  state.logoFadeSeq=(+state.logoFadeSeq||0)+1;
  const dur=logoFadeMs();
  if(!fromId||!toId||fromId===toId||!(dur>0)){state.logoFade=null;return;}
  state.logoFade={seq:state.logoFadeSeq,gen:+state.logoOut.generation||0,fromId,toId,startAt:at==null?Date.now():+at,dur};
}
function logoFadeInvalidate(){state.logoFadeSeq=(+state.logoFadeSeq||0)+1;state.logoFade=null;}
function logoFadeState(now,curId){
  const f=state.logoFade;if(!f)return null;
  if(f.seq!=null&&f.seq!==state.logoFadeSeq)return null;                    /* v1.6.20: 연속 TAKE — 이전 페이드는 무효 */
  if(f.gen!=null&&f.gen!==(+state.logoOut.generation||0))return null;      /* ON/OFF 세대가 바뀐 이전 페이드 무효 */
  if(f.toId!==curId)return null;
  const t=+now;
  if(t>=f.startAt+f.dur){return null;}
  if(t<f.startAt-1)return null;
  const p=Math.max(0,Math.min(1,(t-f.startAt)/f.dur));
  const from=logoItemById(f.fromId),to=logoItemById(f.toId);
  if(!from||!to)return null;
  const e=p<0.5?2*p*p:1-Math.pow(-2*p+2,2)/2;
  return {from,to,p,e};
}
/* 로고 프레임 합성 — 플레이리스트/구간 전환 중이면 이전 로고 페이드아웃 + 새 로고 페이드인 */
function drawLogoActiveFrame(x,now){
  if(state.logoMaster===false)return false;
  const t=now==null?Date.now():now;
  const list=logoActiveList(t);
  const cur=list[0]||null;
  const fade=(list.length===1&&!state.logoOverlap)?logoFadeState(t,cur&&cur.id):null;
  if(fade){
    /* v1.6.14: 'lighter' 합성으로 A×(1-e) + B×e 선형 크로스페이드 — 두 로고가 겹치는 부분도 알파가 꺼지지 않는다 */
    x.save();x.globalCompositeOperation="lighter";
    x.save();x.globalAlpha=1-fade.e;drawLogoItemAt(x,fade.from,t);x.restore();
    x.save();x.globalAlpha=fade.e;drawLogoItemAt(x,fade.to,t);x.restore();
    x.restore();
    return true;
  }
  for(const it of list)drawLogoItemAt(x,it,t);
  return list.length>0;
}
/* v1.6.14: 로고 송출 레이어 합성(로고 + 시계 + 날씨) — 미리보기·LOGO_OUT 공통 */
function drawLogoClockWeatherLayers(x,now){
  const t=now==null?Date.now():now;
  if(logoClockLayerOn()){try{drawClockBox(x,getOverlayRect("clock",1920,1080),t);}catch(e){}}
  if(logoWeatherLayerOn()){try{drawWeatherBox(x,getOverlayRect("weather",1920,1080),t);}catch(e){}}
}
function drawLogoItems(x,W,H,now){
  const items=state.logoItems||[];
  if(!items.length||state.logoMaster===false)return false;
  const t=now==null?Date.now():now;
  drawLogoActiveFrame(x,t);
  return true;
}
function syncLogoMasterUI(){const mo=$("logoMasterOn");if(mo)mo.checked=state.logoMaster!==false;}
function ensureLogoMasterOn(){
  if(state.logoMaster===false){state.logoMaster=true;saveStore("photoshop-logo-master",true);syncLogoMasterUI();}
}
function logoAspectFromSrc(src,cb){
  if(!src)return;
  let done=false;const fin=a=>{if(done)return;if(a&&isFinite(a)&&a>0.05&&a<20){done=true;cb(a);}};
  if(typeof isVideoSrc==="function"&&isVideoSrc(src)){
    const v=videoState(src);
    const check=()=>{if(v.w&&v.h)fin(v.w/v.h);};
    check();setTimeout(check,700);setTimeout(check,1800);return;
  }
  const g=(typeof gifState==="function")?gifState(src):null;
  if(g){if(g.w&&g.h)fin(g.w/g.h);if(g.img&&g.img.naturalWidth&&g.img.naturalHeight)fin(g.img.naturalWidth/g.img.naturalHeight);}
  const img=new Image();img.onload=()=>fin((img.naturalWidth||0)/(img.naturalHeight||1));img.src=src;
}
/* v1.6.15: 항목 객체 생성만 분리 — 기본 로고·기본 세트 시드와 파일 불러오기에서도 같은 규칙을 쓴다 */
function makeLogoItem(src,name,opt){
  opt=opt||{};
  const w=Math.max(20,+opt.w||220);
  const kind=opt.kind||"";
  const defPos=logoDefaultPos(w);
  const it={id:newLogoId(),name:String(name||"로고").replace(/\.[^.]+$/,""),on:opt.on!==false,src:src||"",kind,
    x:Math.round(opt.x!=null?opt.x:defPos.x),y:Math.round(opt.y!=null?opt.y:defPos.y),
    w,h:Math.round(+opt.h||120),alpha:1,duration:Math.max(0,+opt.duration||0)};
  if(opt.presetKey){it.presetKey=opt.presetKey;it.builtin=true;}
  if(opt.origin)it.origin=opt.origin;
  if(kind==="ubc"){
    it.topMode=opt.topMode==="ubcsbs"?"ubcsbs":(opt.topMode==="custom"?"custom":"ubc");
    it.topText=opt.topText!=null?String(opt.topText):"";
    it.clock=!!opt.clock;it.live=!!opt.live;
    if(opt.liveText!=null)it.liveText=String(opt.liveText);
    if(opt.clockScale!=null)it.clockScale=+opt.clockScale;
    if(opt.clockColor)it.clockColor=opt.clockColor;
    if(opt.color)it.color=opt.color;
    if(opt.font)it.font=opt.font;
    if(typeof opt.showDate==="boolean")it.showDate=opt.showDate;
    if(typeof opt.hour12==="boolean")it.hour12=opt.hour12;
  }
  if(kind==="ubcweather"){
    it.clock=!!opt.clock;it.live=!!opt.live;
    if(opt.liveText!=null)it.liveText=String(opt.liveText);
    if(opt.clockScale!=null)it.clockScale=+opt.clockScale;
    if(opt.clockColor)it.clockColor=opt.clockColor;
    if(opt.color)it.color=opt.color;
    if(opt.font)it.font=opt.font;
    if(opt.wxLayout)it.wxLayout=opt.wxLayout;
    if(opt.wxBorder!=null)it.wxBorder=!!opt.wxBorder;
    if(typeof opt.showDate==="boolean")it.showDate=opt.showDate;
    if(typeof opt.hour12==="boolean")it.hour12=opt.hour12;
  }
  if(kind==="notice"){
    it.noticeTitle=opt.noticeTitle!=null?String(opt.noticeTitle):"화면해설방송 제작 고지";
    it.noticeSub=opt.noticeSub!=null?String(opt.noticeSub):"이 프로그램은 화면해설방송으로 제작되었습니다";
    it.font=opt.font||"Pretendard";
    it.titleSize=Math.max(0,+opt.titleSize||0);it.subSize=Math.max(0,+opt.subSize||0);
    it.lineGap=Math.max(0,+opt.lineGap||0);
    it.color=opt.color||"#f3f4f6";it.bg=opt.bg||"#000000";
    it.bgAlpha=opt.bgAlpha==null?0:Math.max(0,Math.min(1,+opt.bgAlpha));
    it.radius=Math.max(0,+opt.radius||0);
    it.border=opt.border===true;it.borderColor=opt.borderColor||it.color;it.borderW=Math.max(0,+opt.borderW||3);
    it.align=opt.align==="center"?"center":"left";
  }
  return it;
}
function addLogoItem(src,name,opt){
  opt=opt||{};
  const it=makeLogoItem(src,name,opt);
  const kind=it.kind||"";
  state.logoItems.push(it);state.logoSelected=it.id;logoItemsSave();
  if(!kind)logoAspectFromSrc(src,a=>{
    if(!(state.logoItems||[]).some(v=>v&&v.id===it.id))return;
    if(!opt.w&&!opt.h&&a){it.h=Math.max(10,Math.round((+it.w||220)/a));logoItemsSave();}
    renderLogoList();loadLogoEditor();logoRedrawAll();
  });
  renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  return it;
}
function makeLogoDataUrl(w,h,draw){const c=mkCanvas(w,h),x=c.getContext("2d");draw(x,w,h);return c.toDataURL("image/png");}
/* v1.6.12: 투명 배경 + 굵은 흰/연회색 글자 + 얇은 외곽선·그림자 — 방송용 깔끔한 고지·LIVE 글자 */
function drawCleanBroadcastNotice(x,w,h,title,sub){
  const px=Math.round(h*0.20);
  const fs1=Math.round(h*0.34),fs2=Math.round(h*0.20);
  const y1=Math.round(h*0.34),y2=Math.round(h*0.76),ruleY=Math.round(h*0.555);
  x.save();x.textAlign="left";x.textBaseline="middle";x.lineJoin="round";
  x.shadowColor="rgba(0,0,0,.72)";x.shadowBlur=Math.max(4,h*0.045);x.shadowOffsetY=Math.max(2,h*0.02);
  x.font=`900 ${fs1}px ${fontFamily("Pretendard")}`;
  x.strokeStyle="rgba(8,10,14,.70)";x.lineWidth=Math.max(1.4,fs1*0.045);
  x.strokeText(title,px,y1);
  const g=x.createLinearGradient(0,y1-fs1*0.45,0,y1+fs1*0.45);
  g.addColorStop(0,"#ffffff");g.addColorStop(0.55,"#f3f4f6");g.addColorStop(1,"#cfd2d6");
  x.fillStyle=g;x.fillText(title,px,y1);
  x.font=`800 ${fs2}px ${fontFamily("Pretendard")}`;
  x.strokeStyle="rgba(8,10,14,.66)";x.lineWidth=Math.max(1.1,fs2*0.04);
  x.strokeText(sub,px,y2);
  x.fillStyle="#f3f4f6";x.fillText(sub,px,y2);
  x.restore();
  x.save();x.shadowColor="rgba(0,0,0,.65)";x.shadowBlur=4;x.shadowOffsetY=1;
  x.fillStyle="rgba(243,244,246,.9)";x.fillRect(px,ruleY,w-px*2,Math.max(2,Math.round(h*0.015)));x.restore();
}
function addQuickLiveBadge(){
  const data=makeLogoDataUrl(260,96,(x,w,h)=>{
    x.save();x.font=`900 ${Math.round(h*0.78)}px ${fontFamily("Pretendard")}`;x.textAlign="center";x.textBaseline="middle";
    x.shadowColor="rgba(0,0,0,.72)";x.shadowBlur=6;x.shadowOffsetY=2;
    x.strokeStyle="rgba(8,10,14,.7)";x.lineWidth=3;x.lineJoin="round";
    x.strokeText("LIVE",w/2,h/2+4);
    x.fillStyle="#f3f4f6";x.fillText("LIVE",w/2,h/2+4);
    x.restore();
  });
  addLogoItem(data,"LIVE 배지",{w:200,h:74,duration:0});
  toast("LIVE 글자를 추가했습니다 — 필요할 때만 PGM에 올리세요");
}
function addQuickNoticeBanner(){
  const data=makeLogoDataUrl(760,150,(x,w,h)=>drawCleanBroadcastNotice(x,w,h,"화면해설방송 안내","오늘 방송은 화면해설로 함께합니다"));
  addLogoItem(data,"화면해설방송 공지",{w:620,h:122,duration:5});
  toast("화면해설방송 공지 배너를 추가했습니다 — 기본 표시 시간 5초");
}
/* ---------- v1.6.12: UBC 실제 방송 스타일 기본 로고 세트 (투명 · 실시간 시계·LIVE·2열 날씨·화면해설 고지) ---------- */
function logoPresetHdNotice(){
  return makeLogoDataUrl(900,170,(x,w,h)=>drawCleanBroadcastNotice(x,w,h,"화면해설방송 제작 고지","이 프로그램은 화면해설방송으로 제작되었습니다"));
}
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
function logoDefaultOverrides(){const o=loadStore(LOGO_TPL_OVERRIDES_KEY,{});return (o&&typeof o==="object"&&!Array.isArray(o))?o:{};}
function logoDefaultOverridesSave(o){saveStore(LOGO_TPL_OVERRIDES_KEY,o||{});}
function logoDefaultTemplate(key){
  const def=DEFAULT_LOGO_PRESETS.find(v=>v.key===key);if(!def)return null;
  const ov=logoDefaultOverrides()[key];
  return Object.assign({},def,(ov&&typeof ov==="object")?ov:{},{key});
}
const LOGO_TPL_BTN_IDS={ubc:"btnLogoPresetUbc",ubcsbs:"btnLogoPresetUbcSbs",ubcclock:"btnLogoPresetUbcClock",ubcsbsclocklive:"btnLogoPresetUbcSbsClockLive",ubcweather:"btnLogoPresetUbcWeather",hdnotice:"btnLogoPresetHdNotice"};
function renderLogoDefaultButtons(){
  for(const def of DEFAULT_LOGO_PRESETS){
    const b=$(LOGO_TPL_BTN_IDS[def.key]);if(!b)continue;
    const t=logoDefaultTemplate(def.key);b.textContent=t.name||def.name;b.title=(t.kind==="notice"?"고지 배너":"기본 로고")+" — 편집모드에서 편집 가능";
  }
  const sel=$("logoDefaultEditSel");
  if(sel){
    const prev=sel.value;sel.innerHTML="";
    for(const def of DEFAULT_LOGO_PRESETS){
      const t=logoDefaultTemplate(def.key),o=document.createElement("option");o.value=def.key;
      const ov=!!logoDefaultOverrides()[def.key];o.textContent=(t.name||def.name)+(ov?" (수정됨)":"");sel.appendChild(o);
    }
    if(prev&&DEFAULT_LOGO_PRESETS.some(d=>d.key===prev))sel.value=prev;
  }
}
function addDefaultLogoPreset(key,quiet){
  const p=logoDefaultTemplate(key);
  if(!p)return null;
  const pos=logoDefaultPos(p.w);
  const opt=Object.assign({},p,{x:pos.x,y:pos.y,w:p.w,h:p.h,duration:p.duration,presetKey:p.key});
  const it=addLogoItem(p.kind==="notice"?"":"",p.name,opt);
  if(!quiet)toast("⭐ 기본 로고 '"+p.name+"'을(를) 추가했습니다 — 우상단 기본 위치 · PVW에서 크기·위치를 조절하고 [TAKE]로 PGM에 올리세요");
  return it;
}
function addAllDefaultLogos(){
  let n=0;
  for(const def of DEFAULT_LOGO_PRESETS){
    const p=logoDefaultTemplate(def.key);
    if((state.logoItems||[]).some(it=>it&&it.name===p.name))continue;
    addDefaultLogoPreset(def.key,true);n++;
  }
  ensureLogoMasterOn();
  toast(n?("⭐ 기본 로고 "+n+"종을 한 번에 추가했습니다 (우상단 배치)"):("기본 로고 "+DEFAULT_LOGO_PRESETS.length+"종이 이미 모두 있습니다"));
  return n;
}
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
function logoSeedTemplateItem(key){
  const p=logoDefaultTemplate(key);if(!p)return null;
  const pos=logoDefaultPos(p.w);
  return makeLogoItem("",p.name,Object.assign({},p,{x:pos.x,y:pos.y,w:p.w,h:p.h,duration:p.duration,presetKey:p.key}));
}
function buildDefaultLogoPresets(){
  const out=[];
  for(const spec of DEFAULT_LOGO_SET_SPECS){
    const items=spec.keys.map(k=>logoSeedTemplateItem(k)).filter(Boolean);
    if(!items.length)continue;
    out.push({id:"lps"+Date.now().toString(36)+Math.random().toString(36).slice(2,6),name:spec.name,
      items:items,savedAt:Date.now(),mode:items.length>1?"section":"all",sectionIds:items.map(it=>it.id)});
  }
  return out;
}
function logoSeedDefaultsOnce(){
  if(loadStore(LOGO_SEED_KEY,""))return false;
  let seeded=0;
  if(!Array.isArray(state.logoItems))state.logoItems=[];
  if(!Array.isArray(state.logoPresets))state.logoPresets=[];
  if(!state.logoItems.length){
    for(const key of LOGO_SEED_ORDER){
      const it=logoSeedTemplateItem(key);
      if(it){state.logoItems.push(it);seeded++;}
    }
    if(state.logoItems.length){
      state.logoSelected=state.logoItems[0].id;
      logoItemsSave();
      ensureLogoMasterOn();
    }
  }
  let presetSeeded=0;
  if(!state.logoPresets.length){
    state.logoPresets=buildDefaultLogoPresets();
    presetSeeded=state.logoPresets.length;
    if(presetSeeded)logoPresetsSave();
  }
  saveStore(LOGO_SEED_KEY,LOGO_SEED_VERSION);
  return !!(seeded||presetSeeded);
}
/* 실수로 지웠을 때 빠진 기본 로고·기본 세트만 다시 채우기 (기존 사용자 항목·세트는 보존) */
function restoreDefaultLogoSets(){
  if(!Array.isArray(state.logoItems))state.logoItems=[];
  if(!Array.isArray(state.logoPresets))state.logoPresets=[];
  let addedItems=0,addedPresets=0;
  for(const key of LOGO_SEED_ORDER){
    const p=logoDefaultTemplate(key);if(!p)continue;
    if(state.logoItems.some(it=>it&&(it.presetKey===key||it.name===p.name)))continue;
    const it=logoSeedTemplateItem(key);
    if(it){state.logoItems.push(it);addedItems++;}
  }
  if(addedItems){
    if(!state.logoItems.some(it=>it&&it.id===state.logoSelected))state.logoSelected=state.logoItems[0].id;
    logoItemsSave();ensureLogoMasterOn();
  }
  const defaults=buildDefaultLogoPresets();
  for(const pr of defaults){
    if(state.logoPresets.some(x=>x&&x.name===pr.name))continue;
    state.logoPresets.push(pr);addedPresets++;
  }
  if(addedPresets)logoPresetsSave();
  saveStore(LOGO_SEED_KEY,LOGO_SEED_VERSION);
  renderLogoList();loadLogoEditor();renderLogoPresets();logoRedrawAll();updateOverlayDataStatusUI();
  toast((addedItems||addedPresets)?("⭐ 기본 세트를 채웠습니다 — 로고 "+addedItems+"개 · 세트 "+addedPresets+"개 추가"):"기본 로고와 기본 세트가 이미 모두 있습니다");
  return {items:addedItems,presets:addedPresets};
}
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
function pngDataUrlSize(src){
  try{
    const s=String(src||"");if(!s.startsWith("data:image/png"))return null;
    const i=s.indexOf("base64,");if(i<0)return null;
    const b=atob(s.slice(i+7,i+7+40));
    if(b.length<24||b.slice(1,4)!=="PNG")return null;
    const u32=o=>((b.charCodeAt(o)&255)*16777216+(b.charCodeAt(o+1)&255)*65536+(b.charCodeAt(o+2)&255)*256+(b.charCodeAt(o+3)&255));
    return {w:u32(16),h:u32(20)};
  }catch(e){return null;}
}
function legacyV1611LogoSpec(it){
  if(!it||it.kind||it.presetKey||it.builtin||it.origin==="import")return null;
  const spec=LEGACY_V1611_LOGO_DEFAULTS[it.name];
  if(!spec)return null;
  const dim=pngDataUrlSize(it.src);
  if(!dim||dim.w!==spec.canvas[0]||dim.h!==spec.canvas[1])return null;
  return spec;
}
function verifyLegacyBlueLogo(it,spec){
  /* 실제 그림을 작게 디코드해 파란 배경 박스(또는 네이비 박스)인지 색으로 확인 — 이름·크기만 같은 사용자 임포트는 교체하지 않는다 */
  return new Promise(resolve=>{
    try{
      const img=new Image();
      img.onload=()=>{
        try{
          const c=mkCanvas(48,48),x=c.getContext("2d");
          x.clearRect(0,0,48,48);x.drawImage(img,0,0,48,48);
          const d=x.getImageData(0,0,48,48).data;
          let blue=0,solid=0;
          for(let k=0;k<d.length;k+=4){
            const r=d[k],g=d[k+1],b=d[k+2],a=d[k+3];
            if(a>150){solid++;if(b>110&&b>r+50&&b>g+20)blue++;}
          }
          const total=48*48;
          const ok=spec.box==="navy"?(solid/total>0.35):(blue/total>0.08&&solid/total>0.15);
          resolve(ok);
        }catch(e){resolve(false);}
      };
      img.onerror=()=>resolve(false);
      img.src=it.src;
    }catch(e){resolve(false);}
  });
}
function upgradeLegacyLogoItem(it,spec){
  const o=spec.old||{};
  const moved=!(it.x===o.x&&it.y===o.y);
  const resized=!(it.w===o.w&&it.h===o.h);
  it.builtin=true;it.presetKey=spec.presetKey;
  it.name=spec.name;
  if(spec.kind){
    it.kind=spec.kind;it.topMode=spec.topMode||"ubc";it.clock=!!spec.clock;it.live=!!spec.live;it.src="";
  }else{
    it.kind="";it.src=logoPresetHdNotice();
  }
  if(!resized){it.w=spec.w;it.h=spec.h;}
  if(!moved){const p=logoDefaultPos(it.w);it.x=p.x;it.y=p.y;}
  return it;
}
/* v1.6.13 1회 마이그레이션 — 강제 실행 테스트용 force 인자 */
async function logoMigrateLegacyDefaults(force){
  const items=Array.isArray(state.logoItems)?state.logoItems:[];
  const seen=!force&&loadStore(LOGO_LAYOUT_VERSION_KEY,"")===LOGO_LAYOUT_VERSION;
  let changed=false;
  if(!seen){
    /* 1) v1.6.12 기본 동적 로고가 옛 좌상단 기본값(48,40)에 그대로 있으면 우상단 기본 위치로 */
    for(const it of items){
      if(!it)continue;
      if((it.kind==="ubc"||it.kind==="ubcweather")&&!it.origin&&!it.builtin&&!it.presetKey&&it.x===48&&it.y===40){
        const p=logoDefaultPos(it.w);it.x=p.x;it.y=p.y;it.builtin=true;changed=true;
      }
    }
    /* 2) v1.6.11 파란/네이비 박스 기본 로고 — 색상 확인 후 새 투명·우상단 슬롯으로 교체 */
    const legacy=[];
    for(const it of items){const spec=legacyV1611LogoSpec(it);if(spec)legacy.push({it,spec});}
    if(legacy.length){
      let upgraded=0;
      for(const pair of legacy){
        if(await verifyLegacyBlueLogo(pair.it,pair.spec)){upgradeLegacyLogoItem(pair.it,pair.spec);upgraded++;}
      }
      if(upgraded){changed=true;try{toast("⭐ 예전 파란 박스 기본 로고 "+upgraded+"개를 투명·우상단 기본 로고로 바꿨습니다");}catch(e){}}
    }
    saveStore(LOGO_LAYOUT_VERSION_KEY,LOGO_LAYOUT_VERSION);
  }
  if(changed){
    logoItemsSave();
    if(typeof renderLogoList==="function"&&$("logoItemList")){renderLogoList();loadLogoEditor();logoRedrawAll();if(typeof updateOverlayDataStatusUI==="function")updateOverlayDataStatusUI();}
  }
  return changed;
}
/* ---------- v1.6.11: 로고 전용 DeckLink Fill/Key 별도 송출 파이프라인 (방송송출 CG와 완전 독립) ---------- */
const LOGO_OUT_KEY="photoshop-logo-out";
function logoOutSaveSettings(){
  const v=id=>{const e=$(id);return e?(e.type==="checkbox"?!!e.checked:e.value):undefined;};
  const o={fill:v("logoOutFill")||"",key:v("logoOutKey")||"",format:v("logoOutFormat")||"1080i59.94",shaped:v("logoOutShaped")||"shaped",invert:!!v("logoOutInvert")};
  state.logoOut.fill=o.fill;state.logoOut.key=o.key;state.logoOut.format=o.format;
  saveStore(LOGO_OUT_KEY,o);
}
(function loadLogoOutSettings(){
  const s=loadStore(LOGO_OUT_KEY,null);if(!s)return;
  if($("logoOutFill"))$("logoOutFill").value=s.fill||"";
  if($("logoOutKey"))$("logoOutKey").value=s.key||"";
  if(s.format&&$("logoOutFormat"))$("logoOutFormat").value=s.format;
  if(s.shaped&&$("logoOutShaped"))$("logoOutShaped").value=s.shaped;
  if($("logoOutInvert"))$("logoOutInvert").checked=!!s.invert;
  state.logoOut.fill=s.fill||"";state.logoOut.key=s.key||"";state.logoOut.format=s.format||"1080i59.94";
})();
function logoOutStatusOutput(){
  /* v1.6.20: 실제 송출 상태 — off / decklink(실제 DeckLink 출력) / preview(미리보기 전용) / error(출력 오류) */
  const o=state.logoOut;
  if(o.outputState==="error")return "error";
  if(o.forceAir)return "preview";
  if(o.running)return "decklink";
  return "off";
}
function logoOutStateFlags(){
  const o=state.logoOut;
  const out=logoOutStatusOutput();
  const deck=out==="decklink"&&!!o.running;
  const preview=out==="preview";
  const error=out==="error";
  const air=!!o.onAir&&(deck||preview);
  return {out,deck,preview,error,air,realOnAir:air&&deck};
}
function logoOutInvalidate(){
  state.logoOut.dirty=true;
  state.logoOut.pushRev=(+state.logoOut.pushRev||0)+1;
}
function logoOutStatusText(d){
  if(!d)return;
  const was=!!state.logoOut.running;
  const err=String(d.last_error||d.error||"").trim();
  /* v1.6.20: 미리보기 전용 — DeckLink 에는 보내지 않고 화면(PGM 미리보기)만 ON. 실제 ON AIR 로 표시하지 않는다 */
  if(state.logoOut.forceAir&&!d.running){
    state.logoOut.running=true;
    state.logoOut.outputState="preview";
    if(err)state.logoOut.lastError=err;
    updateLogoRemoteUI();try{drawLogoOutputPreviews();}catch(e){}
    return;
  }
  state.logoOut.running=!!d.running;
  if(d.running){state.logoOut.forceAir=false;state.logoOut.outputState="decklink";if(!err)state.logoOut.lastError="";}
  else if(was){
    if(!state.logoOut.toggling)state.logoOut.onAir=false;
    state.logoOut.outputState=err?"error":"off";
  }else if(state.logoOut.outputState==="decklink"){state.logoOut.outputState="off";}
  if(err){state.logoOut.lastError=err;if(was&&!d.running)state.logoOut.outputState="error";}
  if(d.fill!=null&&d.fill)state.logoOut.fill=d.fill;
  if(d.key!=null&&d.key)state.logoOut.key=d.key;
  const st=$("logoOutStatus");
  if(st){
    const dev="Fill="+(d.fill||d.logo_fill_device||state.logoOut.fill||"")+" / Key="+(d.key||d.logo_key_device||state.logoOut.key||"")+" / "+(d.format||state.logoOut.format||"")+(d.frames!=null?" · "+d.frames+"프레임":"");
    if(d.running){
      st.textContent=(state.logoOut.onAir?"● 로고송출 ON AIR · ":"로고 DeckLink ON · 로고 OFF 대기 · ")+dev+(err?" · 경고: "+err:"")+(!state.logoOut.onAir?" · 장치 유지 중 — LOGO 송출 ON 시 바로 페이드 인":"");
    }else if(state.logoOut.outputState==="error"){
      st.textContent="로고송출: ⚠ 출력 오류 — 실제 DeckLink로 송출되지 않았습니다"+(err?" · "+err:"");
    }else{
      st.textContent="로고송출: 꺼짐"+(err?" · "+err:"")+" · 방송송출과 별도 장치(DeckLink 4출력 기준 3·4번 포트)로 내보냅니다.";
    }
  }
  if(was&&!d.running&&err){try{toast("로고송출이 중단되었습니다 — "+err);}catch(e){}}
  updateLogoRemoteUI();
  try{drawLogoOutputPreviews();}catch(e){}
}
function logoOutApplyStatus(d){
  /* v1.6.20: 상태 응답 순서 번호 — 늦게 도착한 이전 /status 응답이 최신 상태를 덮지 않는다 */
  state.logoOut.statusSeq=(+state.logoOut.statusSeq||0)+1;
  state.logoOut.statusApplied=state.logoOut.statusSeq;
  logoOutStatusText(d);
}
async function refreshLogoOutStatus(){
  try{
    const seq=(+state.logoOut.statusSeq||0)+1;state.logoOut.statusSeq=seq;
    const d=await (await fetch("/api/logo-out/status")).json();
    if(seq!==(+state.logoOut.statusSeq||0))return;   /* v1.6.20: 그 사이 새 상태가 반영됨 — 이전 응답 무시 */
    state.logoOut.statusApplied=seq;
    logoOutStatusText(d);
  }catch(e){}
}
function logoOutCurrentSlot(now){
  const items=state.logoItems||[];
  const list=logoActiveList(now==null?Date.now():now);
  if(!list.length)return null;
  const it=list[0];
  const i=items.findIndex(x=>x&&x.id===it.id);
  return i>=0?{i,it,count:list.length}:null;
}
function updateLogoRemoteUI(){
  const items=state.logoItems||[];
  const f=logoOutStateFlags();
  const deck=f.deck,preview=f.preview,error=f.error,air=f.air,realOnAir=f.realOnAir;
  /* v1.6.20: 실제 DeckLink 송출(ON AIR) / 미리보기 전용(PREVIEW) / 출력 오류(ERROR) / OFF 를 UI 에서 분리 표시 */
  const chipText=realOnAir?"로고송출: ● ON AIR":(preview?("로고송출: ◐ 미리보기 전용"+(air?"":"")+" (DeckLink 출력 없음)"):(error?"로고송출: ⚠ 출력 오류":(deck?"로고송출: 대기 (DeckLink ON)":"로고송출: 꺼짐")));
  const chipState=realOnAir?"on":(preview?"preview":(error?"error":(deck?"idle":"off")));
  const chip=$("logoDataChip");
  if(chip){chip.textContent=chipText;chip.dataset.state=chipState;}
  const oc=$("logoOutChip");if(oc){oc.textContent=chipText;oc.dataset.state=chipState;}
  /* v1.6.13: 상단 LOGO 송출 토글·탈리와 방송송출 미니 리모컨을 같은 상태로 동기화 */
  const pg=$("logoPowerGroup");if(pg){pg.classList.toggle("onair",realOnAir);pg.classList.toggle("preview",preview);pg.classList.toggle("output-error",error);}
  const tally=$("logoAirTally");
  if(tally){
    tally.classList.toggle("onair",realOnAir);tally.classList.toggle("live",realOnAir);
    tally.classList.toggle("preview",preview);tally.classList.toggle("output-error",error);
    const tb=tally.querySelector("b");if(tb)tb.textContent=realOnAir?"ON AIR":(preview?"PREVIEW":(error?"ERROR":"OFF"));
    tally.title=realOnAir?"로고송출 DeckLink ON AIR":(preview?"미리보기 전용 — 실제 DeckLink 출력 없음 (PGM 미리보기만 동작)":(error?"DeckLink 출력 오류 — 실제로 송출되지 않았습니다":"로고송출 OFF"));
  }
  for(const id of ["btnLogoOutToggle","btnRemoteLogoOutToggle"]){
    const b=$(id);if(!b)continue;
    b.classList.toggle("onair",realOnAir);b.classList.remove("live");
    b.classList.toggle("preview",preview);b.classList.toggle("output-error",error);
    b.setAttribute("aria-pressed",air?"true":"false");
    b.textContent=realOnAir?"● LOGO 송출 ON":(preview?"◐ 미리보기 ON · 출력 없음":(error?"⚠ 출력 오류 · 다시 시도":"LOGO 송출 OFF"));
    b.title=realOnAir?"LOGO 송출 ON — 누르면 로고만 페이드 아웃합니다 (DeckLink 출력은 유지)":(preview?"미리보기 전용 ON — DeckLink 장치가 연결되지 않아 실제 송출은 되지 않습니다 (화면 PGM 미리보기만)":(error?"DeckLink 출력 오류 — 누르면 다시 시작합니다":"LOGO 송출 OFF — 누르면 로고를 송출합니다 (DeckLink는 필요할 때만 켜기)"));
  }
  const cur=logoOutCurrentSlot();
  const nowEl=$("logoRemoteNow");
  if(nowEl){
    if(!items.length)nowEl.textContent="현재 슬롯: 없음";
    else if(state.logoMaster===false)nowEl.textContent="현재 슬롯: 로고 표시 OFF";
    else if(cur)nowEl.textContent="현재 "+(cur.i+1)+"번 "+(cur.it.name||"로고")+(cur.count>1?" 외 "+(cur.count-1)+"개":"");
    else nowEl.textContent="현재 슬롯: 없음";
  }
  const rs=$("logoRemoteStatus");
  if(rs)rs.textContent=realOnAir?("● ON AIR · Fill="+(state.logoOut.fill||"—")+" / Key="+(state.logoOut.key||"—")):(preview?("◐ 미리보기 전용 (DeckLink 출력 없음) · Fill="+(state.logoOut.fill||"—")+" / Key="+(state.logoOut.key||"—")):(error?("⚠ 출력 오류 — 실제 송출 없음"+(state.logoOut.lastError?" · "+state.logoOut.lastError:"")):(deck?("대기(로고 OFF) · DeckLink ON · Fill="+(state.logoOut.fill||"—")+" / Key="+(state.logoOut.key||"—")):"별도 DeckLink Fill/Key · 꺼짐")));
  const pill=$("logoOutPill");
  if(pill){
    pill.innerHTML=preview?"로고 DeckLink <b>OFF</b> · 미리보기 전용":(error?"로고 DeckLink <b>오류</b>":("로고 DeckLink <b>"+(deck?"ON":"OFF")+"</b>"));
    pill.classList.toggle("live",deck);pill.classList.toggle("preview",preview);pill.classList.toggle("output-error",error);
  }
  const lamp=$("logoPgmLamp");
  if(lamp){lamp.textContent=realOnAir?"ON AIR":(preview?"PREVIEW":(error?"ERROR":"OFF"));lamp.classList.toggle("live",realOnAir);lamp.classList.toggle("preview",preview);lamp.classList.toggle("output-error",error);}
}
function composeLogoOutput(now){
  const c=mkCanvas(1920,1080),x=c.getContext("2d");
  const t=now==null?Date.now():now;
  /* v1.6.12: 매 프레임 완전히 clearRect 한 뒤 현재 PGM 로고 하나만 그린다 — 이전 로고 잔상·겹침 없음
     v1.6.14: 로고 + (이관된) 시계·날씨 레이어 합성 · 전환 중 크로스페이드 동일 적용 */
  x.clearRect(0,0,1920,1080);
  if(state.logoMaster!==false)drawLogoActiveFrame(x,t);
  drawLogoClockWeatherLayers(x,t);
  return c;
}
async function sendLogoFrame(canvas,fade){
  const full=mkCanvas(1920,1080),x=full.getContext("2d",{willReadFrequently:true});
  x.drawImage(canvas,0,0,1920,1080);
  const img=x.getImageData(0,0,1920,1080);
  /* v1.6.18: 프레임 전송도 타임아웃 — 서버가 멈춰도 logoOutPush 가 sending 에 갇히지 않는다 */
  return fetchJsonWithTimeout("/api/logo-out/frame?fade="+(fade||0),{method:"POST",
    headers:frameHeaders(),body:img.data.buffer},CG_POST_TIMEOUT_MS);
}
async function logoOutPush(fade){
  fade=Math.max(0,Math.round(+fade||0));
  if(state.logoOut.forceAir)return null;   /* 미리보기 전용 — 서버로 프레임을 보내지 않는다 */
  if(!state.logoOut.onAir)return null;     /* LOGO 송출 OFF 상태에서는 프레임을 보내지 않는다(서버 clear 페이드 유지) */
  if(state.logoOut.toggling&&!(fade>0))return null;
  if(!state.logoOut.running)return null;
  /* v1.6.20: 전송 중에 새 프레임 요청이 오면 보류(pendingPush) — 전송이 끝난 뒤 최신 상태를 보낸다 */
  if(state.logoOut.sending){if(fade>0)state.logoOut.pendingPush=fade;return null;}
  const gen=+state.logoOut.generation||0;
  const rev=+state.logoOut.pushRev||0;
  state.logoOut.pushSeq=(+state.logoOut.pushSeq||0)+1;
  state.logoOut.sending=true;
  let needMore=false;
  try{
    const d=await sendLogoFrame(composeLogoOutput(),fade||0);
    if(d&&d.error==="timeout"){state.logoOut.lastError="timeout";return null;}
    if(gen!==(+state.logoOut.generation||0)){
      /* v1.6.18: 세대가 바뀐 뒤 도착한 프레임은 반영하지 않는다. OFF 상태라면 이 프레임이
         clear 보다 늦게 서버에 반영됐을 수 있으므로 clear 를 한 번 더 보낸다. */
      if(!state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir){try{await logoOutClearDeckWithRetry();}catch(e){}}
      return null;
    }
    if(rev===(+state.logoOut.pushRev||0))state.logoOut.dirty=false;
    else{state.logoOut.dirty=true;needMore=true;}   /* v1.6.20: 전송 중 새 송출 상태가 생겼다 — 최신 프레임을 다시 보낸다 */
    if(d&&d.ok)logoOutApplyStatus(d);
    return d;
  }catch(err){state.logoOut.lastError=String(err&&err.message||err);return null;}
  finally{
    state.logoOut.sending=false;
    if(gen===(+state.logoOut.generation||0)&&state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir){
      const pf=state.logoOut.pendingPush;state.logoOut.pendingPush=null;
      if(pf!=null){setTimeout(()=>{try{if(state.logoOut.onAir&&gen===(+state.logoOut.generation||0))logoOutPush(pf);}catch(e){}},0);}
      else if(needMore&&Date.now()>=(+state.logoOut.fadeUntil||0)&&!state.logoOut.toggling){setTimeout(()=>{try{logoOutTick();}catch(e){}},0);}
    }else if(gen!==(+state.logoOut.generation||0)){state.logoOut.pendingPush=null;}
  }
}
function logoItemFastAnimated(it){return !!(it&&it.src&&(isGifSrc(it.src)||(typeof isVideoSrc==="function"&&isVideoSrc(it.src))));}
function logoItemLiveAnimated(it){return !!(it&&((it.kind==="ubc"&&it.clock)||it.kind==="ubcweather"));}
function logoOutAnimated(){
  if(state.logoPlay.playing)return true;
  if(logoClockLayerOn()||logoWeatherLayerOn())return true;
  return logoActiveList(Date.now()).some(it=>logoItemFastAnimated(it)||logoItemLiveAnimated(it));
}
function logoPreviewAnimated(){
  const sel=logoSelected();
  return logoOutAnimated()||logoItemFastAnimated(sel)||logoItemLiveAnimated(sel);
}
function logoOutTick(){
  if(!state.logoOut.onAir||!state.logoOut.running||state.logoOut.sending||state.logoOut.toggling||state.logoOut.forceAir)return;
  if(Date.now()<(state.logoOut.fadeUntil||0))return;   /* v1.6.16: 페이드 인 도중 틱 프레임(fade 0)이 서버 페이드를 덮지 않게 */
  if(state.logoOut.dirty){logoOutPush(0);return;}
  if(logoClockLayerOn()||logoWeatherLayerOn()){   // 시계·날씨 레이어는 초가 바뀔 때마다 보낸다
    const sec=Math.floor(Date.now()/1000);
    if(sec!==state.logoOut.clockSec){state.logoOut.clockSec=sec;logoOutPush(0);return;}
  }
  const active=logoActiveList(Date.now());
  if(active.some(logoItemFastAnimated)){logoOutPush(0);return;}
  if(active.some(logoItemLiveAnimated)){
    const now=Date.now();
    if(now>=(state.logoOut.nextAt||0)){state.logoOut.nextAt=now+1000;logoOutPush(0);}
  }
}
function logoOutSync(){
  logoOutInvalidate();
  updateLogoRemoteUI();
  /* v1.6.20: 페이드(fadeUntil) 진행 중에는 0ms 프레임을 보내 새 페이드를 덮지 않는다 — 끝나면 logoOutTick 이 보낸다 */
  if(state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.sending&&!state.logoOut.toggling&&!state.logoOut.forceAir&&Date.now()>=(+state.logoOut.fadeUntil||0))logoOutPush(0);
}
function logoDrawSelectionBox(x,r,label,color){
  if(!r)return;
  const bx=Math.round(+r.x||0),by=Math.round(+r.y||0),bw=Math.max(4,Math.round(+r.w||100)),bh=Math.max(4,Math.round(+r.h||60));
  x.save();
  x.strokeStyle="rgba(0,0,0,.55)";x.lineWidth=10;x.strokeRect(bx,by,bw,bh);
  x.strokeStyle=color||"#3ec6ff";x.lineWidth=5;x.setLineDash([18,10]);x.strokeRect(bx,by,bw,bh);x.setLineDash([]);
  x.fillStyle=color||"#3ec6ff";x.fillRect(bx+bw-17,by+bh-17,34,34);
  x.strokeStyle="#06121f";x.lineWidth=3;x.strokeRect(bx+bw-17,by+bh-17,34,34);
  x.font=`900 24px ${fontFamily("Pretendard")}`;
  const tw=x.measureText(label).width+24,lx=Math.max(6,Math.min(1920-tw-6,bx)),ly=Math.max(6,by-40);
  x.fillStyle="rgba(7,16,28,.88)";rr(x,lx,ly,tw,32,7);x.fill();
  x.fillStyle=color||"#7fd0ff";x.textAlign="left";x.textBaseline="middle";x.fillText(label,lx+12,ly+17);
  x.restore();
}
function drawLogoOutputPreviews(now){
  const t=now==null?Date.now():now;
  const items=state.logoItems||[];
  const sel=logoSelected();
  const editMode=!!state.logoEditMode;
  const target=state.logoEditTarget||"logo";
  const pv=$("cvLogoPvw");
  if(pv){
    if(pv.width!==1920)pv.width=1920;if(pv.height!==1080)pv.height=1080;
    const x=pv.getContext("2d");
    x.clearRect(0,0,1920,1080);drawStudioBg(x);
    if(sel&&state.logoMaster!==false){
      drawLogoItemAt(x,sel,t);
    }else if(!sel){
      x.fillStyle="#6d7f95";x.font=`700 44px ${fontFamily("Pretendard")}`;x.textAlign="center";x.textBaseline="middle";
      x.fillText("왼쪽 로고송출 목록에서 슬롯을 선택하세요",960,540);
    }
    drawLogoClockWeatherLayers(x,t);
    /* v1.6.14: 편집모드에서만 선택한 대상(로고/시계/날씨)의 선택 박스·핸들을 그린다 (송출모드=순수 리모컨) */
    if(editMode){
      if(target==="logo"&&sel&&state.logoMaster!==false){
        const r={x:sel.x,y:sel.y,w:sel.w,h:sel.h};
        const lab=(sel.name||"로고")+" · 끌어 이동 / 모서리 크기 / 휠 투명도"+((+sel.duration||0)>0?" · "+sel.duration+"초":"");
        logoDrawSelectionBox(x,r,lab,"#3ec6ff");
      }else if(target==="clock"&&logoClockLayerOn()){
        const r=getOverlayRect("clock",1920,1080);
        logoDrawSelectionBox(x,r,"시계 · 끌어 이동 / 모서리 크기 / 글자 휠 크기","#ffd166");
      }else if(target==="weather"&&logoWeatherLayerOn()){
        const r=getOverlayRect("weather",1920,1080);
        logoDrawSelectionBox(x,r,"날씨 · 끌어 이동 / 모서리 크기","#7ee787");
      }
    }
    drawSafeAreaGuide(x,1920,1080);
    const nm=$("logoPvwName");
    if(nm)nm.textContent=([sel?((items.indexOf(sel)+1)+"번 "+(sel.name||"로고")):null,
      logoClockLayerOn()?"시계":null,logoWeatherLayerOn()?"날씨":null].filter(Boolean).join(" · ")||"선택 슬롯 없음")+(state.logoMaster===false?" · 표시 OFF":"");
  }
  const pg=$("cvLogoPgm");
  if(pg){
    if(pg.width!==1920)pg.width=1920;if(pg.height!==1080)pg.height=1080;
    const x=pg.getContext("2d");
    /* v1.6.12: TAKE 절체 때 이전 로고를 clearRect로 깨끗이 지운 뒤 새 로고만 그린다
       v1.6.14: 플레이리스트/구간 전환 중에는 크로스페이드 · 시계·날씨 레이어 함께 합성
       v1.6.16: LOGO 송출 OFF/ON 시 PGM 미리보기도 부드럽게 페이드 아웃/인 */
    x.clearRect(0,0,1920,1080);drawStudioBg(x);
    let fading=false;
    const pf=state.logoPgmFade;
    if(pf){
      const p=Math.max(0,Math.min(1,(t-(+pf.startAt||0))/Math.max(1,+pf.dur||LOGO_FADE_MS)));
      if(p>=1){
        state.logoPgmFade=null;
      }else{
        fading=true;
        const e=p<0.5?2*p*p:1-Math.pow(-2*p+2,2)/2;
        if(pf.kind==="out"&&pf.from){x.save();x.globalAlpha=Math.max(0,1-e);x.drawImage(pf.from,0,0);x.restore();}
        else if(pf.kind==="in"&&pf.to){x.save();x.globalAlpha=e;x.drawImage(pf.to,0,0);x.restore();}
        else{
          if(pf.from){x.save();x.globalAlpha=Math.max(0,1-e);x.drawImage(pf.from,0,0);x.restore();}
          if(pf.to){x.save();x.globalAlpha=e;x.drawImage(pf.to,0,0);x.restore();}
        }
      }
    }
    let list=[];
    if(!fading){
      list=(state.logoMaster!==false)?logoActiveList(t):[];
      if(state.logoMaster!==false)drawLogoActiveFrame(x,t);
      drawLogoClockWeatherLayers(x,t);
      if(!list.length&&!logoClockLayerOn()&&!logoWeatherLayerOn()){
        x.fillStyle="#6d7f95";x.font=`700 40px ${fontFamily("Pretendard")}`;x.textAlign="center";x.textBaseline="middle";
        x.fillText(state.logoMaster===false?"로고 표시 OFF":"PGM 없음 — [TAKE]를 누르면 여기로 나갑니다",960,540);
      }
    }else{
      try{list=(state.logoMaster!==false)?logoActiveList(t):[];}catch(e){list=[];}
    }
    drawSafeAreaGuide(x,1920,1080);
    const nm=$("logoPgmName");
    if(nm){
      if(state.logoMaster===false)nm.textContent="로고 표시 OFF";
      else if(!list.length)nm.textContent=([logoClockLayerOn()?"시계":null,logoWeatherLayerOn()?"날씨":null].filter(Boolean).join(" · ")||"송출 로고 없음");
      else nm.textContent=list.map(it=>{const i=items.indexOf(it);return (i>=0?(i+1)+"번 ":"")+(it.name||"로고");}).join(" · ")+((logoClockLayerOn()||logoWeatherLayerOn())?" + "+[logoClockLayerOn()?"시계":null,logoWeatherLayerOn()?"날씨":null].filter(Boolean).join("·"):"");
    }
  }
  const lamp=$("logoPgmLamp");if(lamp){const lf=logoOutStateFlags();lamp.textContent=lf.realOnAir?"ON AIR":(lf.preview?"PREVIEW":(lf.error?"ERROR":"OFF"));lamp.classList.toggle("live",lf.realOnAir);lamp.classList.toggle("preview",lf.preview);lamp.classList.toggle("output-error",lf.error);}
}
async function logoOutStart(quiet,skipPush){
  if(logoOutBusyFresh())return false;
  logoOutSaveSettings();
  const busyToken=logoOutMarkBusy();
  const genAtStart=+state.logoOut.generation||0;
  try{
    const st=$("logoOutStatus");if(st)st.textContent="로고송출 켜는 중…";
    const fill=($("logoOutFill")||{}).value?$("logoOutFill").value.trim():"";
    const key=($("logoOutKey")||{}).value?$("logoOutKey").value.trim():"";
    const d=await cgPost("/api/logo-out/start",{fill,key,logo_fill_device:fill,logo_key_device:key,
      format:($("logoOutFormat")||{}).value||"1080i59.94",
      shaped:($("logoOutShaped")||{}).value!=="straight",invert:!!($("logoOutInvert")||{}).checked});
    /* v1.6.20: 시작을 기다리는 사이 OFF/새 세대가 들어왔다 — 오래된 결과로 현재 송출 상태를 덮지 않는다 */
    if(genAtStart!==(+state.logoOut.generation||0)){
      if(d&&d.ok&&typeof d.running==="boolean")state.logoOut.running=!!d.running;   /* 장치 실제 상태만 반영 */
      return false;
    }
    if(!(d&&d.ok))state.logoOut.lastError=String((d&&(d.message||d.error))||state.logoOut.lastError||"DeckLink 시작 실패");
    logoOutApplyStatus(d);
    if(!quiet)toast((d&&d.message)||(d&&d.ok?"로고송출을 켰습니다":"로고송출을 켜지 못했습니다"));
    if(d&&d.ok){state.logoOut.forceAir=false;state.logoOut.outputState="decklink";ensureLogoMasterOn();logoOutInvalidate();if(!skipPush&&state.logoOut.onAir)await logoOutPush(0);renderLogoList();}
    return !!(d&&d.ok);
  }catch(err){if(genAtStart===(+state.logoOut.generation||0)){state.logoOut.lastError=String(err&&err.message||err);if(!quiet)toast("로고송출 시작 실패: "+err.message);}return false;}
  finally{logoOutReleaseBusy(busyToken);}
}
/* v1.6.16: 덱링크 장치 실제 정지 — 하단 [🔌 덱링크 장치 끄기] 전용. LOGO 송출 OFF 와는 별개 */
async function logoOutStop(quiet){
  logoOutBumpGeneration();
  state.logoOut.forceAir=false;
  state.logoOut.onAir=false;
  state.logoOut.onPending=false;
  state.logoOut.pendingPush=null;
  try{
    const d=await cgPost("/api/logo-out/stop",{});
    state.logoOut.running=false;
    state.logoOut.outputState="off";
    logoOutApplyStatus(d);
    if(quiet!==true)toast("덱링크 장치를 껐습니다");
    return true;
  }catch(err){if(quiet!==true)toast("덱링크 장치 끄기 실패: "+err.message);return false;}
}
function logoCaptureOutputCanvas(){
  try{const g=composeLogoOutput();const c=mkCanvas(1920,1080);c.getContext("2d").drawImage(g,0,0);return c;}catch(e){return null;}
}
/* v1.6.16: LOGO 송출 OFF — DeckLink 장치(/api/logo-out/stop)는 건드리지 않고
   플레이리스트만 멈춘 뒤 /api/logo-out/clear?fade=450 으로 투명하게 페이드 아웃한다. */
async function logoFadeOutOnly(){
  logoOutBumpGeneration();   /* v1.6.18: OFF 시작 — 전 세대 프레임의 늦은 결과를 무시하고 재 clear 대상으로 둔다 */
  state.logoOut.onPending=false;state.logoOut.pendingPush=null;
  const fadeMs=logoFadeMs();
  const ghost=(state.logoOut.onAir||state.logoPgmId||state.logoPlay.playing)?logoCaptureOutputCanvas():null;
  state.logoOut.onAir=false;
  state.logoPgmId=null;logoFadeInvalidate();
  state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;
  state.logoPlay.mode="all";state.logoPlay.sectionIds=null;
  logoPlayCmdBump();
  logoOutInvalidate();
  if(ghost&&fadeMs>0)logoPgmFadeStart({kind:"out",from:ghost,to:null,dur:fadeMs});else state.logoPgmFade=null;
  const wasPreview=!!state.logoOut.forceAir;
  const hadDeck=!!state.logoOut.running&&!state.logoOut.forceAir&&state.logoOut.outputState==="decklink";
  if(state.logoOut.forceAir){state.logoOut.running=false;state.logoOut.forceAir=false;}
  if(wasPreview||state.logoOut.outputState==="preview"||state.logoOut.outputState==="error")state.logoOut.outputState="off";
  updateLogoRemoteUI();renderLogoList();
  if($("page-logo")&&$("page-logo").classList.contains("on")){try{drawLogoStage();}catch(e){}}
  let cleared=true;
  if(hadDeck){
    cleared=await logoOutClearDeckWithRetry();
    if(!cleared){try{toast("DeckLink 출력 정리 실패 — 화면과 실제 송출이 다를 수 있음");}catch(e){}}
  }
  updateLogoRemoteUI();
  if($("page-logo")&&$("page-logo").classList.contains("on")){try{drawLogoStage();}catch(e){}}
  return cleared;
}
/* v1.6.18: /api/logo-out/clear 실패(오류·타임아웃) 시 한 번 재시도한다.
   두 번 모두 실패하면 false 를 돌려 호출부가 경고 토스트를 띄운다. */
async function logoOutClearDeckOnce(){
  try{
    const d=await cgPost("/api/logo-out/clear",{fade:logoFadeMs()});   /* v1.6.20: 설정된 크로스페이드 시간으로 페이드 아웃 */
    if(d&&d.ok){if(typeof d.running==="boolean")state.logoOut.running=d.running;logoOutApplyStatus(d);return true;}
    return false;
  }catch(e){return false;}
}
async function logoOutClearDeckWithRetry(){
  if(await logoOutClearDeckOnce())return true;
  return await logoOutClearDeckOnce();
}
async function logoOutDeckStop(){
  if(logoOutTogglingFresh())return false;
  const toggleToken=logoOutMarkToggling();
  try{
    logoOutBumpGeneration();
    state.logoOut.onAir=false;state.logoOut.onPending=false;state.logoOut.pendingPush=null;
    state.logoPgmId=null;logoFadeInvalidate();state.logoPgmFade=null;
    state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;state.logoPlay.mode="all";state.logoPlay.sectionIds=null;
    logoPlayCmdBump();
    try{await logoOutStop(false);}catch(e){}
    state.logoOut.running=false;state.logoOut.forceAir=false;state.logoOut.outputState="off";
    return true;
  }finally{
    logoOutReleaseToggling(toggleToken);
    updateLogoRemoteUI();renderLogoList();
    if($("page-logo")&&$("page-logo").classList.contains("on")){try{drawLogoStage();}catch(e){}}
  }
}
async function logoOutClear(){
  if(logoOutLocked()&&!state.logoOut.onAir)return false;   /* v1.6.20: 송출 중이면 OFF(화면 비우기)가 잠금보다 우선 */
  const toggleToken=logoOutMarkToggling();
  try{
    const cleared=await logoFadeOutOnly();
    if(cleared!==false)toast("로고 화면을 페이드 아웃했습니다 (투명 · DeckLink 출력 유지)");
    return cleared!==false;
  }finally{
    logoOutReleaseToggling(toggleToken);
    updateLogoRemoteUI();
    if($("page-logo")&&$("page-logo").classList.contains("on")){try{drawLogoStage();}catch(e){}}
  }
}
async function logoOutDevices(){
  const st=$("logoOutStatus");if(st)st.textContent="덱링크 장치 찾는 중…";
  try{
    const d=await cgPost("/api/logo-out/devices",{});
    const list=$("logoOutDeviceList");if(list){list.innerHTML="";(d.devices||[]).forEach(name=>{const o=document.createElement("option");o.value=name;list.appendChild(o);});}
    if(d.devices&&d.devices.length){
      if($("logoOutFill")&&!$("logoOutFill").value)$("logoOutFill").value=d.devices[2]||d.devices[0];
      if($("logoOutKey")&&!$("logoOutKey").value)$("logoOutKey").value=d.devices[3]||d.devices[1]||d.devices[0];
      logoOutSaveSettings();
      if(st)st.textContent="장치 "+d.devices.length+"개 찾음: "+d.devices.join(", ");
      toast("로고송출 장치 "+d.devices.length+"개를 찾았습니다");
    }else if(st)st.textContent=d.note||"장치를 찾지 못했습니다";
  }catch(err){if(st)st.textContent="장치 찾기 실패: "+err.message;}
}
/* v1.6.12: 로고송출 PVW→PGM 절체 (기존 로고를 지우고 선택 슬롯 하나만 PGM으로)
   v1.6.19: 수동 스위처 TAKE — LOGO 송출 ON 중이면 0.45초 크로스페이드로 PGM 절체하고, 직후 목록의
   아래 줄(마지막이면 순환하지 않고 그대로 유지)을 PVW 스탠바이로 자동 이동한다.
   자동 로고 세트/플레이리스트 타이머가 돌고 있으면 먼저 깔끔히 멈추고 수동 전환으로 넘어간다. */
function logoTakeSlot(id,quiet){
  state.logoOverlapCleared=false;
  const items=state.logoItems||[];
  const i=items.findIndex(x=>x&&x.id===id);
  if(i<0){if(!quiet)toast("먼저 로고 목록에서 송출할 슬롯(PVW)을 고르세요");return false;}
  ensureLogoMasterOn();
  const now=Date.now();
  const prevOnAir=logoOnAirId(now);
  /* 1) 자동 재생 타이머 정지 + 수동 모드 (고유 ID 기준 상태 초기화) */
  state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;
  state.logoPlay.mode="all";state.logoPlay.sectionIds=null;state.logoPlay.manual=true;logoPlayCmdBump();
  state.logoPgmId=id;
  const onAir=!!state.logoOut.onAir&&(!!state.logoOut.running||!!state.logoOut.forceAir)&&state.logoOut.outputState!=="error";
  const doFade=onAir&&!state.logoOverlap;
  /* v1.6.20: 크로스페이드 시간은 사용자 설정(logoFadeMs). 0초면 하드컷 */
  const fadeMs=logoFadeMs();
  logoOutInvalidate();
  if(doFade){
    state.logoOut.fadeUntil=now+fadeMs;
    if(fadeMs>0){
      /* 목표 프레임(새 로고 단독)을 먼저 fade=fadeMs 로 보낸 뒤 미리보기용 크로스페이드를 건다 */
      if(state.logoOut.running&&!state.logoOut.forceAir&&!state.logoOut.toggling){
        try{logoOutPush(fadeMs);}catch(e){}
      }
      if(prevOnAir&&prevOnAir!==id)logoFadeBegin(prevOnAir,id,Date.now());
      else logoFadeInvalidate();
    }else{
      /* 0초 하드컷 — 이전 페이드를 무효화하고 새 프레임을 fade=0 으로 즉시 보낸다 */
      logoFadeInvalidate();state.logoPgmFade=null;
      if(state.logoOut.running&&!state.logoOut.forceAir&&!state.logoOut.toggling){
        try{logoOutPush(0);}catch(e){}
      }
    }
  }else{
    logoFadeInvalidate();state.logoPgmFade=null;
    const pg=$("cvLogoPgm");
    if(pg){try{pg.getContext("2d").clearRect(0,0,1920,1080);}catch(e){}}
    logoOutSync();
  }
  /* 2) 다음 줄 자동 스탠바이 — 마지막 항목이면 순환하지 않고 그대로 유지 */
  const nextId=logoAutoStandbyAfter(id)||id;
  state.logoSelected=nextId;
  renderLogoList();loadLogoEditor();drawLogoStage();updateLogoRemoteUI();
  if(!quiet){
    const nextIt=logoItemById(nextId);
    const nextMsg=(nextId!==id&&nextIt)?(" · 다음 스탠바이 "+(items.indexOf(nextIt)+1)+"번 "+(nextIt.name||"로고")):" · 마지막 항목 유지";
    toast("TAKE — PGM 절체: "+(i+1)+"번 "+(items[i].name||"로고")+nextMsg+(onAir?"":" · LOGO 송출 OFF — PGM 미리보기만 (송출은 [LOGO 송출 ON])"));
  }
  return true;
}
function logoTakePvw(){
  const it=logoSelected();
  if(!it){toast("먼저 로고 목록에서 송출할 슬롯(PVW)을 고르세요");return false;}
  return logoTakeSlot(it.id,false);
}
function logoNextTake(){
  const items=state.logoItems||[];
  if(!items.length){toast("로고송출 목록이 비어 있습니다");return false;}
  /* v1.6.19: '다음 TAKE' — 지금 PGM(없으면 선택 슬롯)의 아래 줄을 바로 TAKE한다 (마지막이면 처음으로 순환) */
  let base=state.logoPgmId||state.logoSelected;
  if(state.logoPlay.playing){const on=logoOnAirId(Date.now());if(on)base=on;}
  let i=items.findIndex(x=>x&&x.id===base);
  i=(i+1+items.length)%items.length;
  return logoTakeSlot(items[i].id,false);
}
function logoStandbyPvw(){
  const it=logoSelected();
  const items=state.logoItems||[];
  if(!it){toast("먼저 로고 목록에서 스탠바이할 슬롯을 고르세요");return false;}
  ensureLogoMasterOn();
  /* v1.6.19/v1.6.20: 자동 세트/플레이리스트가 돌고 있으면 지금 송출 중인 로고를 PGM 에 유지한 채 타이머만 멈추고 수동 스탠바이로 */
  const wasPlaying=!!state.logoPlay.playing;
  logoStopAutoKeepAir();
  state.logoPlay.manual=true;logoPlayCmdBump();
  if(wasPlaying&&state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.sending&&!state.logoOut.toggling&&!state.logoOut.forceAir&&Date.now()>=+state.logoOut.fadeUntil){
    try{logoOutPush(0);}catch(e){}
  }
  logoRedrawAll();renderLogoList();loadLogoEditor();
  toast("PVW 스탠바이 — "+(items.indexOf(it)+1)+"번 "+(it.name||"로고"));
  return true;
}
function logoClearPgm(quiet){
  state.logoPgmId=null;
  state.logoOverlapCleared=true;   // 겹침 표시에서도 화면을 비운다 (TAKE·송출 ON 때 해제)
  state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;state.logoPlay.mode="all";state.logoPlay.sectionIds=null;state.logoPlay.manual=true;
  logoPlayCmdBump();
  logoFadeInvalidate();
  logoOutInvalidate();
  if(state.logoOut.running&&!state.logoOut.sending){try{logoOutPush(0);}catch(e){}}
  updateLogoRemoteUI();renderLogoList();drawLogoStage();
  if(quiet!==true)toast("PGM 로고 화면을 비웠습니다 (투명)");
  return true;
}
/* v1.6.13: 🏷️ 로고송출 탭 키보드 선택 이동 — ↑↓·PageUp/PageDown·Home/End */
function logoSelectByKey(key){
  const items=state.logoItems||[];
  if(!items.length)return false;
  let cur=items.findIndex(it=>it&&it.id===state.logoSelected);
  if(cur<0)cur=0;
  let ni=cur;
  if(key==="ArrowDown")ni=Math.min(items.length-1,cur+1);
  else if(key==="ArrowUp")ni=Math.max(0,cur-1);
  else if(key==="PageDown")ni=Math.min(items.length-1,cur+10);
  else if(key==="PageUp")ni=Math.max(0,cur-10);
  else if(key==="Home")ni=0;
  else if(key==="End")ni=items.length-1;
  /* v1.6.19: 키보드로 선택하는 순간 '수동 스탠바이 의도' — LOGO 송출 ON 이 자동 플레이리스트를 시작하지 않는다
     v1.6.20: 자동 재생 중이었으면 현재 PGM 은 유지한 채 타이머만 정지한다 */
  const wasAuto=logoManualTakeover();
  state.logoPlay.manual=true;logoPlayCmdBump();
  if(items[ni]&&items[ni].id!==state.logoSelected){
    state.logoSelected=items[ni].id;
    renderLogoList();loadLogoEditor();drawLogoStage();
  }
  if(wasAuto){try{logoOutSync();}catch(e){}}
  const row=document.querySelector("#logoItemList .logo-item.on-sel");
  if(row&&row.scrollIntoView){try{row.scrollIntoView({block:"nearest"});}catch(e){}}
  return true;
}
/* v1.6.13: LOGO 송출 ON 시 체크된 로고를 플레이리스트처럼 자동 송출 —
   선택된 구간 모드가 있으면 그 구간을, 아니면 체크된 목록 순환을 시작한다.
   1개만 있거나 표시 시간이 0초면 해당 로고를 즉시 PGM으로 송출하고 유지한다. */
function logoAutoPlaylistStart(){
  const items=state.logoItems||[];
  if(!items.length)return false;
  ensureLogoMasterOn();
  state.logoPlay.manual=false;logoPlayCmdBump();
  if(state.logoPlay&&state.logoPlay.mode==="section"&&Array.isArray(state.logoPlay.sectionIds)){
    const ids=state.logoPlay.sectionIds.filter(id=>items.some(it=>it&&it.id===id));
    if(ids.length)return logoRunSectionIds(ids,true);
  }
  const seq=logoPlaySeq();
  if(!seq.length){
    const sel=logoSelected();
    if(sel)return logoTakeSlot(sel.id,true);
    toast("먼저 로고 목록에서 송출할 로고를 추가하고 체크하세요");
    return false;
  }
  if(seq.length===1){
    const it=seq[0].it;
    const now=Date.now();
    state.logoPlay.mode="all";state.logoPlay.sectionIds=null;state.logoPlay.manual=false;
    state.logoPlay.playing=true;state.logoPlay.idx=seq[0].i;state.logoPlay.curId=it.id;state.logoPlay.startedAt=now;state.logoPlay.lastTickAt=now;
    state.logoPgmId=it.id;
    logoRedrawAll();renderLogoList();
    toast("▶ 로고 플레이리스트 시작 — "+(it.name||"로고")+" 유지");
    return true;
  }
  logoPlayStart();
  return true;
}
/* v1.6.19: 수동 스탠바이 로고를 바로 PGM 송출하고 아래 줄을 PVW 스탠바이로 올린다 (자동 플레이리스트를 시작하지 않는다)
   v1.6.20: selId 를 넘기면 비동기 시작 시점에 찍은 스냅샷 대상을 그대로 쓴다 */
function logoManualOnAirFromStandby(selId){
  const sel=selId?logoItemById(selId):logoSelected();
  if(!sel)return false;
  const items=state.logoItems||[];
  const i=items.indexOf(sel);
  state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;
  state.logoPlay.mode="all";state.logoPlay.sectionIds=null;state.logoPlay.manual=true;logoPlayCmdBump();
  logoFadeInvalidate();
  state.logoPgmId=sel.id;
  const nextId=logoAutoStandbyAfter(sel.id)||sel.id;
  state.logoSelected=nextId;
  const nextIt=logoItemById(nextId);
  const nextMsg=(nextId!==sel.id&&nextIt)?(" · 다음 스탠바이 "+(items.indexOf(nextIt)+1)+"번 "+(nextIt.name||"로고")):" · 마지막 항목 유지";
  toast("● LOGO 송출 ON — "+(i+1)+"번 "+(sel.name||"로고")+" PGM 송출"+nextMsg);
  return true;
}
/* v1.6.16: 단일 토글 LOGO 송출 ON/OFF — ON 이면 (장치가 꺼져 있을 때만 1회 start) 체크된 로고/세트를
   페이드 인으로 송출하고, OFF 는 DeckLink 장치를 유지한 채 로고만 페이드 아웃한다.
   v1.6.19: ↑↓·Enter 등 수동 스탠바이(manual) 상태에서 ON 하면 자동 플레이리스트 대신 그 PVW 로고를 PGM으로 송출한다.
   v1.6.20: 실제 DeckLink 출력 성공 / 미리보기 전용(장치 미설정) / 출력 오류(장치 시작 실패) 상태를 분리하고,
   요청 시작 시점의 대상·모드를 스냅샷으로 확정한다. 대기 중 OFF 가 오면 이전 ON 결과로 재송출하지 않는다. */
async function logoBroadcastOn(){
  if(logoOutLocked())return false;
  state.logoOverlapCleared=false;
  const toggleToken=logoOutMarkToggling();
  const myGen=logoOutBumpGeneration();   /* 새 ON 세대 — 이전 ON/OFF 의 늦은 프레임 결과는 무시된다 */
  state.logoOut.onPending=true;
  let snap=null;
  try{
    snap=logoPlayCmdSnapshot();   /* v1.6.20: 비동기 시작 시점의 송출 대상·모드 스냅샷 */
    let ok=false,previewOnly=false;
    const already=!!state.logoOut.running&&!state.logoOut.forceAir&&state.logoOut.outputState!=="error";
    if(already)ok=true;
    else{
      try{ok=await logoOutStart(true,true);}catch(e){ok=false;}
      /* 장치 미설정(Fill/Key 공란)이라 시작에 실패한 것은 출력 오류가 아니라 '미리보기 전용' 모드다 */
      if(!ok){
        const fillV=($("logoOutFill")||{}).value?$("logoOutFill").value.trim():"";
        const keyV=($("logoOutKey")||{}).value?$("logoOutKey").value.trim():"";
        if(!fillV||!keyV)previewOnly=true;
      }
    }
    /* v1.6.20: 기다리는 동안 OFF(또는 새 세대)가 들어왔으면 이전 ON 결과로 재송출하지 않는다 (OFF 최우선) */
    if((+state.logoOut.generation||0)!==myGen){
      if(ok&&state.logoOut.running&&!state.logoOut.onAir)refreshLogoOutStatus();
      return false;
    }
    if(!ok&&!previewOnly){
      /* DeckLink 시작 실패 — 실제 송출 중인 것처럼 표시하지 않는다 (출력 오류 상태) */
      state.logoOut.onAir=false;state.logoOut.forceAir=false;state.logoOut.outputState="error";
      if(!state.logoOut.lastError)state.logoOut.lastError="DeckLink 출력 시작 실패";
      updateLogoRemoteUI();
      const stx=$("logoOutStatus");
      if(stx)stx.textContent="로고송출: ⚠ 출력 오류 — DeckLink 시작에 실패해 실제 송출되지 않았습니다 · "+state.logoOut.lastError;
      toast("⚠ 로고송출 시작 실패 — DeckLink 출력 오류로 송출하지 않았습니다 ("+state.logoOut.lastError+")");
      return false;
    }
    if(ok&&state.logoOut.running&&!state.logoOut.forceAir){
      state.logoOut.forceAir=false;state.logoOut.outputState="decklink";
      toast("● LOGO 송출 ON — 로고송출 ON AIR");
    }else{
      /* 미리보기 전용 — 실제 DeckLink 출력 없이 화면(PGM 미리보기)만 동작 */
      state.logoOut.running=true;state.logoOut.forceAir=true;state.logoOut.outputState="preview";
      state.logoOut.lastError="";
      updateLogoRemoteUI();
      const stv=$("logoOutStatus");
      if(stv)stv.textContent="로고송출: ◐ 미리보기 전용 — DeckLink 장치가 설정되지 않아 실제 출력 없이 화면(PGM 미리보기)만 동작합니다.";
      toast("◐ 로고 미리보기 ON — DeckLink 미연결로 실제 출력 없이 화면(PGM 미리보기)만 동작합니다");
    }
    const fadeMs=logoFadeMs();
    state.logoOut.onAir=true;
    state.logoOut.fadeUntil=Date.now()+fadeMs;
    ensureLogoMasterOn();
    /* v1.6.20: 시작 시점 스냅샷으로 대상·모드를 확정 — 그 사이 수동 TAKE 등이 먼저 일어났으면 자동 재생을 다시 시작하지 않는다 */
    const cmdSame=(+state.logoPlay.cmdSeq||0)===snap.cmdSeq;
    if(cmdSame){
      if(snap.manual)logoManualOnAirFromStandby(snap.selId);
      else{
        if(snap.mode==="section"&&Array.isArray(snap.sectionIds)&&snap.sectionIds.length){
          state.logoPlay.mode="section";state.logoPlay.sectionIds=snap.sectionIds.slice();
        }
        logoAutoPlaylistStart();
      }
    }else if(!state.logoPgmId&&!state.logoPlay.playing&&logoSelected()){
      logoManualOnAirFromStandby(logoSelected().id);
    }
    logoOutInvalidate();
    /* PGM 미리보기 페이드 인 — 새로 나갈 화면을 캡처해 투명에서 페이드 인 (0초면 생략 = 하드컷) */
    try{
      if(fadeMs>0){
        const target=composeLogoOutput();
        const tc=mkCanvas(1920,1080);tc.getContext("2d").drawImage(target,0,0);
        logoPgmFadeStart({kind:"in",from:null,to:tc,dur:fadeMs});
      }else state.logoPgmFade=null;
    }catch(e){}
    updateLogoRemoteUI();
    if($("page-logo")&&$("page-logo").classList.contains("on")){try{drawLogoStage();}catch(e){}}
    if(state.logoOut.running&&!state.logoOut.forceAir)await logoOutPush(fadeMs);
    return true;
  }finally{
    if((+state.logoOut.generation||0)===myGen)state.logoOut.onPending=false;
    logoOutReleaseToggling(toggleToken);
    updateLogoRemoteUI();
    if($("page-logo")&&$("page-logo").classList.contains("on")){try{drawLogoStage();}catch(e){}}
  }
}
async function logoBroadcastOff(force){
  /* v1.6.17/v1.6.20: OFF 는 최우선 — 송출 중이거나 ON 진행 중이면 잠금과 상관없이 처리한다 */
  if(!force&&logoOutLocked()&&!state.logoOut.onAir&&!state.logoOut.onPending)return false;
  const toggleToken=logoOutMarkToggling();
  try{
    const cleared=await logoFadeOutOnly();
    if(cleared!==false)toast("● LOGO 송출 OFF — 로고를 페이드 아웃했습니다 (DeckLink 출력은 유지)");
    return cleared!==false;
  }finally{
    logoOutReleaseToggling(toggleToken);
    updateLogoRemoteUI();
    if($("page-logo")&&$("page-logo").classList.contains("on")){try{drawLogoStage();}catch(e){}}
  }
}
async function logoBroadcastToggle(){
  /* v1.6.17: 송출 중(ON AIR)이면 잠금과 상관없이 OFF 를 우선 실행한다.
     v1.6.20: ON 시작이 진행 중일 때(아직 ON AIR 아님)의 두 번째 클릭은 중복 실행 방지로 무시한다 (명시적 OFF 는 logoBroadcastOff 가 우선 처리) */
  if(state.logoOut.onAir)return logoBroadcastOff(true);
  if(logoOutLocked())return false;
  return logoBroadcastOn();
}
/* v1.6.13: 🏷️ 로고송출 탭 키보드 단축키 — 📡 방송송출과 동일하게 동작
   ↑↓·PageUp/Down·Home/End 선택 이동 · Enter PVW 스탠바이 · Space PGM TAKE · Esc 화면 비우기 */
document.addEventListener("keydown",e=>{
  const pg=$("page-logo");
  if(!pg||!pg.classList.contains("on"))return;
  if(e.isComposing||e.defaultPrevented)return;
  if(isTextEntryTarget(e.target))return;   /* input·textarea·select·contentEditable 포커스 중에는 가로채지 않는다 */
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
function toggleLogoClock(){
  const it=logoSelected();
  if(!it||!logoIsUbc(it)){toast("UBC 로고 슬롯을 선택하세요 (UBC + 시계 프리셋)");return false;}
  it.clock=!it.clock;if(!it.clock)it.live=false;
  if(it.clock&&it.h<Math.round(it.w*0.45))it.h=Math.round(it.w*0.50);
  logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();
  toast(it.clock?"🕒 2줄 시계 ON — "+ubcClockTexts(Date.now()).dayText+" | "+ubcClockTexts(Date.now()).timeText:"🕒 2줄 시계 OFF");
  return true;
}
function toggleLogoLiv(){
  const it=logoSelected();
  if(!it||!logoIsUbc(it)){toast("UBC 로고 슬롯을 선택하세요 (UBC | SBS + 시계 LIVE 프리셋)");return false;}
  it.live=!it.live;if(it.live)it.clock=true;
  if(it.clock&&it.h<Math.round(it.w*0.45))it.h=Math.round(it.w*0.50);
  logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();
  toast(it.live?"LIVE ON — 시계 줄 오른쪽에 LIVE 표시":"LIVE OFF");
  return true;
}
function logoRemoteStep(dir){
  const items=state.logoItems||[];
  if(!items.length){toast("🏷️ 로고송출 탭에서 로고를 먼저 추가하세요");return;}
  const cur=logoOutCurrentSlot();
  let i=cur?cur.i:items.findIndex(it=>it&&it.id===state.logoSelected);
  if(i<0)i=0;
  i=(i+dir+items.length)%items.length;
  state.logoSelected=items[i].id;
  logoShowSlot(items[i].id);
  try{const qs=$("ovLogoQuickSlot");if(qs)qs.value=items[i].id;}catch(e){}
  renderLogoList();loadLogoEditor();
}
async function logoUploadFiles(files){
  for(const f of files){
    try{
      toast("로고 올리는 중… "+f.name);
      const buf=await f.arrayBuffer();
      const r=await fetch("/api/logo/upload?name="+encodeURIComponent(f.name),{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:buf});
      const d=await r.json();
      if(!d.ok)throw new Error(d.message||"올리지 못했습니다");
      addLogoItem(d.url,f.name,{origin:"import"});
    }catch(err){toast("로고 올리기 실패: "+err.message);}
  }
}
function logoRedrawAll(){
  if($("page-logo")&&$("page-logo").classList.contains("on"))drawLogoStage();
  try{logoOutSync();}catch(e){}
  try{drawCgPvw(true);}catch(e){}
}
function drawLogoStage(){
  if(!$("page-logo"))return;
  const t=Date.now();
  const items=state.logoItems||[];
  try{drawLogoOutputPreviews(t);}catch(e){}
  const st=$("logoPlayStatus");
  if(st){
    if(state.logoPlay.playing){
      const p=logoPlaylistState(t),cur=p&&items[p.idx];
      const modeTag=state.logoPlay.mode==="section"?"구간 실행 ":"플레이리스트 재생 ";
      st.textContent=modeTag+(p?((p.pos+1)+"/"+p.total):"")+(cur?" · "+(cur.name||"로고"):"")+" ("+((p&&p.dur>0)?Math.max(0,Math.ceil(p.dur-p.elapsed/1000))+"초 남음":(state.logoPlay.mode==="section"&&p&&p.hold?"유지":"계속"))+")";
    }else{
      const sel=logoSelected(),pg=logoItemById(state.logoPgmId);
      const selNo=sel?items.indexOf(sel)+1:0,pgNo=pg?items.indexOf(pg)+1:0;
      st.textContent="정지 · PVW "+(sel?selNo+"번 "+(sel.name||"로고"):"없음")+" · PGM "+(pg?pgNo+"번 "+(pg.name||"로고"):"없음")+(state.logoOverlap?" · 겹침 표시 ON":"");
    }
  }
  const csel=$("logoCenterSel");
  if(csel){
    const sel=logoSelected();
    csel.textContent=sel?("PVW: "+(items.indexOf(sel)+1)+"번 "+(sel.name||"로고")):"PVW: 선택 슬롯 없음";
  }
}
function renderLogoList(){
  const box=$("logoItemList");if(!box)return;
  box.innerHTML="";
  const items=state.logoItems||[];
  if($("logoCount"))$("logoCount").textContent=items.length+"개";
  if($("logoOverlapOn"))$("logoOverlapOn").checked=!!state.logoOverlap;
  if(!items.length){
    const e=document.createElement("div");e.className="logo-empty";e.textContent="위 UBC 기본 로고·파일 임포트로 추가하거나 [＋ LIVE 글자]·[＋ 공지 배너]·[＋ 빈 페이지]를 눌러 보세요.";box.appendChild(e);
  }else{
    const ps=logoPlaylistState(Date.now());
    let pgmId=null;
    if(state.logoMaster!==false&&!state.logoOverlap){
      if(state.logoPlay.playing){if(ps&&items[ps.idx])pgmId=items[ps.idx].id;}
      else pgmId=state.logoPgmId;
    }
    items.forEach((it,i)=>{
      const isBlank=!it.src&&!it.kind;
      const onPgm=!!(pgmId&&pgmId===it.id);
      const onStandby=!onPgm&&it.id===state.logoSelected;
      const row=document.createElement("div");
      row.className="logo-item draggable"+((it.id===state.logoSelected)?" on-sel":"")+((state.logoPlay.playing&&ps&&ps.idx===i)?" playing":"")+(onPgm?" pgmrow":"")+(isBlank?" blank":"");
      row.dataset.id=it.id;row.draggable=true;
      row.title=(i+1)+"번 슬롯 — 끌어 순서 변경 · 누르면 PVW로 선택 · [TAKE]로 PGM 절체";
      const no=document.createElement("span");no.className="lg-no";no.textContent=String(i+1).padStart(2,"0");
      const cb=document.createElement("input");cb.type="checkbox";cb.checked=!!it.on;cb.title="겹침 표시·플레이리스트 대상 ON/OFF";
      cb.addEventListener("click",e=>e.stopPropagation());
      cb.addEventListener("change",()=>{it.on=cb.checked;if(state.logoPlay.playing&&!it.on)logoManualTakeover();logoItemsSave();renderLogoList();logoRedrawAll();updateOverlayDataStatusUI();loadLogoEditor();});
      const nm=document.createElement("span");nm.className="lg-nm";nm.textContent=(i+1)+". "+(it.name||"로고");
      const du=document.createElement("span");du.className="lg-du lg-badge";du.dataset.id=it.id;
      const durTxt=((+it.duration>0)?it.duration+"초":"계속");
      du.textContent=(onPgm?"PGM · ":"")+(isBlank?"빈 페이지·"+durTxt:durTxt);
      du.title="클릭: 표시 시간 순환 (계속 → 3초 → 5초 → 10초) · 우클릭: 메뉴";
      du.setAttribute("role","button");du.tabIndex=-1;
      du.addEventListener("click",e=>{
        e.stopPropagation();
        logoManualTakeover();
        state.logoSelected=it.id;state.logoPlay.manual=true;logoPlayCmdBump();
        const cur=Math.max(0,+it.duration||0);
        const next=cur===0?3:(cur<5?5:(cur<10?10:0));
        it.duration=next;
        if(state.logoPlay.playing&&!it.on)logoManualTakeover();
        logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
        toast("⏱ 표시 시간 — "+(it.name||"로고")+" · "+(next>0?next+"초":"계속(0초)"));
      });
      row.append(no,cb,nm);
      if(onPgm){const tag=document.createElement("span");tag.className="lg-pgm";tag.textContent="ON";row.append(tag);}
      else if(onStandby){const st=document.createElement("span");st.className="lg-pvw";st.title="PVW 스탠바이 — [TAKE](Space)로 PGM 송출";st.textContent="PVW";row.append(st);}
      row.append(du);
      row.addEventListener("click",()=>{const wasAuto=logoManualTakeover();state.logoSelected=it.id;state.logoPlay.manual=true;logoPlayCmdBump();renderLogoList();loadLogoEditor();drawLogoStage();if(wasAuto){try{logoOutSync();}catch(e){}}});
      box.appendChild(row);
    });
  }
  if(typeof renderLogoQuickSelects==="function")renderLogoQuickSelects();
  try{if(typeof renderLogoPairs==="function")renderLogoPairs();}catch(e){}
}
/* v1.6.7: 로고 슬롯 빠른 선택기(로고 탭 시작 슬롯 + 방송송출 시계·로고 빠른 전환) */
function renderLogoQuickSelects(){
  const items=state.logoItems||[];
  const fill=(sel,withNext)=>{
    if(!sel)return;
    const prev=sel.value;
    sel.innerHTML="";
    if(!items.length){
      const o=document.createElement("option");o.value="";o.textContent="슬롯 없음 — 🏷️ 로고송출 탭에서 추가";sel.appendChild(o);return;
    }
    items.forEach((it,i)=>{
      const o=document.createElement("option");o.value=it.id;
      const dur=+it.duration||0;
      let txt=(i+1)+"번 "+(it.name||"슬롯")+" · "+(dur>0?dur+"초":"계속");
      if(withNext)txt+=" → "+((items[i+1]?((i+2)+"번 "+(items[i+1].name||"슬롯")+" 유지"):"다음 없음(이 슬롯 유지)"));
      o.textContent=txt;sel.appendChild(o);
    });
    if(prev&&items.some(x=>x&&x.id===prev))sel.value=prev;
  };
  fill($("logoSectionStart"),true);
  fill($("ovLogoQuickSlot"),false);
  const sel=$("logoSectionStart");
  const idx=items.findIndex(x=>x&&x.id===(sel&&sel.value));
  const cur=items[idx];
  let label="▶ 선택 구간 실행";
  if(cur){
    const nx=items[idx+1];
    label="▶ 선택 구간 실행 ("+(idx+1)+"번"+(nx?" → "+(idx+2)+"번 유지":" 유지")+")";
  }
  const b1=$("btnLogoSectionRun"),b2=$("btnLogoSectionRun2");
  if(b1)b1.textContent=label;
  if(b2)b2.textContent=label;
}
function reorderLogoItems(from,to){
  const items=state.logoItems||[];const n=items.length;
  if(from<0||from>=n||!isFinite(from))return false;
  to=Math.max(0,Math.min(n-1,Math.round(+to)));
  if(to===from)return false;
  /* v1.6.20: 재생 중 현재 항목은 고유 ID(curId)로 추적 — 순서를 바꿔도 현재 PGM 이 바뀌지 않는다 */
  const curId=state.logoPlay.curId||((state.logoPlay.idx>=0&&items[state.logoPlay.idx])?items[state.logoPlay.idx].id:null);
  const selId=state.logoSelected;
  const [it]=items.splice(from,1);items.splice(to,0,it);
  state.logoSelected=(selId&&items.some(x=>x&&x.id===selId))?selId:(items[0]&&items[0].id)||null;
  if(curId){const ni=items.findIndex(x=>x&&x.id===curId);if(ni>=0){state.logoPlay.idx=ni;if(state.logoPlay.playing)state.logoPlay.curId=curId;}}
  logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();
  return true;
}
function addBlankLogoPage(){
  const items=state.logoItems||[];
  const n=items.filter(it=>it&&(!it.src||it.blank)).length+1;
  const it={id:newLogoId(),name:"빈 페이지"+(n>1?" "+n:""),on:true,src:"",x:0,y:0,w:200,h:100,alpha:1,duration:3,blank:true};
  items.push(it);state.logoSelected=it.id;logoItemsSave();
  renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  if(typeof syncLogoMasterUI==="function")syncLogoMasterUI();
  toast("⬜ 빈 페이지 슬롯을 추가했습니다 (기본 3초) — 아무것도 표시하지 않는 공백 슬롯입니다");
  return it;
}
function logoRunSectionIds(ids,quiet){
  state.logoOverlapCleared=false;
  const items=state.logoItems||[];
  const valid=(ids||[]).map(id=>items.find(it=>it&&it.id===id)).filter(Boolean);
  if(!valid.length)return false;
  const _nowSec=Date.now();
  state.logoPlay.playing=true;state.logoPlay.mode="section";state.logoPlay.sectionIds=valid.map(it=>it.id);
  state.logoPlay.idx=items.indexOf(valid[0]);state.logoPlay.curId=valid[0].id;state.logoPlay.startedAt=_nowSec;state.logoPlay.lastTickAt=_nowSec;
  state.logoPlay.manual=false;logoPlayCmdBump();
  /* v1.6.19: 자동 세트 재생 중에는 다음 순서 항목을 PVW 스탠바이에 올려 둔다(스위처 PVW/PGM 일치) */
  if(valid[1])state.logoSelected=valid[1].id;
  ensureLogoMasterOn();
  logoRedrawAll();renderLogoList();
  if(quiet!==true){
    const i=state.logoPlay.idx,next=valid[1],dur=+valid[0].duration||0;
    toast("▶ 선택 구간 실행 — "+(i+1)+"번 "+(valid[0].name||"슬롯")+" ("+(dur>0?dur+"초 후 자동 전환":"계속")+")"+(next?" → "+(items.indexOf(next)+1)+"번 "+(next.name||"슬롯")+" 유지":" 유지"));
  }
  return true;
}
function logoSectionStart(startId){
  const items=state.logoItems||[];
  let start=items.find(x=>x&&x.id===startId);
  if(!start){if(!items.length){toast("먼저 로고·공지·빈 페이지 슬롯을 추가하세요");return false;}start=items[0];}
  const i=items.indexOf(start);
  const sectionIds=[start.id];if(items[i+1])sectionIds.push(items[i+1].id);
  return logoRunSectionIds(sectionIds,false);
}
/* v1.6.14: 짝수 구간(1→2, 3→4, 5→6…) 원클릭 실행 + 자동 LOGO 송출 ON */
function logoPairSets(){
  const items=state.logoItems||[];const out=[];
  for(let i=0;i<items.length;i+=2){
    const a=items[i],b=items[i+1];
    if(!a)continue;
    out.push({start:i,ids:b?[a.id,b.id]:[a.id],label:b?((i+1)+"→"+(i+2)):((i+1)+"단독")});
  }
  return out;
}
async function logoRunPair(i,quiet){
  const items=state.logoItems||[];
  const a=items[i];if(!a)return false;
  const ids=[a.id];if(items[i+1])ids.push(items[i+1].id);
  state.logoSelected=a.id;
  logoRunSectionIds(ids,quiet===true);
  try{await logoBroadcastOn();}catch(e){}
  if(quiet!==true)toast("▶ 구간 "+(i+1)+(items[i+1]?"→"+(i+2):"")+" — 로고송출 ON + 바로 송출");
  return true;
}
function renderLogoPairs(){
  const box=$("logoPairBtns");if(!box)return;box.innerHTML="";
  const pairs=logoPairSets();
  if(!pairs.length){const e=document.createElement("span");e.className="hint";e.textContent="슬롯을 추가하면 1→2, 3→4 구간 버튼이 생깁니다";box.appendChild(e);return;}
  const items=state.logoItems||[];
  const curIds=Array.isArray(state.logoPlay.sectionIds)?state.logoPlay.sectionIds:[];
  pairs.forEach(pr=>{
    const b=document.createElement("button");b.type="button";b.className="act pair-btn";b.textContent=pr.label;
    const names=pr.ids.map(id=>{const it=items.find(x=>x&&x.id===id);return it?(it.name||"로고"):"";}).join(" → ");
    b.title=pr.label+" 구간실행 — "+names+" (누르면 LOGO 송출 ON + 바로 송출)";
    if(state.logoPlay.mode==="section"&&curIds.length===pr.ids.length&&pr.ids.every((id,k)=>curIds[k]===id))b.classList.add("on");
    b.addEventListener("click",()=>{logoRunPair(pr.start);});
    box.appendChild(b);
  });
}
function logoShowSlot(slotId){
  const items=state.logoItems||[];
  const i=items.findIndex(x=>x&&x.id===slotId);
  if(i<0){toast("먼저 로고·공지·빈 페이지 슬롯을 추가하세요");return false;}
  state.logoPgmId=slotId;
  const _nowShow=Date.now();
  state.logoPlay.playing=true;state.logoPlay.mode="section";state.logoPlay.sectionIds=[slotId];
  state.logoPlay.idx=i;state.logoPlay.curId=slotId;state.logoPlay.startedAt=_nowShow;state.logoPlay.lastTickAt=_nowShow;state.logoPlay.manual=false;
  logoPlayCmdBump();
  ensureLogoMasterOn();
  const pg=$("cvLogoPgm");if(pg){try{pg.getContext("2d").clearRect(0,0,1920,1080);}catch(e){}}
  logoOutSync();logoRedrawAll();renderLogoList();
  try{if($("ovLogoQuickSlot")&&state.logoItems.some(x=>x&&x.id===slotId)){renderLogoQuickSelects();$("ovLogoQuickSlot").value=slotId;}}catch(e){}
  toast("로고 슬롯 전환 — "+(i+1)+"번 "+(items[i].name||"슬롯")+" 유지");
  return true;
}
function syncLogoToolButtons(){
  const it=logoSelected();
  const ubc=logoIsUbc(it);
  const ck=$("btnLogoToolClock"),lv=$("btnLogoToolLive");
  if(ck){const on=!!(ubc&&it.clock);ck.classList.toggle("on",on);ck.setAttribute("aria-pressed",on?"true":"false");}
  if(lv){const on=!!(ubc&&it.live);lv.classList.toggle("on",on);lv.setAttribute("aria-pressed",on?"true":"false");}
  const lc=$("btnLayerClock"),lw=$("btnLayerWeather");
  if(lc){const on=logoClockLayerOn();lc.classList.toggle("on",on);lc.setAttribute("aria-pressed",on?"true":"false");}
  if(lw){const on=logoWeatherLayerOn();lw.classList.toggle("on",on);lw.setAttribute("aria-pressed",on?"true":"false");}
  const eb=$("btnLogoEditMode");if(eb){const on=!!state.logoEditMode;eb.classList.toggle("on",on);eb.setAttribute("aria-pressed",on?"true":"false");eb.textContent=on?"📡 송출모드로 돌아가기 (편집모드 ON)":"✏ 편집모드";eb.title=on?"지금은 편집모드입니다 — 누르면 편집을 마치고 송출모드(순수 리모컨)로 돌아갑니다":"편집모드 ON — 로고·시계·날씨를 끌어 고치고 하단 편집 패널·기본 템플릿 편집기를 엽니다";}
}
/* v1.6.14: 편집기 대상 — 기본 템플릿 편집 중이면 초안(draft), 아니면 선택 슬롯 */
function logoEditorItem(){
  if(state.logoTplEditKey){if(!state.logoTplDraft)state.logoTplDraft=Object.assign({},logoDefaultTemplate(state.logoTplEditKey));return state.logoTplDraft;}
  return logoSelected();
}
function logoEditorLoadingTpl(){return !!state.logoTplEditKey;}
function loadLogoEditor(){
  const tpl=logoEditorLoadingTpl();
  const it=logoEditorItem(),ttl=$("logoEditorTitle");
  const ep=logoEditingPreset();
  if(ttl)ttl.textContent=tpl?("⭐ 기본 템플릿 편집 · "+(it.name||"")):(ep?("✏️ 세트 '"+(ep.name||"세트")+"' 편집 · "+(it?(it.name||"로고"):"선택 없음")):(it?(it.name||"로고"):"선택 없음"));
  const dis=!it;
  ["lgName","lgOn","lgDuration","lgAlpha","lgX","lgY","lgW","lgH","btnLogoDelete","btnLogoUp","btnLogoDown","btnLogoResetPos","btnLogoSaveEdit","btnLogoDuplicate","btnLogoFitFull"].forEach(id=>{const el=$(id);if(el)el.disabled=dis;});
  if($("lgOn")&&tpl)$("lgOn").disabled=true;
  const isUbc=!!(it&&it.kind==="ubc"), isWx=!!(it&&it.kind==="ubcweather"), dyn=isUbc||isWx;
  const isNotice=!!(it&&it.kind==="notice");
  ["lgUbcTop","lgUbcTopText","lgUbcClock","lgUbcLive","lgUbcLiveText","lgUbcClockScale","lgUbcClockColor","lgUbcColor"].forEach(id=>{const el=$(id);if(el)el.disabled=dis||!dyn;});
  if($("lgUbcTopWrap"))$("lgUbcTopWrap").style.display=isUbc?"inline-flex":"none";
  if($("lgUbcOpts"))$("lgUbcOpts").style.display=dyn?"flex":"none";
  if($("lgNoticeOpts"))$("lgNoticeOpts").style.display=isNotice?"flex":"none";
  if($("lgWxOpts"))$("lgWxOpts").style.display=isWx?"flex":"none";
  if($("btnLogoSaveEdit"))$("btnLogoSaveEdit").textContent=tpl?"💾 기본 템플릿에 덮어쓰기 저장":"💾 수정 저장";
  if($("btnLogoDuplicate"))$("btnLogoDuplicate").style.display=tpl?"none":"";
  const dirtyEl=$("lgDirty");if(dirtyEl)dirtyEl.textContent=tpl?"템플릿 편집 중 — [💾 기본 템플릿에 덮어쓰기 저장]으로 저장":(ep?"세트에 자동 반영 중 — [📡 편집 완료 · 송출모드로]"+(state.logoEditDirty?" ● 수정됨":""):(state.logoEditDirty?"● 수정됨 — [💾 수정 저장]으로 확정":""));
  if(!it){syncLogoToolButtons();return;}
  const set=(id,v)=>{const el=$(id);if(el&&document.activeElement!==el)el.value=v;};
  const chk=(id,v)=>{const el=$(id);if(el&&document.activeElement!==el)el.checked=!!v;};
  set("lgName",it.name||"");
  chk("lgOn",it.on!==false);
  set("lgDuration",+it.duration||0);
  const a=Math.round(Math.max(0,Math.min(1,it.alpha==null?1:+it.alpha))*100);
  if($("lgAlpha")&&document.activeElement!==$("lgAlpha"))$("lgAlpha").value=a;if($("lgAlphaVal"))$("lgAlphaVal").textContent=a+"%";
  set("lgX",tpl?Math.round(it.x!=null?it.x:logoDefaultPos(it.w||220).x):Math.round(+it.x||0));
  set("lgY",tpl?Math.round(it.y!=null?it.y:56):Math.round(+it.y||0));
  set("lgW",Math.round(+it.w||200));set("lgH",Math.round(+it.h||100));
  set("lgUbcTop",it.topMode==="ubcsbs"?"ubcsbs":(it.topMode==="custom"?"custom":"ubc"));
  set("lgUbcTopText",it.topText||"");
  if($("lgUbcTopText"))$("lgUbcTopText").disabled=dis||!isUbc||it.topMode!=="custom";
  chk("lgUbcClock",!!it.clock);chk("lgUbcLive",!!it.live);
  set("lgUbcLiveText",it.liveText!=null&&it.liveText!==""?it.liveText:"LIVE");
  set("lgUbcClockScale",it.clockScale!=null?Math.round(+it.clockScale):100);
  set("lgUbcClockColor",it.clockColor||logoGlobalClockOpts().clockColor||"#ffffff");
  set("lgUbcColor",it.color||"#f3f4f6");
  /* 화면해설 고지·공지 — 문구·폰트·크기·줄간격·색·배경·둥글기·테두리 */
  const nd=logoNoticeDesign(it);
  set("lgNoticeTitle",nd.title);set("lgNoticeSub",nd.sub);
  if($("lgNoticeFont")){
    if(!$("lgNoticeFont").options.length)fillFontSelect("lgNoticeFont",it.font||"Pretendard");
    if(document.activeElement!==$("lgNoticeFont"))$("lgNoticeFont").value=it.font||"Pretendard";
  }
  set("lgNoticeTitleSize",it.titleSize?Math.round(+it.titleSize):0);
  set("lgNoticeSubSize",it.subSize?Math.round(+it.subSize):0);
  set("lgNoticeGap",it.lineGap?Math.round(+it.lineGap):0);
  set("lgNoticeColor",it.color||"#f3f4f6");set("lgNoticeBg",it.bg||"#000000");
  set("lgNoticeBgAlpha",Math.round((it.bgAlpha==null?0:+it.bgAlpha)*100));
  if($("lgNoticeBgAlphaVal"))$("lgNoticeBgAlphaVal").textContent=Math.round((it.bgAlpha==null?0:+it.bgAlpha)*100)+"%";
  set("lgNoticeRadius",Math.max(0,+it.radius||0));chk("lgNoticeBorder",it.border===true);
  set("lgNoticeBorderColor",it.borderColor||it.color||"#f3f4f6");set("lgNoticeBorderW",it.borderW!=null?+it.borderW:3);
  /* 날씨 슬롯 옵션 */
  const wl=it.wxLayout||state.logoStyle.weatherLayout||"ubc2col";
  set("lgWxLayout",wl==="oneline"?"oneline":(wl==="twoline"?"twoline":"ubc2col"));
  chk("lgWxBorder",it.wxBorder!=null?!!it.wxBorder:true);
  const hint=$("lgEditHint");
  if(hint)hint.textContent=tpl?"기본 템플릿 속성을 고친 뒤 [💾 기본 템플릿에 덮어쓰기 저장]을 누르세요.":(isNotice?"고지·공지 배너의 문구·폰트·크기·줄간격·색·배경·둥글기·테두리를 바로 편집합니다.":(isWx?"UBC 날씨 로고는 배치·테두리·시계 옵션을 바로 편집합니다.":(isUbc?"UBC 로고는 1줄 문구·시계/LIVE 문구·크기·글자색을 바로 바꿉니다.":"PNG·SVG·GIF·영상 로고는 위치·크기·투명도·표시 시간을 편집합니다.")));
  syncLogoDurationChips();
  syncLogoToolButtons();
}
/* v1.6.14: 편집기 입력값을 대상(슬롯 또는 템플릿 초안)에 반영 */
function logoEditorApplyInputs(it){
  if(!it)return;
  const v=id=>{const e=$(id);return e?e.value:undefined;};
  const ck=id=>{const e=$(id);return e?!!e.checked:false;};
  if(v("lgName")!=null)it.name=v("lgName");
  if(v("lgDuration")!=null)it.duration=Math.max(0,Math.min(600,Math.round(+v("lgDuration")||0)));
  if(v("lgAlpha")!=null)it.alpha=Math.max(0,Math.min(1,(+v("lgAlpha")||0)/100));
  if(v("lgX")!=null)it.x=Math.round(+v("lgX")||0);
  if(v("lgY")!=null)it.y=Math.round(+v("lgY")||0);
  if(v("lgW")!=null)it.w=Math.max(20,Math.min(1920,+v("lgW")||200));
  if(v("lgH")!=null)it.h=Math.max(10,Math.min(1080,+v("lgH")||100));
  if(!logoEditorLoadingTpl()&&$("lgOn"))it.on=ck("lgOn");
  const kind=it.kind||"";
  if(kind==="ubc"){
    it.topMode=v("lgUbcTop")==="ubcsbs"?"ubcsbs":(v("lgUbcTop")==="custom"?"custom":"ubc");
    it.topText=v("lgUbcTopText")||"";
    it.clock=ck("lgUbcClock");it.live=ck("lgUbcLive");if(!it.clock)it.live=false;if(it.live)it.clock=true;
    it.liveText=v("lgUbcLiveText")||"LIVE";
    it.clockScale=Math.max(50,Math.min(200,Math.round(+v("lgUbcClockScale")||100)));
    it.clockColor=v("lgUbcClockColor")||"";
    it.color=v("lgUbcColor")||"#f3f4f6";
  }else if(kind==="ubcweather"){
    it.clock=ck("lgUbcClock");it.live=ck("lgUbcLive");if(!it.clock)it.live=false;if(it.live)it.clock=true;
    it.liveText=v("lgUbcLiveText")||"LIVE";
    it.clockScale=Math.max(50,Math.min(200,Math.round(+v("lgUbcClockScale")||100)));
    it.clockColor=v("lgUbcClockColor")||"";
    it.color=v("lgUbcColor")||"#f3f4f6";
    it.wxLayout=v("lgWxLayout")||"ubc2col";
    it.wxBorder=ck("lgWxBorder");
  }else if(kind==="notice"){
    it.noticeTitle=v("lgNoticeTitle")!=null?v("lgNoticeTitle"):it.noticeTitle;
    it.noticeSub=v("lgNoticeSub")!=null?v("lgNoticeSub"):it.noticeSub;
    it.font=v("lgNoticeFont")||"Pretendard";
    it.titleSize=Math.max(0,+v("lgNoticeTitleSize")||0);it.subSize=Math.max(0,+v("lgNoticeSubSize")||0);
    it.lineGap=Math.max(0,+v("lgNoticeGap")||0);
    it.color=v("lgNoticeColor")||"#f3f4f6";it.bg=v("lgNoticeBg")||"#000000";
    it.bgAlpha=Math.max(0,Math.min(1,(+v("lgNoticeBgAlpha")||0)/100));
    it.radius=Math.max(0,+v("lgNoticeRadius")||0);
    it.border=ck("lgNoticeBorder");it.borderColor=v("lgNoticeBorderColor")||it.color;
    it.borderW=Math.max(0,+v("lgNoticeBorderW")||0);
  }
}
async function logoSaveEdit(){
  if(state.logoTplEditKey){await logoDefaultTemplateSave();return true;}
  const it=logoSelected();if(!it){toast("저장할 로고 슬롯을 먼저 선택하세요");return false;}
  logoEditorApplyInputs(it);
  logoItemsSave();state.logoEditDirty=false;
  renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  const i=(state.logoItems||[]).indexOf(it);
  toast("💾 수정 저장 — "+(i+1)+"번 "+(it.name||"로고")+" ("+it.w+"×"+it.h+", "+((+it.duration||0)>0?it.duration+"초":"계속")+")");
  return true;
}
function logoDuplicateSlot(){
  const it=logoSelected();if(!it){toast("복제할 로고 슬롯을 먼저 선택하세요");return null;}
  logoEditorApplyInputs(it);
  const copy=JSON.parse(JSON.stringify(it));
  copy.id=newLogoId();copy.name=(it.name||"로고")+" 복사본";
  copy.x=Math.max(0,(+copy.x||0)-24);copy.y=Math.min(1040,(+copy.y||0)+24);
  delete copy.presetKey;delete copy.builtin;
  state.logoItems.push(copy);state.logoSelected=copy.id;logoItemsSave();state.logoEditDirty=false;
  renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  toast("＋ 새 슬롯으로 복제 — '"+copy.name+"' 추가");
  return copy;
}
/* v1.6.14: 기본 템플릿 불러오기·덮어쓰기 저장·기본값 복원 */
function logoTplLoadSelected(){
  const sel=$("logoDefaultEditSel");
  const key=sel?sel.value:"ubc";
  if(!key||!DEFAULT_LOGO_PRESETS.some(d=>d.key===key))return false;
  state.logoTplEditKey=key;
  state.logoTplDraft=Object.assign({},logoDefaultTemplate(key));
  loadLogoEditor();
  toast("✏ 기본 템플릿 '"+(state.logoTplDraft.name||key)+"' 불러옴 — 편집 후 [💾 기본 템플릿에 덮어쓰기 저장]");
  return true;
}
function logoTplEndEdit(){
  state.logoTplEditKey=null;state.logoTplDraft=null;loadLogoEditor();
}
async function logoDefaultTemplateSave(){
  let key=state.logoTplEditKey||(($("logoDefaultEditSel")||{}).value)||"ubc";
  if(!state.logoTplDraft)state.logoTplDraft=Object.assign({},logoDefaultTemplate(key));
  const d=state.logoTplDraft;
  logoEditorApplyInputs(d);
  const def=DEFAULT_LOGO_PRESETS.find(v=>v.key===key);
  if(!def)return false;
  const ov={};
  for(const k of Object.keys(d)){
    if(["id","key","on","alpha","src","origin","presetKey","builtin"].includes(k))continue;
    if(typeof d[k]==="object"){try{ov[k]=JSON.parse(JSON.stringify(d[k]));}catch(e){}continue;}
    if(d[k]!==def[k])ov[k]=d[k];
  }
  const all=logoDefaultOverrides();all[key]=Object.assign({},all[key]||{},ov,{name:d.name||def.name});
  logoDefaultOverridesSave(all);
  state.logoTplEditKey=null;state.logoTplDraft=null;
  renderLogoDefaultButtons();loadLogoEditor();
  toast("💾 기본 템플릿 저장 — '"+(d.name||def.name)+"' (다음부터 이 템플릿 버튼으로 추가됩니다)");
  return true;
}
function logoDefaultTemplateReset(){
  const key=state.logoTplEditKey||(($("logoDefaultEditSel")||{}).value)||"ubc";
  const all=logoDefaultOverrides();if(all[key]){delete all[key];logoDefaultOverridesSave(all);}
  state.logoTplDraft=state.logoTplEditKey?Object.assign({},logoDefaultTemplate(key)):null;
  renderLogoDefaultButtons();loadLogoEditor();
  toast("↺ 기본값 복원 — '"+(logoDefaultTemplate(key).name)+"'");
  return true;
}
function moveLogoItem(dir){
  const items=state.logoItems||[],i=items.findIndex(x=>x&&x.id===state.logoSelected);
  if(i<0)return;
  const j=i+dir;if(j<0||j>=items.length)return;
  const curId=state.logoPlay.curId||((state.logoPlay.idx>=0&&items[state.logoPlay.idx])?items[state.logoPlay.idx].id:null);
  const tmp=items[i];items[i]=items[j];items[j]=tmp;
  if(curId){const ni=items.findIndex(x=>x&&x.id===curId);if(ni>=0){state.logoPlay.idx=ni;if(state.logoPlay.playing)state.logoPlay.curId=curId;}}
  logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();
  toast("로고 순서를 옮겼습니다 ("+(j+1)+"번)");
}
function logoPresetItemSummary(it){if(!it)return "";const d=+it.duration||0;return (it.name||"로고")+"("+(d>0?d+"초":"계속")+")";}
function logoPresetModeText(t){
  const items=Array.isArray(t.items)?t.items:[];
  if(t.mode==="section"&&Array.isArray(t.sectionIds)){
    const idx=t.sectionIds.map(id=>items.findIndex(it=>it&&it.id===id)).filter(i=>i>=0);
    /* v1.6.15: 숫자만 있는 구간 대신 실제 로고 이름과 표시 시간을 그대로 보여 준다 */
    if(idx.length)return "구간 "+idx.map(i=>i+1).join("→")+" · "+idx.map(i=>logoPresetItemSummary(items[i])).join(" → ");
  }
  const onItems=items.filter(it=>it&&it.on!==false);
  return "전체 "+onItems.length+"개"+(onItems.length?" · "+onItems.slice(0,4).map(logoPresetItemSummary).join(" → ")+(onItems.length>4?" …":""):"");
}
function renderLogoPresets(){
  const box=$("logoPresetList");if(!box)return;box.innerHTML="";
  const list=Array.isArray(state.logoPresets)?state.logoPresets:[];
  if(!list.length){const e=document.createElement("div");e.className="logo-empty";e.textContent="저장된 로고 세트가 없습니다. 로고 순서 행을 우클릭 → [＋ 현재 구성으로 새 세트 추가]";box.appendChild(e);return;}
  const curIds=Array.isArray(state.logoPlay.sectionIds)?state.logoPlay.sectionIds:[];
  list.forEach(t=>{
    const row=document.createElement("div");row.className="logo-preset-row";row.dataset.name=t.name||"";row.dataset.id=t.id||"";
    /* v1.6.19: 지금 재생 중인 세트(on)·편집모드로 고치는 중인 세트(editing)를 강조 */
    const ids=Array.isArray(t.sectionIds)?t.sectionIds:[];
    if(state.logoPlay.playing&&state.logoPlay.mode==="section"&&ids.length&&ids.length===curIds.length&&ids.every((id,k)=>curIds[k]===id))row.classList.add("on");
    if(state.logoEditingPresetId&&t.id===state.logoEditingPresetId)row.classList.add("editing");
    const use=document.createElement("button");use.type="button";use.className="mytpl-use";
    const nm=document.createElement("span");nm.className="lps-nm";nm.textContent=(t.name||"세트");
    const mt=document.createElement("span");mt.className="lps-meta";mt.textContent=logoPresetModeText(t);
    use.append(nm,mt);
    use.title="누르면 이 로고 세트를 적용하고 자동으로 LOGO 송출 ON + 바로 송출합니다 · 우클릭: 편집(편집모드)·이름 변경·덮어쓰기·삭제";
    use.addEventListener("click",()=>{applyLogoPreset(t,{powerOn:true});});
    const del=document.createElement("button");del.type="button";del.className="mytpl-del";del.textContent="×";del.title="세트 삭제";
    del.addEventListener("click",async e=>{
      e.stopPropagation();
      await deleteLogoSavedPreset(t);
    });
    row.append(use,del);box.appendChild(row);
  });
}
function snapshotLogoItems(){return JSON.parse(JSON.stringify(state.logoItems||[]));}
/* =====================================================================
   v1.6.15: 로고 세트 내보내기 / 불러오기 (.json)
   · 내보내기: 현재 로고 세트(logoPresets)와 로고 목록(logoItems)을 JSON 파일로 내려받기
   · 불러오기: JSON 파일의 세트/슬롯을 안전하게 추가(이름 중복 시 자동 새 이름) + 첫 세트 적용
   ===================================================================== */
const LOGO_PRESET_EXPORT_KIND="logo-presets", LOGO_PRESET_EXPORT_VERSION="1.6.24";
function logoPresetExportPayload(){
  return {app:"PhotoShop",appName:"LiveCG Studio",kind:LOGO_PRESET_EXPORT_KIND,backupVersion:1,version:LOGO_PRESET_EXPORT_VERSION,
    exportedAt:new Date().toISOString(),
    presets:JSON.parse(JSON.stringify(state.logoPresets||[])),
    items:JSON.parse(JSON.stringify(state.logoItems||[]))};
}
function exportLogoSets(){
  const payload=logoPresetExportPayload();
  const name="LiveCG-로고세트.json";
  try{
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>{try{URL.revokeObjectURL(url);}catch(e){}},1000);
    toast("📤 로고 세트 내보내기 — "+name+" (세트 "+payload.presets.length+"개 · 슬롯 "+payload.items.length+"개)");
  }catch(e){toast("로고 세트 내보내기 실패: "+e.message);}
  return payload;
}
function isImportedLogoItemLike(x){return !!(x&&typeof x==="object"&&("src" in x||"kind" in x||"presetKey" in x||"blank" in x));}
function sanitizeImportedLogoItem(raw){
  if(!raw||typeof raw!=="object")return null;
  const src=typeof raw.src==="string"?raw.src:"";
  const kind=["ubc","ubcweather","notice"].includes(raw.kind)?raw.kind:"";
  if(!kind&&!src&&!raw.blank)return null;
  const w=Math.max(20,+raw.w||220),h=Math.max(10,+raw.h||120);
  const it=Object.assign({},raw,{id:newLogoId(),name:String(raw.name||"로고"),on:raw.on!==false,src,kind,w,h,
    x:Math.round(+raw.x||logoDefaultPos(w).x),y:Math.round(+raw.y||logoDefaultPos(w).y),
    alpha:raw.alpha==null?1:Math.max(0,Math.min(1,+raw.alpha)),
    duration:Math.max(0,Math.min(600,Math.round(+raw.duration||0)))});
  if(!kind&&!src&&!it.blank)return null;
  return it;
}
function sanitizeImportedLogoPreset(raw){
  if(!raw||typeof raw!=="object"||typeof raw.name!=="string"||!raw.name.trim())return null;
  const rawItems=Array.isArray(raw.items)?raw.items:[];
  const items=[],idMap={};
  for(const ri of rawItems){
    const it=sanitizeImportedLogoItem(ri);if(!it)continue;
    if(ri&&ri.id)idMap[ri.id]=it.id;
    items.push(it);
  }
  if(!items.length)return null;
  let sectionIds=null;
  if(Array.isArray(raw.sectionIds)&&raw.sectionIds.length)sectionIds=raw.sectionIds.map(id=>idMap[id]).filter(Boolean);
  const mode=(raw.mode==="section"&&sectionIds&&sectionIds.length)?"section":"all";
  if(mode!=="section")sectionIds=null;
  return {id:"lps"+Date.now().toString(36)+Math.random().toString(36).slice(2,6),name:raw.name.trim(),items:items,
    savedAt:+raw.savedAt||Date.now(),mode:mode,sectionIds:sectionIds};
}
function uniqueLogoPresetName(name){
  const used=new Set((state.logoPresets||[]).map(x=>x&&x.name));
  if(!used.has(name))return name;
  for(let i=2;i<1000;i++){const n=name+" ("+i+")";if(!used.has(n))return n;}
  return name+" "+Date.now();
}
function importLogoSetsFromText(text,fileName){
  if(!Array.isArray(state.logoItems))state.logoItems=[];
  if(!Array.isArray(state.logoPresets))state.logoPresets=[];
  let data;
  try{data=JSON.parse(String(text||""));}
  catch(e){toast("로고 세트 불러오기 실패 — JSON 파일이 아닙니다");return {ok:false,error:"json",presets:0,items:0};}
  let rawPresets=[],rawItems=[];
  if(Array.isArray(data)){
    const looksPreset=data.some(x=>x&&typeof x==="object"&&Array.isArray(x.items)&&x.items.some(isImportedLogoItemLike)&&!isImportedLogoItemLike(x));
    if(looksPreset)rawPresets=data;else rawItems=data;
  }else if(data&&typeof data==="object"){
    if(typeof data.name==="string"&&Array.isArray(data.items)&&data.items.length&&data.items.every(isImportedLogoItemLike)&&!Array.isArray(data.presets)){
      rawPresets=[data];
    }else{
      if(Array.isArray(data.presets))rawPresets=data.presets;
      if(Array.isArray(data.items)&&(data.kind===LOGO_PRESET_EXPORT_KIND||!rawPresets.length||data.items.some(isImportedLogoItemLike)))rawItems=data.items;
    }
  }
  const newPresets=[];
  for(const rp of rawPresets){
    const p=sanitizeImportedLogoPreset(rp);if(!p)continue;
    p.name=uniqueLogoPresetName(p.name);
    newPresets.push(p);
  }
  let applied=null;
  if(newPresets.length){
    state.logoPresets.push(...newPresets);
    logoPresetsSave();
    applied=newPresets[0].name;
    /* 첫 번째 불러온 세트를 먼저 적용(로고 목록이 그 세트 구성으로 바뀜) → 그 다음에 따로 담긴 슬롯(items)을 뒤에 추가 */
    try{applyLogoPreset(newPresets[0]);}catch(e){}
  }
  let addedItems=0,firstItemId=null;
  for(const ri of rawItems){
    const it=sanitizeImportedLogoItem(ri);if(!it)continue;
    if(state.logoItems.some(x=>x&&x.name===it.name&&(x.kind||"")===(it.kind||"")&&(x.presetKey||"")===(it.presetKey||"")))continue;
    if(state.logoItems.some(x=>x&&x.name===it.name))it.name=it.name+" (불러옴)";
    if(!firstItemId)firstItemId=it.id;
    state.logoItems.push(it);addedItems++;
  }
  if(addedItems){
    if(!state.logoSelected||!state.logoItems.some(x=>x&&x.id===state.logoSelected))state.logoSelected=firstItemId;
    logoItemsSave();ensureLogoMasterOn();
  }
  renderLogoList();loadLogoEditor();renderLogoPresets();logoRedrawAll();updateOverlayDataStatusUI();
  if(newPresets.length||addedItems){
    toast("📥 로고 세트 불러오기"+(fileName?" ("+fileName+")":"")+" — 세트 "+newPresets.length+"개 · 슬롯 "+addedItems+"개 추가"+(applied?" · 첫 세트 '"+applied+"' 적용":""));
  }else toast("불러올 수 있는 로고 세트·슬롯이 없습니다");
  return {ok:newPresets.length+addedItems>0,presets:newPresets.length,items:addedItems,applied:applied,presetNames:newPresets.map(p=>p.name)};
}
async function importLogoPresetFile(file){
  if(!file)return {ok:false,error:"nofile",presets:0,items:0};
  let text="";
  try{
    if(typeof file.text==="function")text=await file.text();
    else text=await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(String(fr.result||""));fr.onerror=()=>rej(fr.error||new Error("읽기 실패"));fr.readAsText(file);});
  }catch(e){toast("로고 세트 파일을 읽지 못했습니다: "+e.message);return {ok:false,error:"read",presets:0,items:0};}
  return importLogoSetsFromText(text,file.name||"");
}
async function saveLogoPreset(){
  const nm=(($("logoPresetName")&&$("logoPresetName").value)||"").trim();
  if(!nm){toast("로고 세트 이름을 입력하세요 (예: 1→2 화면해설·UBC)");return false;}
  state.logoPresets=Array.isArray(state.logoPresets)?state.logoPresets:[];
  const i=state.logoPresets.findIndex(x=>x&&x.name===nm);
  const inSection=state.logoPlay.mode==="section"&&Array.isArray(state.logoPlay.sectionIds)&&state.logoPlay.sectionIds.length>0;
  const items=snapshotLogoItems();
  const sectionIds=inSection?state.logoPlay.sectionIds.filter(id=>items.some(it=>it&&it.id===id)):null;
  const item={id:"lps"+Date.now().toString(36),name:nm,items:items,savedAt:Date.now(),mode:(sectionIds&&sectionIds.length)?"section":"all",sectionIds:sectionIds};
  if(i>=0){
    const ok=await appModalConfirm({title:"로고 세트 덮어쓰기",message:"'"+nm+"' 세트가 이미 있습니다. 현재 로고 구성으로 덮어쓸까요?",okText:"덮어쓰기",danger:true});
    if(!ok)return false;
    state.logoPresets[i]=item;
  }else state.logoPresets.push(item);
  logoPresetsSave();renderLogoPresets();toast("💾 로고 세트 저장: "+nm+" ("+logoPresetModeText(item)+", "+item.items.length+"개)");
  return true;
}
/* v1.6.16: 세트를 적용해도 사용자가 맞춰 둔 로고 위치·크기(x,y,w,h)는 절대 덮어쓰지 않는다.
   같은 슬롯(id → presetKey → 이름+종류 순)이 현재 목록에 있으면 현재 좌표를 그대로 유지한다. */
function logoPreserveGeometryFromCurrent(incoming){
  const prev=Array.isArray(state.logoItems)?state.logoItems:[];
  const keys=["x","y","w","h"];
  for(const it of incoming){
    if(!it)continue;
    const cur=prev.find(p=>p&&it.id&&p.id===it.id)
      ||prev.find(p=>p&&it.presetKey&&p.presetKey===it.presetKey)
      ||prev.find(p=>p&&(p.name||"")===(it.name||"")&&(p.kind||"")===(it.kind||""));
    if(!cur)continue;
    for(const k of keys){if(cur[k]!=null&&cur[k]!==""&&isFinite(+cur[k]))it[k]=+cur[k];}
  }
  return incoming;
}
/* v1.6.14: 저장된 세트 클릭 → 적용 + 자동 LOGO 송출 ON + 바로 플레이리스트/구간 송출 */
async function applyLogoPreset(t,opts){
  opts=opts||{};
  if(!t||!Array.isArray(t.items))return false;
  if(!opts.keepEditing)state.logoEditingPresetId=null;
  state.logoItems=logoPreserveGeometryFromCurrent(JSON.parse(JSON.stringify(t.items)));
  state.logoSelected=state.logoItems.length?state.logoItems[0].id:null;
  state.logoPgmId=null;logoFadeInvalidate();
  state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;state.logoPlay.mode="all";state.logoPlay.sectionIds=null;state.logoPlay.manual=false;
  logoPlayCmdBump();
  if(t.mode==="section"&&Array.isArray(t.sectionIds)){
    const ids=t.sectionIds.filter(id=>state.logoItems.some(it=>it&&it.id===id));
    if(ids.length){state.logoPlay.mode="section";state.logoPlay.sectionIds=ids.slice();}
  }
  logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  if(opts.powerOn){
    toast("▶ 로고 세트 '"+t.name+"' 적용 — LOGO 송출 ON + 바로 송출");
    try{await logoBroadcastOn();}catch(e){}
  }else{
    toast("로고 세트 '"+t.name+"' 적용 — "+t.items.length+"개");
  }
  return true;
}
/* =====================================================================
   v1.6.19: 로고 세트 우클릭 [✏️ 편집 (편집모드)] — 세트를 작업 목록에 불러와 편집모드로 진입,
   편집 중 바뀐 항목·순서·표시 시간·이름은 이 세트(logoPresets)에 자동 반영된다.
   ===================================================================== */
function logoEditingPreset(){return (state.logoPresets||[]).find(p=>p&&p.id===state.logoEditingPresetId)||null;}
function logoSyncEditingPreset(){
  const t=logoEditingPreset();
  if(!t)return null;
  const snap=snapshotLogoItems();
  t.items=snap;t.savedAt=Date.now();
  if(t.mode==="section"&&Array.isArray(t.sectionIds)){
    /* 편집모드에서 바뀐 목록 순서대로 구간(재생 순서)도 다시 이어 준다 — 지워진 항목은 제외 */
    const keep=new Set(t.sectionIds);
    t.sectionIds=snap.filter(it=>it&&keep.has(it.id)).map(it=>it.id);
    if(!t.sectionIds.length){t.mode="all";t.sectionIds=null;}
  }
  logoPresetsSave();
  return t;
}
async function editLogoPreset(t){
  if(!t||!Array.isArray(t.items))return false;
  /* 다른 세트를 편집 중이었다면 그 세트로의 자동 반영을 먼저 끊는다 — 새로 불러온 목록이 이전 세트에 덮이지 않게 */
  state.logoEditingPresetId=null;
  await applyLogoPreset(t,{powerOn:false,keepEditing:true});
  state.logoEditingPresetId=t.id||null;
  setLogoEditTarget("logo");
  setLogoEditMode(true);
  try{renderLogoPresets();}catch(e){}
  loadLogoEditor();
  toast("✏️ 로고 세트 편집 — '"+(t.name||"세트")+"' · 항목·순서·표시 시간·이름을 고치고 [📡 편집 완료 · 송출모드로]");
  return true;
}
/* =====================================================================
   v1.6.15: 로고 목록·세트·PVW 우클릭 컨텍스트 메뉴 · 이름 변경 · 표시 시간 빠른 선택
   ===================================================================== */
function logoDeleteItem(it){
  if(!it)return false;
  const items=state.logoItems||[];const i=items.indexOf(it);if(i<0)return false;
  /* v1.6.20: 재생 중 항목을 지워도 (지금 송출 중인 항목 자체가 아니면) 현재 PGM 과 재생 타이머를 그대로 유지한다 */
  const wasPlaying=!!state.logoPlay.playing;
  const curId=state.logoPlay.curId||((state.logoPlay.idx>=0&&items[state.logoPlay.idx])||{}).id||null;
  const wasCur=!!(wasPlaying&&(curId===it.id||state.logoPlay.idx===i));
  items.splice(i,1);
  if(state.logoPgmId===it.id&&!wasPlaying)state.logoPgmId=null;
  if(wasPlaying&&wasCur){
    const seq=logoPlaySeq();
    if(seq.length){
      const next=seq[Math.min(i,seq.length-1)]||seq[0];
      const _nowDel=Date.now();
      state.logoPlay.idx=next.i;state.logoPlay.curId=next.it.id;state.logoPlay.startedAt=_nowDel;state.logoPlay.lastTickAt=_nowDel;
      state.logoPgmId=next.it.id;
    }else{
      state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;
    }
  }else if(wasPlaying){
    logoPlayReconcile();   /* 인덱스만 다시 맞춘다 — curId 의 현재 항목은 그대로 */
  }
  state.logoSelected=items.length?items[Math.min(i,items.length-1)].id:null;
  logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  if(state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir){try{logoOutSync();}catch(e){}}
  toast("로고 항목 삭제: "+(it.name||"로고"));
  return true;
}
function logoDeleteSelected(){return logoDeleteItem(logoSelected());}
/* v1.6.20: 편집 패널 [1920×1080 원본 맞춤] — 선택 로고를 좌상단(0,0) 기준 풀화면으로 맞춘다.
   기존 PNG 임포트 기본 배치는 그대로 두고, 필요할 때 이 버튼 한 번으로만 적용한다. */
function logoFitFullScreen(){
  const it=logoSelected();
  if(!it){toast("먼저 로고 목록에서 맞출 항목을 선택하세요");return false;}
  it.x=0;it.y=0;it.w=1920;it.h=1080;
  if(state.logoTplEditKey){const d=logoEditorItem();if(d&&d!==it){d.x=0;d.y=0;d.w=1920;d.h=1080;}}
  logoItemsSave();state.logoEditDirty=false;   /* logoItemsSave→logoOutInvalidate 가 dirty·pushRev 를 올린다 */
  loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  if(state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir&&!state.logoOut.sending&&!state.logoOut.toggling&&Date.now()>=(+state.logoOut.fadeUntil||0)){try{logoOutPush(0);}catch(e){}}
  toast("⛶ 1920×1080 원본 맞춤 — "+(it.name||"로고")+" (X=0 · Y=0 · 1920×1080)");
  return true;
}
function resetLogoItemPos(it){
  if(!it)return false;
  const p=logoDefaultPos(it.w);it.x=p.x;it.y=p.y;
  logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();
  toast("📍 기본 위치(우상단)로 되돌렸습니다 — "+(it.name||"로고"));
  return true;
}
async function renameLogoItem(it){
  if(!it)return null;
  const v=await appModalPrompt({title:"로고 이름 변경",message:"새 이름을 입력하세요",value:it.name||"",okText:"변경"});
  if(v==null)return null;
  const nm=String(v).trim();if(!nm)return null;
  it.name=nm;logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();
  toast("🏷️ 로고 이름 변경 — "+nm);
  return nm;
}
function currentLogoPresetSnapshot(name){
  const inSection=state.logoPlay&&state.logoPlay.mode==="section"&&Array.isArray(state.logoPlay.sectionIds)&&state.logoPlay.sectionIds.length>0;
  const items=snapshotLogoItems();
  const sectionIds=inSection?state.logoPlay.sectionIds.filter(id=>items.some(it=>it&&it.id===id)):null;
  return {id:"lps"+Date.now().toString(36)+Math.random().toString(36).slice(2,6),name:name,items:items,savedAt:Date.now(),
    mode:(sectionIds&&sectionIds.length)?"section":"all",sectionIds:sectionIds};
}
async function addCurrentLogoSets(){
  if(!(state.logoItems||[]).length){toast("먼저 로고 솔롯을 추가하세요");return null;}
  let nm=await appModalPrompt({title:"새 로고 세트 추가",message:"현재 로고 구성으로 새 세트를 저장합니다 — 세트 이름을 입력하세요",value:"내 로고 세트",okText:"세트 추가"});
  if(nm==null)return null;
  nm=uniqueLogoPresetName(String(nm).trim()||"내 로고 세트");
  state.logoPresets=Array.isArray(state.logoPresets)?state.logoPresets:[];
  const item=currentLogoPresetSnapshot(nm);
  state.logoPresets.push(item);logoPresetsSave();renderLogoPresets();
  toast("＋ 새 로고 세트 추가 — "+nm+" ("+logoPresetModeText(item)+", "+item.items.length+"개)");
  return item;
}
async function renameLogoSavedPreset(t){
  if(!t)return null;
  const v=await appModalPrompt({title:"로고 세트 이름 변경",message:"새 세트 이름을 입력하세요",value:t.name||"",okText:"변경"});
  if(v==null)return null;
  let nm=String(v).trim();if(!nm)return null;
  if((state.logoPresets||[]).some(x=>x&&x!==t&&x.name===nm))nm=uniqueLogoPresetName(nm);
  t.name=nm;logoPresetsSave();renderLogoPresets();
  toast("🏷️ 로고 세트 이름 변경 — "+nm);
  return nm;
}
async function overwriteLogoPreset(t){
  if(!t)return false;
  const ok=await appModalConfirm({title:"로고 세트 덮어쓰기",message:"세트 '"+(t.name||"")+"'을(를) 현재 로고 목록 구성으로 덮어쓸까요?",okText:"덮어쓰기",danger:true});
  if(!ok)return false;
  const snap=currentLogoPresetSnapshot(t.name);
  t.items=snap.items;t.savedAt=snap.savedAt;t.mode=snap.mode;t.sectionIds=snap.sectionIds;
  logoPresetsSave();renderLogoPresets();
  toast("💾 세트 덮어쓰기 — "+t.name+" ("+logoPresetModeText(t)+", "+t.items.length+"개)");
  return true;
}
async function deleteLogoSavedPreset(t){
  if(!t)return false;
  const ok=await appModalConfirm({title:"로고 세트 삭제",message:"로고 세트 '"+(t.name||"")+"'을(를) 삭제할까요?",okText:"삭제",danger:true});
  if(!ok)return false;
  if(state.logoEditingPresetId&&state.logoEditingPresetId===t.id)state.logoEditingPresetId=null;
  state.logoPresets=(state.logoPresets||[]).filter(x=>x&&x!==t);logoPresetsSave();renderLogoPresets();
  toast("로고 세트 삭제: "+(t.name||""));
  return true;
}
function logoDurationQuickText(sec){return sec===0?"계속(0초)":sec+"초";}
function setLogoDurationQuick(sec,durOpts){
  durOpts=durOpts||{};
  const d=Math.max(0,Math.min(600,Math.round(+sec||0)));
  const useEditor=!durOpts.item;
  const target=durOpts.item||logoEditorItem();
  if(!target)return false;
  target.duration=d;
  const tplMode=useEditor&&loggerTplEditingSafe();
  if(!tplMode){
    logoItemsSave();logoOutInvalidate();
    renderLogoList();logoRedrawAll();updateOverlayDataStatusUI();
    if(useEditor)loadLogoEditor();
  }
  const el=$("lgDuration");if(el&&useEditor)el.value=d;
  syncLogoDurationChips();
  if(!durOpts.quiet)toast("⏱ 표시 시간 — "+(target.name||"로고")+" · "+(d>0?d+"초":"계속(0초)"));
  return d;
}
function loggerTplEditingSafe(){try{return !!logoEditorLoadingTpl();}catch(e){return false;}}
function syncLogoDurationChips(){
  const chips=$("lgDurationChips");if(!chips)return;
  let d=null;
  try{const it=logoEditorItem();if(it)d=Math.max(0,+it.duration||0);}catch(e){}
  chips.querySelectorAll(".lg-dur-chip").forEach(b=>b.classList.toggle("on",d!=null&&+b.dataset.dur===d));
}
/* ---------- 공용 우클릭 컨텍스트 메뉴 (화면 밖 클램핑 · 바깥 클릭/Esc 닫기) ---------- */
let logoCtxCloser=null;
function closeLogoContextMenu(){
  const m=$("logoCtxMenu");if(m){m.hidden=true;m.innerHTML="";}
  if(logoCtxCloser){
    try{document.removeEventListener("pointerdown",logoCtxCloser,true);document.removeEventListener("keydown",logoCtxCloser,true);document.removeEventListener("mousedown",logoCtxCloser,true);window.removeEventListener("blur",logoCtxCloser);}catch(e){}
    logoCtxCloser=null;
  }
}
function showLogoContextMenu(items,x,y){
  const m=$("logoCtxMenu");if(!m)return null;
  closeLogoContextMenu();
  m.innerHTML="";
  for(const it of (items||[])){
    if(!it)continue;
    if(it.sep){const s=document.createElement("div");s.className="ctx-sep";m.appendChild(s);continue;}
    if(it.chips){
      const row=document.createElement("div");row.className="ctx-chips-row";
      const lb=document.createElement("span");lb.className="ctx-chips-label";lb.textContent=it.chips.label||"";row.appendChild(lb);
      for(const op of (it.chips.options||[])){
        const b=document.createElement("button");b.type="button";b.className="ctx-chip"+(it.chips.current===op.value?" on":"");
        b.textContent=op.label;b.dataset.dur=String(op.value);
        b.addEventListener("click",async e=>{e.preventDefault();e.stopPropagation();closeLogoContextMenu();try{await it.chips.run(op.value);}catch(err){console.error(err);}});
        row.appendChild(b);
      }
      m.appendChild(row);continue;
    }
    const b=document.createElement("button");b.type="button";b.className="ctx-item"+(it.danger?" danger":"")+(it.disabled?" dis":"");
    b.textContent=it.label;b.dataset.act=it.act||"";b.disabled=!!it.disabled;
    b.addEventListener("click",async e=>{e.preventDefault();e.stopPropagation();closeLogoContextMenu();try{await it.run();}catch(err){console.error(err);}});
    m.appendChild(b);
  }
  m.hidden=false;m.style.visibility="hidden";m.style.left="0px";m.style.top="0px";
  const r=m.getBoundingClientRect();
  const vw=window.innerWidth||1920, vh=window.innerHeight||1080;
  const nx=Math.max(4,Math.min(Math.max(4,vw-r.width-4),Math.round(+x||0)));
  const ny=Math.max(4,Math.min(Math.max(4,vh-r.height-4),Math.round(+y||0)));
  m.style.left=nx+"px";m.style.top=ny+"px";m.style.visibility="";
  m.dataset.x=String(nx);m.dataset.y=String(ny);
  logoCtxCloser=e=>{
    if(e.type==="keydown"){if(e.key==="Escape"){try{e.preventDefault();e.stopPropagation();}catch(err){}closeLogoContextMenu();}return;}
    const el=$("logoCtxMenu");if(el&&!el.contains(e.target))closeLogoContextMenu();
  };
  setTimeout(()=>{document.addEventListener("pointerdown",logoCtxCloser,true);document.addEventListener("mousedown",logoCtxCloser,true);document.addEventListener("keydown",logoCtxCloser,true);window.addEventListener("blur",logoCtxCloser);},0);
  return m;
}
/* v1.6.17: 파일 선택창으로 로고 파일(PNG·SVG·GIF·영상) 추가 — 목록 버튼·우클릭 메뉴 공용 */
function triggerLogoFilePick(){
  const f=$("logoAddFile");
  if(!f){toast("로고 파일 입력칸을 찾을 수 없습니다");return false;}
  try{f.value="";}catch(e){}
  try{f.click();}catch(err){toast("파일 선택창을 열지 못했습니다: "+(err&&err.message||err));return false;}
  return true;
}
/* v1.6.17: 로고 목록 빈 영역 우클릭 메뉴 — 파일 추가·빈 페이지·기본 로고·기본 세트 채우기 */
function openLogoListContextMenu(x,y){
  return showLogoContextMenu([
    {label:"📁 파일에서 로고 추가...",act:"addfile",run:()=>triggerLogoFilePick()},
    {label:"＋ 빈 페이지 추가",act:"blank",run:()=>addBlankLogoPage()},
    {label:"＋ UBC 기본 로고 추가",act:"addubc",run:()=>addDefaultLogoPreset("ubc")},
    {sep:true},
    {label:"▶ 전체 순환",act:"play",run:()=>logoPlayStart()},
    {label:"■ 플레이리스트 정지",act:"stop",run:()=>logoPlayStop()},
    {sep:true},
    {label:"⭐ 기본 세트 채우기",act:"seed",run:()=>restoreDefaultLogoSets()},
  ],x,y);
}
/* v1.6.17: 로고 세트 영역 빈 곳 우클릭 메뉴 */
function openLogoPresetListContextMenu(x,y){
  return showLogoContextMenu([
    {label:"＋ 현재 구성으로 새 세트 추가",act:"add",run:()=>addCurrentLogoSets()},
    {sep:true},
    {label:"📤 로고 세트 내보내기",act:"export",run:()=>exportLogoSets()},
    {label:"📥 로고 세트 불러오기...",act:"import",run:()=>{const f=$("logoPresetFile");if(f){f.value="";f.click();}}},
    {sep:true},
    {label:"⭐ 기본 세트 채우기",act:"seed",run:()=>restoreDefaultLogoSets()},
  ],x,y);
}
/* v1.6.17: PGM 캔버스 우클릭 메뉴 — LOGO 송출 ON/OFF · 화면 비우기 · 편집모드 전환 */
function openLogoPgmContextMenu(x,y){
  const edit=!!state.logoEditMode;
  const on=!!state.logoOut.onAir;
  const list=[
    {label:on?"● LOGO 송출 OFF (페이드 아웃)":"● LOGO 송출 ON (페이드 인)",act:"toggle",run:()=>logoBroadcastToggle()},
    {label:"⬛ 로고 화면 비우기",act:"clear",run:()=>logoClearPgm()},
    {sep:true},
    {label:edit?"📡 송출모드로 전환":"✏ 편집모드 켜기",act:"mode",run:()=>setLogoEditMode(!edit)},
  ];
  if(edit){
    list.push({sep:true},
      {label:"🏷 로고 편집",act:"tgt-logo",run:()=>setLogoEditTarget("logo")},
      {label:"⏱ 시계 편집",act:"tgt-clock",run:()=>setLogoEditTarget("clock")},
      {label:"🌤 날씨 편집",act:"tgt-weather",run:()=>setLogoEditTarget("weather")});
  }
  list.push({sep:true},
    {label:"📁 파일에서 로고 추가...",act:"addfile",run:()=>triggerLogoFilePick()},
    {sep:true},
    {label:"🔌 덱링크 장치 끄기",act:"deckstop",danger:true,run:()=>logoOutDeckStop()});
  return showLogoContextMenu(list,x,y);
}
function openLogoItemContextMenu(it,x,y){
  if(!it)return null;
  const items=state.logoItems||[];const idx=items.indexOf(it);
  return showLogoContextMenu([
    {label:"👁️ PVW 스탠바이",act:"standby",run:()=>{state.logoSelected=it.id;return logoStandbyPvw();}},
    {label:"🔴 PGM TAKE",act:"take",run:()=>{state.logoSelected=it.id;return logoTakeSlot(it.id,false);}},
    {label:"⏱ 표시시간",chips:{label:"⏱ 표시시간",options:[0,3,5,10].map(v=>({label:logoDurationQuickText(v),value:v})),current:Math.max(0,+it.duration||0),run:v=>{state.logoSelected=it.id;return setLogoDurationQuick(v,{item:it});}}},
    {sep:true},
    {label:"✏ 편집모드에서 변경",act:"edit",run:()=>{state.logoSelected=it.id;renderLogoList();loadLogoEditor();return setLogoEditMode(true);}},
    {label:"🏷️ 이름 바꾸기",act:"rename",run:()=>renameLogoItem(it)},
    {label:"📍 기본 위치(우상단)로",act:"resetpos",run:()=>resetLogoItemPos(it)},
    {label:"⬆ 위로 이동",act:"up",disabled:idx<=0,run:()=>{state.logoSelected=it.id;return moveLogoItem(-1);}},
    {label:"⬇ 아래로 이동",act:"down",disabled:idx>=items.length-1,run:()=>{state.logoSelected=it.id;return moveLogoItem(1);}},
    {sep:true},
    {label:"＋ 새 항목 추가 (복제)",act:"dup",run:()=>{state.logoSelected=it.id;loadLogoEditor();return logoDuplicateSlot();}},
    {label:"＋ 빈 페이지 추가",act:"blank",run:()=>addBlankLogoPage()},
    {label:"📁 파일에서 로고 추가...",act:"addfile",run:()=>triggerLogoFilePick()},
    {sep:true},
    {label:"🗑 삭제",act:"del",danger:true,run:()=>logoDeleteItem(it)},
  ],x,y);
}
function openLogoPresetContextMenu(t,x,y){
  if(!t)return null;
  return showLogoContextMenu([
    {label:"✏️ 편집 (편집모드)",act:"edit",run:()=>editLogoPreset(t)},
    {label:"＋ 현재 구성으로 새 세트 추가",act:"add",run:()=>addCurrentLogoSets()},
    {label:"🏷️ 세트 이름 변경",act:"rename",run:()=>renameLogoSavedPreset(t)},
    {label:"💾 현재 목록으로 세트 덮어쓰기",act:"overwrite",run:()=>overwriteLogoPreset(t)},
    {sep:true},
    {label:"🗑 세트 삭제",act:"del",danger:true,run:()=>deleteLogoSavedPreset(t)},
  ],x,y);
}
function resetLogoEditTargetPos(){
  const tgt=state.logoEditTarget||"logo";
  if(tgt==="clock"||tgt==="weather"){
    clearOverlayRect(tgt);saveOverlay();syncLogoOverlayRectInputs();drawLogoStage();
    toast("📍 "+(tgt==="clock"?"시계":"날씨")+" 기본 위치로 되돌렸습니다");
    return true;
  }
  const it=logoSelected();
  if(!it){toast("기본 위치로 되돌릴 로고 솔롯이 없습니다");return false;}
  return resetLogoItemPos(it);
}
function openLogoPvwContextMenu(x,y){
  const edit=!!state.logoEditMode;
  const list=[
    {label:"🔴 PGM TAKE",act:"take",run:()=>logoTakePvw()},
    {label:edit?"📡 송출모드로 전환":"✏ 편집모드 켜기",act:"mode",run:()=>setLogoEditMode(!edit)},
  ];
  if(edit){
    list.push({sep:true},
      {label:"🏷️ 로고 편집",act:"tgt-logo",run:()=>setLogoEditTarget("logo")},
      {label:"⏱ 시계 편집",act:"tgt-clock",run:()=>setLogoEditTarget("clock")},
      {label:"🌤 날씨 편집",act:"tgt-weather",run:()=>setLogoEditTarget("weather")});
  }
  list.push({sep:true},
    {label:"＋ 복제해 새 슬롯 추가",act:"dup",run:()=>logoDuplicateSlot()},
    {label:"📍 선택 대상 기본 위치로",act:"resetpos",run:()=>resetLogoEditTargetPos()},
    {label:"📁 파일에서 로고 추가...",act:"addfile",run:()=>triggerLogoFilePick()},
    {sep:true},
    {label:"🗑 현재 슬롯 삭제",act:"del",danger:true,run:()=>logoDeleteSelected()},
    {label:"⬛ 로고 화면 비우기",act:"clear",run:()=>logoClearPgm()});
  return showLogoContextMenu(list,x,y);
}
function logoPlayStart(){
  state.logoOverlapCleared=false;
  state.logoPlay.mode="all";state.logoPlay.sectionIds=null;logoFadeInvalidate();state.logoPlay.manual=false;
  const seq=logoPlaySeq();
  if(!seq.length){toast("먼저 표시할 로고를 추가하고 체크하세요");return;}
  const _nowPlay=Date.now();
  state.logoPlay.playing=true;state.logoPlay.idx=seq[0].i;state.logoPlay.curId=seq[0].it.id;state.logoPlay.startedAt=_nowPlay;state.logoPlay.lastTickAt=_nowPlay;
  logoPlayCmdBump();
  ensureLogoMasterOn();
  logoRedrawAll();renderLogoList();toast("▶ 로고 플레이리스트 시작 — "+seq.length+"개 항목 자동 순환");
}
function logoPlayStop(quiet){
  const now=Date.now();let lastId=null;
  if(state.logoPlay.playing){const st=logoPlaylistState(now);if(st){const it=(state.logoItems||[])[st.idx];if(it)lastId=it.id;}}
  state.logoPlay.playing=false;state.logoPlay.idx=-1;state.logoPlay.curId=null;state.logoPlay.startedAt=0;state.logoPlay.lastTickAt=0;state.logoPlay.mode="all";state.logoPlay.sectionIds=null;logoFadeInvalidate();
  state.logoPlay.manual=true;logoPlayCmdBump();   /* v1.6.19: 정지 뒤에는 수동 전환 모드로 */
  if(lastId)state.logoPgmId=lastId;
  logoRedrawAll();renderLogoList();if(quiet!==true)toast("■ 로고 플레이리스트 정지");
}
function logoPlayNext(){
  const seq=logoPlaySeq();if(!seq.length)return;
  const curId=state.logoPlay.curId||(((state.logoItems||[])[state.logoPlay.idx])||{}).id||null;
  let pos=curId?seq.findIndex(x=>x.it.id===curId):seq.findIndex(x=>x.i===state.logoPlay.idx);
  if(pos<0)pos=-1;
  const inSection=state.logoPlay.mode==="section";
  if(inSection)pos=Math.min(pos+1,seq.length-1);else pos=(pos+1+seq.length)%seq.length;
  const oldIt=curId?logoItemById(curId):null,newIt=seq[pos].it;
  const _nowNext=Date.now();
  state.logoPlay.idx=seq[pos].i;state.logoPlay.curId=newIt.id;state.logoPlay.startedAt=_nowNext;state.logoPlay.lastTickAt=_nowNext;
  logoPlayCmdBump();
  if(oldIt&&newIt&&oldIt.id!==newIt.id){
    const fms=logoFadeMs();
    if(fms>0&&state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir&&!state.logoOut.toggling){
      state.logoOut.fadeUntil=_nowNext+fms;logoOutInvalidate();
      try{logoOutPush(fms);}catch(e){}
    }
    logoFadeBegin(oldIt.id,newIt.id,_nowNext);
  }else logoFadeInvalidate();
  if(!state.logoPlay.playing){state.logoPlay.playing=true;ensureLogoMasterOn();}
  logoOutInvalidate();
  logoRedrawAll();renderLogoList();toast("⏭ 다음: "+(newIt.name||"로고"));
}
/* v1.6.15: 편집 패널 안 [📡 편집 완료 · 송출모드로] — 저장 안 된 변경이 있으면 자동 저장 후 바로 송출모드로
   v1.6.19: 로고 세트 편집 중이었으면 세트에 변경 내용을 마저 반영·저장하고 알린다 */
async function logoFinishEditToBroadcast(){
  let saved=false;
  try{
    if(state.logoEditDirty||state.logoTplEditKey){saved=!!(await logoSaveEdit());}
  }catch(e){}
  const editingSet=logoEditingPreset();
  const setName=editingSet?(editingSet.name||"세트"):"";
  if(editingSet){try{logoSyncEditingPreset();saved=true;}catch(e){}}
  state.logoEditingPresetId=null;
  setLogoEditMode(false);
  try{renderLogoPresets();}catch(e){}
  if(setName)toast("로고 세트 '"+setName+"' 편집 내용을 반영하고 송출모드로 전환했습니다");
  else toast(saved?"송출모드로 전환했습니다 (편집 내용 반영됨)":"송출모드로 전환했습니다");
  return saved;
}
/* v1.6.14: 📡 송출모드(기본·순수 리모컨) / ✏ 편집모드 + 편집 대상(로고/시계/날씨) */
function setLogoEditMode(on){
  state.logoEditMode=!!on;saveStore("photoshop-logo-edit-mode",state.logoEditMode);
  if(!on){
    state.logoTplEditKey=null;state.logoTplDraft=null;
    if(state.logoEditingPresetId){try{logoSyncEditingPreset();}catch(e){}state.logoEditingPresetId=null;try{renderLogoPresets();}catch(e){}}
  }
  syncLogoModeUI();loadLogoEditor();drawLogoStage();
  toast(state.logoEditMode?"✏ 편집모드 ON — PVW에서 로고·시계·날씨를 직접 끌고 크기를 조절하고, 아래 패널에서 모두 편집합니다":"📡 송출모드 — 리모컨 전용 (실수로 설정이 바뀌지 않습니다)");
  return state.logoEditMode;
}
function setLogoEditTarget(t){
  state.logoEditTarget=(t==="clock"||t==="weather")?t:"logo";saveStore("photoshop-logo-edit-target",state.logoEditTarget);
  syncLogoModeUI();loadLogoEditor();drawLogoStage();
  return state.logoEditTarget;
}
function syncLogoModeUI(){
  const pg=$("page-logo");if(!pg)return;
  const edit=!!state.logoEditMode,tgt=state.logoEditTarget||"logo";
  pg.classList.toggle("mode-edit",edit);pg.classList.toggle("mode-broadcast",!edit);
  pg.classList.toggle("edit-logo",edit&&tgt==="logo");pg.classList.toggle("edit-clock",edit&&tgt==="clock");pg.classList.toggle("edit-weather",edit&&tgt==="weather");
  document.querySelectorAll("#logoEditTargets button").forEach(b=>{b.classList.toggle("on",b.dataset.logoTarget===tgt);});
  if($("logoCenterTip"))$("logoCenterTip").textContent=edit?"편집모드 — PVW에서 끌어 이동 · 모서리로 크기 조절":"PVW 끌어 이동 · 모서리 크기 · TAKE로 PGM 절체 · 우클릭 메뉴";
  syncLogoToolButtons();
}
function syncLogoOverlayRectInputs(){
  const fill=(kind,prefix)=>{const r=getOverlayRect(kind,1920,1080);["X","Y","W","H"].forEach(k=>{const e=$(prefix+k);if(e&&document.activeElement!==e)e.value=Math.round(+r[k.toLowerCase()]||0);});};
  try{fill("clock","ovClock");fill("weather","ovWeather");}catch(e){}
}
function attachLogoCanvas(){
  const cv=$("cvLogoPvw");if(!cv||cv.dataset.lgWired)return;cv.dataset.lgWired="1";
  cv.style.cursor="grab";
  let drag=null;
  const pt=e=>{const r=cv.getBoundingClientRect();return {x:(e.clientX-r.left)*1920/Math.max(1,r.width),y:(e.clientY-r.top)*1080/Math.max(1,r.height)};};
  const rectOf=it=>({x:+it.x||0,y:+it.y||0,w:Math.max(4,+it.w||200),h:Math.max(4,+it.h||100)});
  const inR=(p,r)=>!!r&&p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h;
  const corner=(p,r)=>!!r&&Math.abs(p.x-(r.x+r.w))<52&&Math.abs(p.y-(r.y+r.h))<52;
  const hitSel=(p)=>{const sel=logoSelected();if(!sel||state.logoMaster===false)return null;const r=rectOf(sel);return inR(p,r)?sel:null;};
  const overlayTargets=()=>{
    const out=[];
    const sel=logoSelected();
    if(sel&&state.logoMaster!==false)out.push({kind:"logo",rect:rectOf(sel)});
    if(logoClockLayerOn())out.push({kind:"clock",rect:getOverlayRect("clock",1920,1080)});
    if(logoWeatherLayerOn())out.push({kind:"weather",rect:getOverlayRect("weather",1920,1080)});
    return out;
  };
  cv.addEventListener("pointerdown",e=>{
    if(e.button!==undefined&&e.button!==0)return;
    if(!state.logoEditMode)return;                     /* v1.6.14: 송출모드에서는 PVW 드래그·크기 조절 잠금 */
    const p=pt(e);
    const targets=overlayTargets();
    /* 1) 모서리 핸들 → 크기 조절 (현재 대상 우선) */
    const ordered=targets.slice().sort((a,b)=>(a.kind===state.logoEditTarget?-1:0)-(b.kind===state.logoEditTarget?-1:0));
    for(const t of ordered){
      if(corner(p,t.rect)){
        if(t.kind==="logo"){
          const sel=logoSelected();state.logoEditTarget="logo";syncLogoModeUI();loadLogoEditor();
          drag={mode:"resize",kind:"logo",it:sel,start:p,orig:{w:t.rect.w,h:t.rect.h}};
        }else{
          state.logoEditTarget=t.kind;syncLogoModeUI();loadLogoEditor();
          drag={mode:"resize",kind:t.kind,start:p,orig:Object.assign({},t.rect)};
        }
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        cv.style.cursor="nwse-resize";drawLogoStage();e.preventDefault();return;
      }
    }
    /* 2) 박스 본체 → 대상 선택 + 이동 (시계는 시간/날짜 글자 행 개별 이동 유지) */
    for(const t of targets.slice().reverse()){
      if(!inR(p,t.rect))continue;
      if(t.kind==="clock"){
        state.logoEditTarget="clock";syncLogoModeUI();loadLogoEditor();
        const rr=hitClockRow(t.rect,p,Date.now());
        if(rr){
          const dxId=rr==="time"?"ovClockTimeDx":"ovClockDateDx",dyId=rr==="time"?"ovClockTimeDy":"ovClockDateDy";
          drag={mode:"clock-row",rowRole:rr,kind:"clock",start:p,orig:{dx:+($(dxId)&&$(dxId).value)||0,dy:+($(dyId)&&$(dyId).value)||0}};
          try{cv.setPointerCapture(e.pointerId);}catch(err){}
          cv.style.cursor="move";drawLogoStage();e.preventDefault();return;
        }
        drag={mode:"move",kind:"clock",start:p,orig:Object.assign({},t.rect)};
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        cv.style.cursor="grabbing";drawLogoStage();e.preventDefault();return;
      }
      if(t.kind==="weather"){
        state.logoEditTarget="weather";syncLogoModeUI();loadLogoEditor();
        drag={mode:"move",kind:"weather",start:p,orig:Object.assign({},t.rect)};
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        cv.style.cursor="grabbing";drawLogoStage();e.preventDefault();return;
      }
      if(t.kind==="logo"){
        const sel=logoSelected();state.logoEditTarget="logo";syncLogoModeUI();loadLogoEditor();
        drag={mode:"move",kind:"logo",it:sel,start:p,orig:{x:t.rect.x,y:t.rect.y}};
        try{cv.setPointerCapture(e.pointerId);}catch(err){}
        cv.style.cursor="grabbing";drawLogoStage();e.preventDefault();return;
      }
    }
  });
  function logoMove(e){
    if(!drag)return;const p=pt(e);
    if(drag.kind==="clock"||drag.kind==="weather"){
      if(drag.mode==="clock-row"){
        const cur=getOverlayRect("clock",1920,1080);
        const sx=300/Math.max(1,cur.w),sy=120/Math.max(1,cur.h);
        const ids=drag.rowRole==="time"?["ovClockTimeDx","ovClockTimeDy"]:["ovClockDateDx","ovClockDateDy"];
        const ndx=Math.round(Math.max(-300,Math.min(300,drag.orig.dx+(p.x-drag.start.x)*sx)));
        const ndy=Math.round(Math.max(-300,Math.min(300,drag.orig.dy+(p.y-drag.start.y)*sy)));
        if($(ids[0]))$(ids[0]).value=ndx;if($(ids[1]))$(ids[1]).value=ndy;
      }else if(drag.mode==="move"){
        setOverlayRect(drag.kind,{x:Math.max(-drag.orig.w+80,Math.min(1920-80,drag.orig.x+(p.x-drag.start.x))),
          y:Math.max(0,Math.min(1080-30,drag.orig.y+(p.y-drag.start.y))),w:drag.orig.w,h:drag.orig.h});
      }else if(drag.mode==="resize"){
        const mm=drag.kind==="clock"?{w:140,h:56}:{w:180,h:56};
        setOverlayRect(drag.kind,{x:drag.orig.x,y:drag.orig.y,w:Math.max(mm.w,Math.min(1920-drag.orig.x,p.x-drag.orig.x)),h:Math.max(mm.h,Math.min(1080-drag.orig.y,p.y-drag.orig.y))});
      }
      saveOverlay();syncLogoOverlayRectInputs();drawLogoStage();e.preventDefault();return;
    }
    const it=drag.it;if(!it)return;
    if(drag.mode==="move"){
      it.x=Math.round(Math.max(-2000,Math.min(1920,drag.orig.x+(p.x-drag.start.x))));
      it.y=Math.round(Math.max(-2000,Math.min(1080,drag.orig.y+(p.y-drag.start.y))));
    }else{
      const asp=drag.orig.w>0?drag.orig.h/drag.orig.w:1;
      const nw=Math.max(20,Math.min(1920,p.x-(+it.x||0)));
      it.w=Math.round(nw);it.h=Math.max(10,Math.round(nw*asp));
    }
    logoItemsSave();logoOutInvalidate();state.logoEditDirty=true;loadLogoEditor();drawLogoStage();
    e.preventDefault();
  }
  function logoUp(){
    if(!drag)return;const d=drag;drag=null;cv.style.cursor="grab";
    if(d.kind==="clock"||d.kind==="weather"){
      saveOverlay();toast((d.kind==="clock"?"시계":"날씨")+(d.mode==="resize"?" 크기":" 위치")+"를 저장했습니다 (자동 저장)");
      return;
    }
    if(d.mode==="move")toast("로고 위치를 저장했습니다 ("+(d.it.name||"로고")+")");
    else toast("로고 크기를 저장했습니다 ("+(d.it.name||"로고")+")");
    try{logoOutSync();}catch(e){}
  }
  window.addEventListener("pointermove",logoMove);
  window.addEventListener("pointerup",logoUp);window.addEventListener("pointercancel",logoUp);
  cv.addEventListener("wheel",e=>{
    if(!state.logoEditMode)return;
    const p=pt(e);const dir=e.deltaY<0?1:-1,step=e.shiftKey?5:2;
    if(logoClockLayerOn()&&(state.logoEditTarget==="clock"||inR(p,getOverlayRect("clock",1920,1080)))){
      const ck=getOverlayRect("clock",1920,1080);if(inR(p,ck)){
        const rr=hitClockRow(ck,p,Date.now());if(rr){
          e.preventDefault();
          if(rr==="time"){const el=$("ovClockSize");if(el)el.value=Math.max(14,Math.min(120,Math.round((+el.value||54)+dir*step)));}
          else{const el=$("ovClockDateSize");if(el){let cur=+el.value||0;if(!cur){const pl=clockPlanForDesign(clockDesign(),Date.now()).plan,row=pl.rows.find(r=>r.role==="date");cur=Math.round(row?row.fontSize:26);}el.value=Math.max(8,Math.min(120,cur+dir*step));}}
          state.logoEditTarget="clock";syncLogoModeUI();saveOverlay();syncLogoOverlayRectInputs();drawLogoStage();
          toast((rr==="time"?"시간":"날짜")+" 크기 "+($(rr==="time"?"ovClockSize":"ovClockDateSize").value)+"px — 자동 저장");
          return;
        }
      }
    }
    const sel=logoSelected();if(!sel||state.logoMaster===false)return;
    if(!hitSel(p))return;
    e.preventDefault();
    sel.alpha=Math.max(0,Math.min(1,(sel.alpha==null?1:+sel.alpha)+dir*0.05));
    logoItemsSave();logoOutInvalidate();state.logoEditDirty=true;renderLogoList();loadLogoEditor();drawLogoStage();
    toast("투명도 "+Math.round(sel.alpha*100)+"% — "+(sel.name||"로고"));
  },{passive:false});
}
function wireLogoUI(){
  if(!Array.isArray(state.logoItems))state.logoItems=[];
  if(!Array.isArray(state.logoPresets))state.logoPresets=[];
  state.logoItems.forEach(it=>{if(!it.id)it.id=newLogoId();if(it.alpha==null)it.alpha=1;if(it.duration==null)it.duration=0;});
  /* v1.6.13: 예전 v1.6.11 파란 박스 기본 로고·옛 좌상단 기본 위치를 우상단 투명 기본 로고로 1회 자동 이전 */
  try{logoMigrateLegacyDefaults();}catch(e){}
  /* v1.6.15: 깨끗한 첫 실행 — 기본 로고 6종·기본 세트 3개 1회 자동 시드 */
  try{logoSeedDefaultsOnce();}catch(e){}
  if(!state.logoItems.some(it=>it.id===state.logoSelected))state.logoSelected=state.logoItems.length?state.logoItems[0].id:null;
  if(!$("logoAddFile")||$("logoAddFile").dataset.lgWired)return;
  $("logoAddFile").dataset.lgWired="1";
  if($("logoAddFile"))$("logoAddFile").addEventListener("change",async e=>{const files=[...e.target.files||[]];e.target.value="";if(files.length)await logoUploadFiles(files);});
  if($("btnLogoAddLive"))$("btnLogoAddLive").addEventListener("click",addQuickLiveBadge);
  if($("btnLogoAddNotice"))$("btnLogoAddNotice").addEventListener("click",addQuickNoticeBanner);
  if($("btnLogoAddBlank"))$("btnLogoAddBlank").addEventListener("click",addBlankLogoPage);
  /* v1.6.12: UBC 방송 스타일 기본 로고 6종 (UBC · UBC | SBS · 시계 · LIVE · 2열 날씨 · 화면해설 고지) */
  if($("btnLogoPresetUbc"))$("btnLogoPresetUbc").addEventListener("click",()=>addDefaultLogoPreset("ubc"));
  if($("btnLogoPresetUbcSbs"))$("btnLogoPresetUbcSbs").addEventListener("click",()=>addDefaultLogoPreset("ubcsbs"));
  if($("btnLogoPresetUbcClock"))$("btnLogoPresetUbcClock").addEventListener("click",()=>addDefaultLogoPreset("ubcclock"));
  if($("btnLogoPresetUbcSbsClockLive"))$("btnLogoPresetUbcSbsClockLive").addEventListener("click",()=>addDefaultLogoPreset("ubcsbsclocklive"));
  if($("btnLogoPresetUbcWeather"))$("btnLogoPresetUbcWeather").addEventListener("click",()=>addDefaultLogoPreset("ubcweather"));
  if($("btnLogoPresetHdNotice"))$("btnLogoPresetHdNotice").addEventListener("click",()=>addDefaultLogoPreset("hdnotice"));
  if($("btnLogoPresetAll"))$("btnLogoPresetAll").addEventListener("click",addAllDefaultLogos);
  /* v1.6.11: 로고 전용 DeckLink Fill/Key 별도 송출 제어 */
  if($("btnLogoOutToggle"))$("btnLogoOutToggle").addEventListener("click",()=>logoBroadcastToggle());
  if($("btnLogoOutClear"))$("btnLogoOutClear").addEventListener("click",()=>logoOutClear());
  if($("btnLogoOutDeckStop"))$("btnLogoOutDeckStop").addEventListener("click",()=>logoOutDeckStop());
  if($("btnLogoOutDevices"))$("btnLogoOutDevices").addEventListener("click",logoOutDevices);
  /* v1.6.12: 방송송출식 PVW→PGM 절체 · 시계/LIVE 토글 · 겹침 옵션 */
  if($("btnLogoStandby"))$("btnLogoStandby").addEventListener("click",logoStandbyPvw);
  if($("btnLogoTake"))$("btnLogoTake").addEventListener("click",logoTakePvw);
  if($("btnLogoNextTake"))$("btnLogoNextTake").addEventListener("click",logoNextTake);
  if($("btnLogoClear"))$("btnLogoClear").addEventListener("click",()=>logoClearPgm());
  if($("btnLogoToolClock"))$("btnLogoToolClock").addEventListener("click",toggleLogoClock);
  if($("btnLogoToolLive"))$("btnLogoToolLive").addEventListener("click",toggleLogoLiv);
  if($("logoOverlapOn")){
    $("logoOverlapOn").checked=!!state.logoOverlap;
    $("logoOverlapOn").addEventListener("change",()=>{state.logoOverlap=!!$("logoOverlapOn").checked;state.logoOverlapCleared=false;saveStore("photoshop-logo-overlap",state.logoOverlap);logoRedrawAll();renderLogoList();toast(state.logoOverlap?"겹침 표시 ON — 체크한 로고를 동시에 표시합니다":"겹침 표시 OFF — 선택 슬롯 하나만 PVW→PGM 절체");});
  }
  ["logoOutFill","logoOutKey","logoOutFormat","logoOutShaped","logoOutInvert"].forEach(id=>{const el=$(id);if(el)el.addEventListener("input",()=>{logoOutSaveSettings();updateLogoRemoteUI();});});
  /* 방송송출 탭 로고송출 미니 리모컨 (v1.6.11 — 제어만 여기서, 파이프라인은 별개) */
  if($("btnRemoteLogoOutToggle"))$("btnRemoteLogoOutToggle").addEventListener("click",()=>logoBroadcastToggle());
  if($("btnRemoteOpenLogo"))$("btnRemoteOpenLogo").addEventListener("click",()=>openPage("logo"));
  if($("btnRemoteLogoPrev"))$("btnRemoteLogoPrev").addEventListener("click",()=>logoRemoteStep(-1));
  if($("btnRemoteLogoNext"))$("btnRemoteLogoNext").addEventListener("click",()=>logoRemoteStep(1));
  if($("logoSectionStart"))$("logoSectionStart").addEventListener("change",()=>renderLogoQuickSelects());
  const runSection=()=>logoSectionStart(($("logoSectionStart")||{}).value);
  if($("btnLogoSectionRun"))$("btnLogoSectionRun").addEventListener("click",runSection);
  if($("btnLogoSectionRun2"))$("btnLogoSectionRun2").addEventListener("click",()=>logoSectionStart(($("logoSectionStart")||{}).value||($("ovLogoQuickSlot")||{}).value));
  if($("btnOvLogoQuickShow"))$("btnOvLogoQuickShow").addEventListener("click",()=>logoShowSlot(($("ovLogoQuickSlot")||{}).value));
  if($("btnOvLogoQuickSection"))$("btnOvLogoQuickSection").addEventListener("click",()=>logoSectionStart(($("ovLogoQuickSlot")||{}).value));
  if($("btnOvLogoQuickPlaylist"))$("btnOvLogoQuickPlaylist").addEventListener("click",()=>logoPlayStart());
  if($("ovLogoQuickSlot"))$("ovLogoQuickSlot").addEventListener("change",()=>{});
  /* v1.6.16: 로고 표시 ON/OFF 도 뚝 끊지 않고 PGM 미리보기·LOGO_OUT 모두 0.45초 페이드로 전환 */
  if($("logoMasterOn"))$("logoMasterOn").addEventListener("change",()=>{
    const next=!!$("logoMasterOn").checked;
    const from=logoCaptureOutputCanvas();
    const masterToken=logoOutMarkToggling();
    try{
      state.logoMaster=next;saveStore("photoshop-logo-master",state.logoMaster);
      const to=logoCaptureOutputCanvas();
      const _fms=logoFadeMs();
      if(from&&to&&_fms>0)logoPgmFadeStart({kind:"cross",from,to,dur:_fms});else state.logoPgmFade=null;
      state.logoOut.fadeUntil=Date.now()+_fms;
      logoRedrawAll();renderLogoList();
      if(state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.forceAir&&!state.logoOut.sending){try{logoOutPush(_fms);}catch(e){}}
    }finally{logoOutReleaseToggling(masterToken);}
    updateLogoRemoteUI();
    toast(next?"로고 표시 ON — 로고송출 출력에 포함됩니다":"로고 표시 OFF — 로고송출 출력에서 페이드 아웃됩니다");
  });
  /* v1.6.14: ✏ 편집모드 토글 · 편집 대상(로고/시계/날씨) · 이관된 시계·날씨 레이어 토글 */
  if($("btnLogoEditMode"))$("btnLogoEditMode").addEventListener("click",()=>setLogoEditMode(!state.logoEditMode));
  document.querySelectorAll("#logoEditTargets button").forEach(b=>b.addEventListener("click",()=>setLogoEditTarget(b.dataset.logoTarget)));
  if($("btnLogoTplLoad"))$("btnLogoTplLoad").addEventListener("click",()=>{if(state.logoTplEditKey)logoTplEndEdit();else logoTplLoadSelected();});
  if($("btnLogoTplOverwrite"))$("btnLogoTplOverwrite").addEventListener("click",()=>{if(!state.logoTplDraft){const s=$("logoDefaultEditSel");if(s)state.logoTplEditKey=s.value;state.logoTplDraft=Object.assign({},logoDefaultTemplate(state.logoTplEditKey||"ubc"));}logoDefaultTemplateSave();});
  if($("btnLogoTplReset"))$("btnLogoTplReset").addEventListener("click",logoDefaultTemplateReset);
  const upd=(save)=>{const it=logoEditorItem();if(!it)return;
    if(logoEditorLoadingTpl()){loadLogoEditor();return;}
    state.logoEditDirty=true;logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();updateOverlayDataStatusUI();};
  const bind=(id,fn,evt)=>{const el=$(id);if(!el)return;el.addEventListener(evt||"input",()=>{const it=logoEditorItem();if(!it)return;fn(it,el);upd();});};
  bind("lgUbcTop",(it,el)=>{it.topMode=el.value==="ubcsbs"?"ubcsbs":(el.value==="custom"?"custom":"ubc");if(it.topMode==="custom"&&!it.topText)it.topText=(it.name||"UBC");if($("lgUbcTopText"))$("lgUbcTopText").disabled=it.topMode!=="custom";},"change");
  bind("lgUbcTopText",(it,el)=>{it.topText=el.value;},'input');
  bind("lgUbcClock",(it,el)=>{it.clock=!!el.checked;if(!it.clock)it.live=false;},"change");
  bind("lgUbcLive",(it,el)=>{it.live=!!el.checked;if(it.live)it.clock=true;},"change");
  bind("lgUbcLiveText",(it,el)=>{it.liveText=el.value||"LIVE";});
  bind("lgUbcClockScale",(it,el)=>{it.clockScale=Math.max(50,Math.min(200,Math.round(+el.value||100)));});
  bind("lgUbcClockColor",(it,el)=>{it.clockColor=el.value||"";});
  bind("lgUbcColor",(it,el)=>{it.color=el.value||"#f3f4f6";},"input");
  bind("lgName",(it,el)=>{it.name=el.value;});
  bind("lgDuration",(it,el)=>{it.duration=Math.max(0,Math.min(600,Math.round(+el.value||0)));});
  bind("lgAlpha",(it,el)=>{it.alpha=Math.max(0,Math.min(1,(+el.value||0)/100));if($("lgAlphaVal"))$("lgAlphaVal").textContent=Math.round(it.alpha*100)+"%";});
  bind("lgX",(it,el)=>{it.x=Math.round(+el.value||0);});
  bind("lgY",(it,el)=>{it.y=Math.round(+el.value||0);});
  bind("lgW",(it,el)=>{const w=Math.max(20,Math.min(1920,+el.value||220)),asp=(+it.w>0&&+it.h>0)?(+it.h/+it.w):0;it.w=w;if(asp>0)it.h=Math.max(10,Math.round(w*asp));});
  bind("lgH",(it,el)=>{it.h=Math.max(10,Math.min(1080,+el.value||100));});
  /* v1.6.14: 고지·공지 배너 — 문구·폰트·크기·줄간격·색·배경·둥글기·테두리 */
  bind("lgNoticeTitle",(it,el)=>{it.noticeTitle=el.value;});
  bind("lgNoticeSub",(it,el)=>{it.noticeSub=el.value;});
  bind("lgNoticeFont",(it,el)=>{it.font=el.value||"Pretendard";},"change");
  bind("lgNoticeTitleSize",(it,el)=>{it.titleSize=Math.max(0,+el.value||0);});
  bind("lgNoticeSubSize",(it,el)=>{it.subSize=Math.max(0,+el.value||0);});
  bind("lgNoticeGap",(it,el)=>{it.lineGap=Math.max(0,+el.value||0);});
  bind("lgNoticeColor",(it,el)=>{it.color=el.value||"#f3f4f6";});
  bind("lgNoticeBg",(it,el)=>{it.bg=el.value||"#000000";});
  bind("lgNoticeBgAlpha",(it,el)=>{it.bgAlpha=Math.max(0,Math.min(1,(+el.value||0)/100));if($("lgNoticeBgAlphaVal"))$("lgNoticeBgAlphaVal").textContent=Math.round(it.bgAlpha*100)+"%";});
  bind("lgNoticeRadius",(it,el)=>{it.radius=Math.max(0,+el.value||0);});
  bind("lgNoticeBorder",(it,el)=>{it.border=!!el.checked;},"change");
  bind("lgNoticeBorderColor",(it,el)=>{it.borderColor=el.value||it.color||"#f3f4f6";});
  bind("lgNoticeBorderW",(it,el)=>{it.borderW=Math.max(0,+el.value||0);});
  /* 날씨 슬롯 옵션 */
  bind("lgWxLayout",(it,el)=>{it.wxLayout=el.value||"ubc2col";},"change");
  bind("lgWxBorder",(it,el)=>{it.wxBorder=!!el.checked;},"change");
  if($("btnLogoSaveEdit"))$("btnLogoSaveEdit").addEventListener("click",()=>logoSaveEdit());
  if($("btnLogoEditDone"))$("btnLogoEditDone").addEventListener("click",()=>logoFinishEditToBroadcast());
  if($("btnLogoDuplicate"))$("btnLogoDuplicate").addEventListener("click",logoDuplicateSlot);
  if($("lgOn"))$("lgOn").addEventListener("change",()=>{const it=logoSelected();if(!it)return;it.on=$("lgOn").checked;if(state.logoPlay.playing&&!it.on)state.logoPlay.playing=false;upd();});
  if($("btnLogoUp"))$("btnLogoUp").addEventListener("click",()=>moveLogoItem(-1));
  if($("btnLogoDown"))$("btnLogoDown").addEventListener("click",()=>moveLogoItem(1));
  if($("btnLogoResetPos"))$("btnLogoResetPos").addEventListener("click",()=>{const it=logoSelected();if(!it)return;const p=logoDefaultPos(it.w);it.x=p.x;it.y=p.y;logoItemsSave();renderLogoList();loadLogoEditor();logoRedrawAll();toast("기본 위치(우상단)로 되돌렸습니다");});
  if($("btnLogoDelete"))$("btnLogoDelete").addEventListener("click",()=>logoDeleteSelected());
  if($("btnLogoPlay"))$("btnLogoPlay").addEventListener("click",logoPlayStart);
  if($("btnLogoStop"))$("btnLogoStop").addEventListener("click",()=>logoPlayStop());
  if($("btnLogoNext"))$("btnLogoNext").addEventListener("click",logoPlayNext);
  if($("lgLoop")){$("lgLoop").checked=state.logoPlay.loop===true;$("lgLoop").addEventListener("change",()=>{state.logoPlay.loop=!!$("lgLoop").checked;saveStore(LOGO_LOOP_KEY,state.logoPlay.loop);toast(state.logoPlay.loop?"🔁 반복 순환 ON — 마지막 항목 다음에 처음으로 돌아갑니다":"⏹ 반복 OFF — 마지막 항목에서 유지합니다");});}
  /* v1.6.20: 크로스페이드(전환) 시간 입력 — localStorage 저장·복원, 자동 세트·수동 TAKE·세트 전환에 적용 */
  if($("logoCrossfadeSec")){
    const xf=$("logoCrossfadeSec");xf.value=String(+state.logoCrossfadeSec||0);
    const applyXf=()=>{const n=setLogoCrossfadeSec(xf.value);toast("전환(크로스페이드) "+n+"초"+(n<=0?" — 0초 하드컷":""));};
    xf.addEventListener("change",applyXf);
  }
  if($("btnLogoFitFull"))$("btnLogoFitFull").addEventListener("click",()=>logoFitFullScreen());
  if($("btnLogoSavePreset"))$("btnLogoSavePreset").addEventListener("click",saveLogoPreset);
  /* v1.6.15: 표시 시간 빠른 버튼 (계속/3초/5초/10초) */
  document.querySelectorAll("#lgDurationChips .lg-dur-chip").forEach(b=>b.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();setLogoDurationQuick(+b.dataset.dur);}));
  /* v1.6.15: 우클릭 컨텍스트 메뉴 — 로고 목록 행·빈 영역 · 로고 세트 행·빈 영역 · PVW·PGM 캔버스
     v1.6.17: 모든 영역에서 preventDefault + stopPropagation 으로 브라우저 기본 메뉴를 막고 #logoCtxMenu 를 띄운다 */
  if($("logoItemList"))$("logoItemList").addEventListener("contextmenu",e=>{
    e.preventDefault();e.stopPropagation();
    const row=e.target&&e.target.closest?e.target.closest(".logo-item"):null;
    if(row){const it=logoItemById(row.dataset.id);if(!it)return;state.logoSelected=it.id;renderLogoList();loadLogoEditor();drawLogoStage();openLogoItemContextMenu(it,e.clientX,e.clientY);return;}
    openLogoListContextMenu(e.clientX,e.clientY);
  });
  if($("logoPresetList"))$("logoPresetList").addEventListener("contextmenu",e=>{
    e.preventDefault();e.stopPropagation();
    const row=e.target&&e.target.closest?e.target.closest(".logo-preset-row"):null;
    if(row){const rows=[...$("logoPresetList").querySelectorAll(".logo-preset-row")];const idx=rows.indexOf(row);const t=(state.logoPresets||[])[idx];if(!t)return;openLogoPresetContextMenu(t,e.clientX,e.clientY);return;}
    openLogoPresetListContextMenu(e.clientX,e.clientY);
  });
  if($("logoPlaySection"))$("logoPlaySection").addEventListener("contextmenu",e=>{
    if(e.target&&e.target.closest&&e.target.closest(".logo-preset-row"))return;
    e.preventDefault();e.stopPropagation();
    openLogoPresetListContextMenu(e.clientX,e.clientY);
  });
  if($("cvLogoPvw"))$("cvLogoPvw").addEventListener("contextmenu",e=>{
    e.preventDefault();e.stopPropagation();
    openLogoPvwContextMenu(e.clientX,e.clientY);
  });
  if($("cvLogoPgm"))$("cvLogoPgm").addEventListener("contextmenu",e=>{
    e.preventDefault();e.stopPropagation();
    openLogoPgmContextMenu(e.clientX,e.clientY);
  });
  /* v1.6.17: 목록 화면 상시 [＋ 파일 추가] 버튼 — 송출모드에서도 다른 로고를 list 에 바로 넣는다 */
  if($("btnLogoListAddFile"))$("btnLogoListAddFile").addEventListener("click",e=>{e.preventDefault();triggerLogoFilePick();});
  if($("btnLogoListAddBlank"))$("btnLogoListAddBlank").addEventListener("click",e=>{e.preventDefault();addBlankLogoPage();});
  if($("btnLogoSeedDefaults"))$("btnLogoSeedDefaults").addEventListener("click",restoreDefaultLogoSets);
  /* v1.6.15: 로고 세트 내보내기/불러오기 (.json) */
  if($("btnLogoPresetExport"))$("btnLogoPresetExport").addEventListener("click",exportLogoSets);
  if($("btnLogoPresetImport"))$("btnLogoPresetImport").addEventListener("click",()=>{const f=$("logoPresetFile");if(f){f.value="";f.click();}});
  if($("logoPresetFile"))$("logoPresetFile").addEventListener("change",async e=>{const f=(e.target.files||[])[0];e.target.value="";if(f)await importLogoPresetFile(f);});
  attachLogoCanvas();
  syncLogoMasterUI();renderLogoDefaultButtons();syncLogoModeUI();renderLogoList();loadLogoEditor();renderLogoPresets();syncLogoToolButtons();syncLogoOverlayRectInputs();drawLogoStage();
  updateLogoRemoteUI();
  try{refreshLogoOutStatus();}catch(e){}
  state.logoItems.forEach(it=>{if(it&&it.src)logoAspectFromSrc(it.src,()=>{if($("page-logo")&&$("page-logo").classList.contains("on"))drawLogoStage();try{drawCgPvw(true);}catch(e){}});});
}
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

/* =====================================================================
   9) 커스텀 모양 프리셋 직접 제작·편집·등록·삭제
   ===================================================================== */
/* v1.6.6: WebView2 에서 prompt()/confirm() 이 막혀도 동작하는 인앱 확인·입력 모달 */
let appModalResolve=null;
function appModalOpen(opts){
  opts=opts||{};
  const mask=$("appModal");
  if(!mask){
    // HTML 모달이 없는 환경(구버전 단위 테스트)용 안전 폴백
    try{
      if(opts.input){const v=window.prompt(opts.title||opts.message||"",opts.value||"");return Promise.resolve(v==null?null:v);}
      return Promise.resolve(window.confirm(opts.message||opts.title||""));
    }catch(e){return Promise.resolve(opts.input?null:false);}
  }
  if(appModalResolve){try{appModalResolve(opts.input?null:false);}catch(e){}appModalResolve=null;}
  const title=$("appModalTitle"),msg=$("appModalMsg"),inp=$("appModalInput"),ok=$("appModalOk"),cancel=$("appModalCancel");
  if(title)title.textContent=opts.title||"확인";
  if(msg)msg.textContent=opts.message||"";
  if(inp){inp.hidden=!opts.input;if(opts.input){inp.value=opts.value==null?"":String(opts.value);inp.placeholder=opts.placeholder||"";}else inp.value="";}
  if(ok){ok.textContent=opts.okText||"확인";ok.classList.toggle("danger",!!opts.danger);}
  if(cancel)cancel.textContent=opts.cancelText||"취소";
  mask.hidden=false;
  return new Promise(resolve=>{
    let done=false;
    const close=val=>{
      if(done)return;done=true;
      mask.hidden=true;appModalResolve=null;
      if(ok)ok.onclick=null;if(cancel)cancel.onclick=null;mask.onclick=null;
      document.removeEventListener("keydown",modalKey,true);
      if(inp)inp.onkeydown=null;
      resolve(val);
    };
    appModalResolve=close;
    const submit=()=>{
      if(opts.input){
        const v=String(inp.value==null?"":inp.value).trim();
        if(!v){try{inp.focus();}catch(e){}return;}
        close(v);
      }else close(true);
    };
    const cancelFn=()=>close(opts.input?null:false);
    if(ok)ok.onclick=submit;
    if(cancel)cancel.onclick=cancelFn;
    mask.onclick=e=>{if(e.target===mask)cancelFn();};
    if(opts.input&&inp)inp.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();e.stopPropagation();submit();}};
    function modalKey(e){
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();cancelFn();}
    }
    document.addEventListener("keydown",modalKey,true);
    setTimeout(()=>{try{if(opts.input){inp.focus();inp.select();}else if(ok)ok.focus();}catch(e){}},20);
  });
}
function appModalConfirm(opts){return appModalOpen(Object.assign({input:false},opts||{})).then(v=>v===true);}
function appModalPrompt(opts){return appModalOpen(Object.assign({input:true},opts||{})).then(v=>typeof v==="string"?v:null);}

const CUSTOM_SHAPES_KEY="photoshop-custom-shapes";
const BUILTIN_SHAPES_KEY="photoshop-builtin-shapes-overrides";
const CUSTOM_SHAPES_BACKUP_VERSION=1;
function _fcpEl(kind,o){
  return Object.assign({id:"",kind,x:0,y:0,w:100,h:100,text:"",font:"Pretendard",size:64,bold:false,italic:false,
    color:"#ffffff",bg:"#000000",bgAlpha:0,radius:0,borderColor:"#ffffff",borderW:0,shadow:false,align:"left",
    opacity:1,spacing:0,rotate:0,outlineColor:"#ffffff",outlineW:0,doubleShadow:false,highlight:"",sticker:"",spans:[],imgSrc:""},o||{});
}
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
function builtinShapeOverrides(){const o=loadStore(BUILTIN_SHAPES_KEY,{});return (o&&typeof o==="object"&&!Array.isArray(o))?o:{};}
function saveBuiltinShapeOverrides(o){saveStore(BUILTIN_SHAPES_KEY,o||{});}
function builtinShapesList(kind){
  const ov=builtinShapeOverrides(),out=[];
  for(const def of DEFAULT_BUILTIN_SHAPES){
    if(kind&&def.kind!==kind)continue;
    const o=ov[def.id];
    if(o&&o.deleted)continue;
    const shape=o?Object.assign({},def,o,{id:def.id,kind:def.kind,builtin:true}):Object.assign({},def,{builtin:true});
    out.push(shape);
  }
  return out;
}
function setBuiltinShapeOverride(id,patch){const ov=builtinShapeOverrides();ov[id]=patch;saveBuiltinShapeOverrides(ov);}
function allCustomShapesForKind(kind){
  return customShapesList().filter(t=>t&&t.kind===kind).concat(builtinShapesList(kind));
}
state.customShapeSel={news:null,fun:null};
function customShapesList(){const l=loadStore(CUSTOM_SHAPES_KEY,[]);return Array.isArray(l)?l:[];}
function saveCustomShapes(list){saveStore(CUSTOM_SHAPES_KEY,list);}
function newCustomShapeId(){return "cs"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function snapshotCurrentShape(kind){
  const fields=collectFields(kind==="news"?NEWS_FIELDS:FUN_FIELDS);
  const elements=JSON.parse(JSON.stringify(currentElements(kind)||[]));
  return {fields,elements,baseTpl:kind==="news"?(state.newsTpl||"lower"):(state.funTpl||"runningman")};
}
function applyCustomShapeToEditor(kind,sh){
  if(!sh)return;
  state.editingScene=-1;state.quickLoaded=-1;
  if(kind==="news"){
    const tplOk=sh.baseTpl&&(NEWS_TEMPLATES.some(t=>t.id===sh.baseTpl)||sh.baseTpl==="blank")?sh.baseTpl:"lower";
    state.newsTpl=tplOk;renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
    if($("nShape")&&[...$("nShape").options].some(o=>o.value===tplOk))$("nShape").value=tplOk;
    applyFields(Object.assign({},NEWS_DEFAULTS,sh.fields||{}));
    if(sh.fields&&sh.fields.nBg)loadBgImage(sh.fields.nBg);
    if(typeof updateNewsLogoPreview==="function")updateNewsLogoPreview();
  }else{
    const tplOk=sh.baseTpl&&FUN_TEMPLATES.some(t=>t.id===sh.baseTpl)?sh.baseTpl:FUN_TEMPLATES[0].id;
    state.funTpl=tplOk;renderTplButtons("funTpl",FUN_TEMPLATES,state.funTpl);
    applyFields(Object.assign({},FUN_DEFAULTS,sh.fields||{}));
  }
  const els=JSON.parse(JSON.stringify(sh.elements||[])).map(e=>{if(typeof newElementId==="function")e.id=newElementId();return e;});
  const sc=designScene(kind);
  if(sc){const arr=sceneEls(sc);arr.length=0;arr.push(...els);persistScenes();}
  else{state.draftEls=state.draftEls||{};state.draftEls[kind]=els;}
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(typeof markShapePreset==="function")markShapePreset();
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  if(kind==="news")drawNews();else drawFun();
  drawCgPvw(true);scheduleThumbRefresh();
  if(typeof syncElementInspector==="function")syncElementInspector(kind);
}
function removeCustomShapeById(kind,id){
  const builtin=DEFAULT_BUILTIN_SHAPES.find(x=>x.id===id&&x.kind===kind);
  if(builtin){
    const ov=builtinShapeOverrides();if(ov[id]&&ov[id].deleted)return null;
    const cur=builtinShapesList(kind).find(x=>x.id===id)||builtin;
    ov[id]={deleted:true};saveBuiltinShapeOverrides(ov);
    if(state.customShapeSel&&state.customShapeSel[kind]===id)state.customShapeSel[kind]=null;
    return cur;
  }
  const all=customShapesList();const i=all.findIndex(x=>x&&x.id===id);if(i<0)return null;
  const removed=all.splice(i,1)[0];saveCustomShapes(all);
  if(state.customShapeSel&&state.customShapeSel[kind]===id)state.customShapeSel[kind]=null;
  return removed;
}
function renderCustomShapes(kind){
  const box=$(kind==="news"?"newsCustomShapes":"funCustomShapes");if(!box)return;
  box.innerHTML="";
  const list=customShapesList().filter(t=>t&&t.kind===kind);
  const builtins=builtinShapesList(kind);
  if(!list.length&&!builtins.length){
    const e=document.createElement("div");e.className="tpl-empty";
    e.textContent="아직 내 모양 프리셋이 없습니다 — 위 이름을 정해 [저장]하거나 [기본 복사]로 만드세요.";
    box.appendChild(e);return;
  }
  const addRow=t=>{
    const row=document.createElement("div");row.className="mytpl-row"+(t.builtin?" builtin":"")+(state.customShapeSel[kind]===t.id?" on":"");
    const use=document.createElement("button");use.type="button";use.className="mytpl-use";
    use.textContent=t.name||(t.builtin?"기본 프리셋":"내 프리셋");
    const tag=document.createElement("span");tag.className="shp-tag";
    const tplTag=t.baseTpl==="blank"?"빈 페이지(디자인 요소)":(SHAPE_PRESETS.find(s=>s[0]===t.baseTpl)||[,t.baseTpl])[1];
    tag.textContent=(t.builtin?" · 기본 내장 · ":(t.baseTpl?"(":""))+(tplTag||"")+(t.builtin?"":(t.baseTpl?")":""));
    use.appendChild(tag);
    use.title=(t.builtin?"기본 내장 프리셋 — 누르면 작업창에 바로 적용·편집할 수 있고, 덮어쓰기·이름 변경·삭제도 됩니다":"누르면 이 모양 프리셋을 바로 적용합니다");
    use.addEventListener("click",()=>{state.customShapeSel[kind]=t.id;applyCustomShapeToEditor(kind,t);renderCustomShapes(kind);
      if($(kind==="news"?"nShapeName":"fShapeName"))$(kind==="news"?"nShapeName":"fShapeName").value=t.name||"";
      toast((t.builtin?"기본 내장 프리셋 '":"내 모양 프리셋 '")+t.name+"' 적용 — 글자와 배치는 작업창에서 바로 고치세요");});
    const del=document.createElement("button");del.type="button";del.className="mytpl-del";del.textContent="×";del.title=t.builtin?"기본 내장 프리셋 삭제":"이 프리셋 삭제";
    del.addEventListener("click",async e=>{
      e.stopPropagation();
      const ok=await appModalConfirm({title:"모양 프리셋 삭제",message:(t.builtin?"기본 내장 프리셋 '":"내 모양 프리셋 '")+t.name+"'을(를) 삭제할까요?\n삭제하면 되돌릴 수 없습니다.",okText:"삭제",danger:true});
      if(!ok){toast("삭제를 취소했습니다");return;}
      const removed=removeCustomShapeById(kind,t.id);if(!removed)return;
      renderCustomShapes(kind);toast("모양 프리셋 삭제: "+t.name);
    });
    row.append(use,del);box.appendChild(row);
  };
  list.forEach(addRow);
  if(builtins.length){
    const sep=document.createElement("div");sep.className="mytpl-sep";sep.textContent="기본 내장 프리셋 (FCP 변환) — 적용·편집·덮어쓰기·삭제 가능";
    box.appendChild(sep);
    builtins.forEach(addRow);
  }
}
function selectedCustomShape(kind){
  const all=allCustomShapesForKind(kind);let t=all.find(x=>x&&x.kind===kind&&x.id===state.customShapeSel[kind]);
  if(!t){const nameEl=$(kind==="news"?"nShapeName":"fShapeName");const nm=nameEl&&nameEl.value.trim();
    if(nm)t=all.find(x=>x&&x.kind===kind&&x.name===nm);}
  return t||null;
}
async function saveCustomShape(kind){
  const nameEl=$(kind==="news"?"nShapeName":"fShapeName");
  const name=(nameEl&&nameEl.value.trim())||"";
  if(!name){toast("프리셋 이름을 입력하세요");return;}
  const all=customShapesList();
  const snap=snapshotCurrentShape(kind);
  const builtin=DEFAULT_BUILTIN_SHAPES.find(x=>x.kind===kind&&x.name===name&&builtinShapesList(kind).some(b=>b.id===x.id));
  if(builtin){
    const ok=await appModalConfirm({title:"같은 이름 덮어쓰기",message:"'"+name+"' 기본 내장 프리셋이 이미 있습니다.\n현재 디자인으로 덮어쓸까요?",okText:"덮어쓰기",danger:true});
    if(!ok){toast("같은 이름 덮어쓰기를 취소했습니다");return;}
    setBuiltinShapeOverride(builtin.id,Object.assign({},builtin,snap,{kind,name}));
    state.customShapeSel[kind]=builtin.id;renderCustomShapes(kind);
    toast("기본 내장 프리셋을 덮어썼습니다: "+name);
    return;
  }
  const i=all.findIndex(x=>x&&x.kind===kind&&x.name===name);
  if(i>=0){
    const ok=await appModalConfirm({title:"같은 이름 덮어쓰기",message:"'"+name+"' 프리셋이 이미 있습니다.\n현재 디자인으로 덮어쓸까요?",okText:"덮어쓰기",danger:true});
    if(!ok){toast("같은 이름 덮어쓰기를 취소했습니다");return;}
    const all2=customShapesList();
    const i2=all2.findIndex(x=>x&&x.kind===kind&&x.name===name);
    if(i2<0)return;
    all2[i2]=Object.assign({},all2[i2],snap,{kind,name});
    state.customShapeSel[kind]=all2[i2].id;
    saveCustomShapes(all2);renderCustomShapes(kind);
    toast("같은 이름의 프리셋을 덮어썼습니다: "+name);
    return;
  }
  const item=Object.assign({id:newCustomShapeId(),kind,name},snap);
  all.push(item);state.customShapeSel[kind]=item.id;
  saveCustomShapes(all);renderCustomShapes(kind);
  toast("현재 디자인을 내 모양 프리셋으로 저장했습니다: "+name);
}
function copyBaseShapeToCustom(kind){
  const baseName=kind==="news"?((SHAPE_PRESETS.find(s=>s[0]===(state.newsTpl||"lower"))||[,state.newsTpl||"lower"])[1])
    :((FUN_TEMPLATES.find(x=>x.id===state.funTpl)||FUN_TEMPLATES[0]).name);
  const all=customShapesList();
  let name=baseName+" 복사본",n=2;
  while(all.some(x=>x&&x.kind===kind&&x.name===name))name=baseName+" 복사본 "+(n++);
  const item=Object.assign({id:newCustomShapeId(),kind,name},snapshotCurrentShape(kind));
  all.push(item);saveCustomShapes(all);state.customShapeSel[kind]=item.id;
  const nameEl=$(kind==="news"?"nShapeName":"fShapeName");if(nameEl)nameEl.value=name;
  renderCustomShapes(kind);
  toast("기본 프리셋 '"+baseName+"'을 복사했습니다 — 이름을 바꾸거나 꾸며 다시 저장하세요");
}
async function overwriteCustomShape(kind){
  const t=selectedCustomShape(kind);
  if(!t){toast("먼저 덮어쓸 내 프리셋을 선택하세요");return;}
  const ok=await appModalConfirm({title:"프리셋 덮어쓰기",message:"선택한 프리셋 '"+t.name+"'을(를) 현재 디자인으로 덮어쓸까요?",okText:"덮어쓰기",danger:true});
  if(!ok){toast("덮어쓰기를 취소했습니다");return;}
  if(t.builtin){
    setBuiltinShapeOverride(t.id,Object.assign({},t,snapshotCurrentShape(kind),{id:t.id,kind,name:t.name}));
    renderCustomShapes(kind);toast("기본 내장 프리셋 덮어쓰기 완료: "+t.name);return;
  }
  const all2=customShapesList();const i=all2.findIndex(x=>x&&x.id===t.id);if(i<0)return;
  all2[i]=Object.assign({},all2[i],snapshotCurrentShape(kind),{id:t.id,kind,name:t.name});
  saveCustomShapes(all2);renderCustomShapes(kind);toast("프리셋 덮어쓰기 완료: "+t.name);
}
async function renameCustomShape(kind){
  const all=allCustomShapesForKind(kind);const t=selectedCustomShape(kind);
  if(!t){toast("먼저 이름을 바꿀 내 프리셋을 선택하세요");return;}
  const nmRaw=await appModalPrompt({title:"프리셋 이름 변경",message:"'"+(t.name||"")+"'의 새 이름을 입력하세요",value:t.name||"",placeholder:"예: 우리 뉴스 하단바",okText:"이름 변경"});
  const nm=String(nmRaw==null?"":nmRaw).trim();
  if(!nm)return;
  if(all.some(x=>x&&x.kind===kind&&x.id!==t.id&&x.name===nm)){toast("같은 이름의 프리셋이 이미 있습니다");return;}
  if(t.builtin){
    setBuiltinShapeOverride(t.id,Object.assign({},t,{name:nm}));
    renderCustomShapes(kind);
    const nameEl=$(kind==="news"?"nShapeName":"fShapeName");if(nameEl)nameEl.value=nm;
    toast("기본 내장 프리셋 이름 변경: "+t.name+" → "+nm);return;
  }
  const all2=customShapesList();const i=all2.findIndex(x=>x&&x.id===t.id);if(i<0)return;
  all2[i].name=nm;saveCustomShapes(all2);renderCustomShapes(kind);
  const nameEl=$(kind==="news"?"nShapeName":"fShapeName");if(nameEl)nameEl.value=nm;
  toast("모양 프리셋 이름 변경: "+t.name+" → "+nm);
}
async function deleteCustomShape(kind){
  const t=selectedCustomShape(kind);
  if(!t){toast("먼저 삭제할 내 프리셋을 선택하세요");return;}
  const ok=await appModalConfirm({title:"모양 프리셋 삭제",message:"선택한 프리셋 '"+t.name+"'을(를) 삭제할까요?\n삭제하면 되돌릴 수 없습니다.",okText:"삭제",danger:true});
  if(!ok){toast("삭제를 취소했습니다");return;}
  const removed=removeCustomShapeById(kind,t.id);if(!removed)return;
  renderCustomShapes(kind);toast("모양 프리셋 삭제: "+t.name);
}
function importCustomShapesDetailed(arr){
  if(!Array.isArray(arr))return {added:0,overwritten:0,skipped:0};
  const all=customShapesList();let added=0,overwritten=0,skipped=0;
  for(const s of arr.slice(0,200)){
    if(!s||typeof s!=="object"||!["news","fun"].includes(s.kind)||!s.name||typeof s.name!=="string"||!s.name.trim()){skipped++;continue;}
    const item={id:(typeof s.id==="string"&&s.id)?s.id:newCustomShapeId(),kind:s.kind,name:String(s.name).trim().slice(0,60),
      baseTpl:typeof s.baseTpl==="string"?s.baseTpl:"",fields:(s.fields&&typeof s.fields==="object"&&!Array.isArray(s.fields))?s.fields:{},
      elements:sanitizeElements(Array.isArray(s.elements)?s.elements:[])};
    let i=all.findIndex(x=>x&&x.id===item.id);
    if(i<0)i=all.findIndex(x=>x&&x.kind===item.kind&&x.name===item.name);
    if(i>=0){all[i]=Object.assign({},all[i],item,{id:all[i].id||item.id});overwritten++;}
    else{all.push(item);added++;}
  }
  if(added||overwritten){saveCustomShapes(all);renderCustomShapes("news");renderCustomShapes("fun");}
  return {added,overwritten,skipped};
}
function importCustomShapes(arr){
  const r=importCustomShapesDetailed(arr);
  return r.added+r.overwritten;
}
/* C4: 프리셋 백업 JSON 버전·검증 */
function validateCustomShapesBackup(data){
  let arr=null,version=0;
  if(Array.isArray(data)){arr=data;version=0;}
  else if(data&&typeof data==="object"){
    const v=+data.backupVersion;
    if(data.backupVersion!=null&&(!isFinite(v)||v<1||v>CUSTOM_SHAPES_BACKUP_VERSION))
      return {ok:false,error:"지원하지 않는 프리셋 백업 버전입니다 (backupVersion="+data.backupVersion+")",version:v,shapes:[],skipped:0};
    version=isFinite(v)?v:0;
    if(Array.isArray(data.customShapes))arr=data.customShapes;
    else if(Array.isArray(data.shapes))arr=data.shapes;
    else return {ok:false,error:"프리셋 백업 파일 형식이 아닙니다 (customShapes 배열이 필요합니다)",version,shapes:[],skipped:0};
  }else return {ok:false,error:"프리셋 백업 파일 형식이 아닙니다",version:0,shapes:[],skipped:0};
  const valid=arr.filter(s=>s&&typeof s==="object"&&!Array.isArray(s)&&["news","fun"].includes(s.kind)&&typeof s.name==="string"&&s.name.trim());
  if(!valid.length)return {ok:false,error:"불러올 수 있는 프리셋이 없습니다",version,shapes:[],skipped:arr.length};
  return {ok:true,version,shapes:valid,skipped:arr.length-valid.length,error:""};
}
function exportCustomShapesBackup(kind){
  const list=customShapesList();
  if(!list.length){toast("저장할 내 모양 프리셋이 없습니다");return;}
  const payload={app:"LiveCG Studio",kind:"custom-shapes",backupVersion:CUSTOM_SHAPES_BACKUP_VERSION,version:"1.6.6",
    savedAt:new Date().toISOString(),customShapes:list};
  const d=new Date(),p=n=>String(n).padStart(2,"0");
  const name="LiveCG_모양프리셋_"+d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+".json";
  download(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),name);
  toast("💾 내 모양 프리셋 "+list.length+"개를 백업 파일로 저장했습니다 (backupVersion "+CUSTOM_SHAPES_BACKUP_VERSION+")");
}
function importCustomShapesBackupData(data){
  const v=validateCustomShapesBackup(data);
  if(!v.ok){toast("프리셋 불러오기 실패: "+v.error);return {ok:false,error:v.error};}
  const r=importCustomShapesDetailed(v.shapes);
  toast("모양 프리셋 불러오기 — "+r.added+"개 추가 / "+r.overwritten+"개 덮어씀"+(r.skipped||v.skipped?" · 잘못된 항목 "+Math.max(r.skipped,v.skipped)+"개 제외":""));
  return Object.assign({ok:true},r);
}
async function importCustomShapesFile(file){
  try{
    const text=await file.text();
    if(!text.trim())throw new Error("빈 파일입니다");
    let data;try{data=JSON.parse(text);}catch(e){throw new Error("JSON을 읽지 못했습니다 — 프리셋 백업 파일이 아닙니다");}
    return importCustomShapesBackupData(data);
  }catch(err){toast("프리셋 불러오기 실패: "+err.message);return {ok:false,error:err.message};}
}
function wireCustomShapes(){
  ["news","fun"].forEach(kind=>{
    const K=kind==="news"?"News":"Fun";
    const b=(id,fn)=>{const el=$(id);if(el)el.addEventListener("click",fn);};
    b("btnSave"+K+"Shape",()=>saveCustomShape(kind));
    b("btnCopy"+K+"Shape",()=>copyBaseShapeToCustom(kind));
    b("btnOverwrite"+K+"Shape",()=>overwriteCustomShape(kind));
    b("btnRename"+K+"Shape",()=>renameCustomShape(kind));
    b("btnDel"+K+"Shape",()=>deleteCustomShape(kind));
    b("btnBackup"+K+"Shape",()=>exportCustomShapesBackup(kind));
    const fi=$("shapeBackupFile"+K);
    b("btnImport"+K+"Shape",()=>{if(fi)fi.click();});
    if(fi)fi.addEventListener("change",async e=>{const f=e.target.files[0];e.target.value="";if(f)await importCustomShapesFile(f);});
    renderCustomShapes(kind);
  });
}

/* ---------- v1.6.6: 📷 스크린샷 → 자막 스타일 자동 복제 ---------- */
function visionDefaultElement(e){
  const base={kind:"text",x:200,y:700,w:800,h:120,text:"",font:"Pretendard",size:64,bold:true,italic:false,
    color:"#ffffff",bg:"#000000",bgAlpha:0,radius:0,borderColor:"#ffffff",borderW:0,shadow:false,align:"left",
    opacity:1,spacing:0,rotate:0,outlineColor:"#ffffff",outlineW:0,doubleShadow:false,highlight:"",sticker:"",spans:[],imgSrc:""};
  const el=Object.assign({},base,e||{});
  el.id=newElementId();
  el.x=Math.max(-200,Math.min(1920,+el.x||0));el.y=Math.max(-200,Math.min(1080,+el.y||0));
  el.w=Math.max(12,Math.min(1920,+el.w||800));el.h=Math.max(10,Math.min(1080,+el.h||120));
  el.size=Math.max(12,Math.min(300,+el.size||64));
  el.font=el.font||(el.kind==="text"?"Pretendard":"Pretendard");
  return el;
}
function applyVisionTemplate(kind,res){
  if(!res||!Array.isArray(res.elements)||!res.elements.length){toast("스크린샷 분석 결과에 사용할 요소가 없습니다");return false;}
  const els=res.elements.map(visionDefaultElement);
  state.editingScene=-1;state.quickLoaded=-1;
  const allFonts=(typeof FONTS!=="undefined"&&Array.isArray(FONTS)?FONTS.map(f=>f&&f.name).filter(Boolean):[]);
  const sugFont=(res.suggestedFont&&allFonts.includes(res.suggestedFont))?res.suggestedFont:"";
  if(kind==="news"){
    state.newsTpl="blank";renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
    if($("nShape")&&[...$("nShape").options].some(o=>o.value==="blank"))$("nShape").value="blank";
    applyFields(Object.assign({},NEWS_DEFAULTS,{nShape:"blank",nLabel:"",nTitle:"",nSub:"",nName:"",nRole:"",nFont:sugFont||"Pretendard"}));
    if(sugFont&&$("nFont")&&[...$("nFont").options].some(o=>o.value===sugFont))$("nFont").value=sugFont;
    if(typeof updateNewsLogoPreview==="function")updateNewsLogoPreview();
  }else{
    applyFields(Object.assign({},FUN_DEFAULTS,{fText:"",fFont:sugFont||"Black Han Sans"}));
    if(sugFont&&$("fFont")&&[...$("fFont").options].some(o=>o.value===sugFont))$("fFont").value=sugFont;
  }
  const sc=designScene(kind);
  if(sc){const arr=sceneEls(sc);arr.length=0;arr.push(...els);sc.elements=arr;persistScenes();}
  else{state.draftEls=state.draftEls||{};state.draftEls[kind]=els;}
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(typeof markShapePreset==="function")markShapePreset();
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  if(kind==="news")drawNews();else drawFun();
  drawCgPvw(true);scheduleThumbRefresh();
  state.selEl=els[els.length-1].id;
  if(typeof syncElementInspector==="function")syncElementInspector(kind);
  if(typeof renderProdLists==="function")renderProdLists();
  toast("📷 스크린샷 스타일을 "+els.length+"개 디자인 요소로 복제했습니다"+(res.source==="ai"?" (AI 비전)":" (이미지 색상 분석)")+" · 글자를 고치고 [저장]으로 프리셋에 남기세요");
  return true;
}
async function visionCloneFromDataUrl(dataUrl,kind,fileName){
  if(!dataUrl)return {ok:false,error:"이미지가 없습니다"};
  if(/^data:image\//.test(dataUrl)&&dataUrl.length>Math.ceil(12*1024*1024*1.4)){toast("스크린샷 이미지는 12MB 이하만 됩니다");return {ok:false,error:"too large"};}
  toast("📷 스크린샷 자막 스타일 분석 중…"+(fileName?" "+fileName:""));
  try{
    const r=await fetch("/api/ai/vision-template",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({image:dataUrl,kind:kind==="fun"?"fun":"news",name:fileName||""})});
    const d=await r.json();
    if(!d.ok)throw new Error(d.message||d.error||"분석하지 못했습니다");
    applyVisionTemplate(kind,d);
    if(d.suggestedFont){const fi=kind==="news"?$("nFont"):$("fFont");if(fi&&[...fi.options].some(o=>o.value===d.suggestedFont)){fi.value=d.suggestedFont;fi.dispatchEvent(new Event("change",{bubbles:true}));}}
    state.lastVisionResult=d;
    return d;
  }catch(err){toast("스크린샷 복제 실패: "+err.message);return {ok:false,error:err.message};}
}
async function visionCloneFromFile(file,kind){
  if(!file)return {ok:false};
  if(!/^image\//.test(file.type||"")){toast("이미지 파일(PNG·JPG)을 넣어 주세요");return {ok:false,error:"not image"};}
  if(file.size>12*1024*1024){toast("스크린샷 이미지는 12MB 이하만 됩니다");return {ok:false,error:"too large"};}
  try{
    const dataUrl=await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(String(fr.result||""));fr.onerror=()=>rej(new Error("이미지를 읽지 못했습니다"));fr.readAsDataURL(file);});
    return await visionCloneFromDataUrl(dataUrl,kind,file.name||"");
  }catch(err){toast("스크린샷 복제 실패: "+err.message);return {ok:false,error:err.message};}
}
function wireVisionUI(){
  [["btnVisionNews","visionFileNews","news"],["btnVisionFun","visionFileFun","fun"]].forEach(([bid,fid,kind])=>{
    const b=$(bid),f=$(fid);
    if(b&&f)b.addEventListener("click",()=>f.click());
    if(f)f.addEventListener("change",async e=>{const file=e.target.files&&e.target.files[0];e.target.value="";if(file)await visionCloneFromFile(file,kind);});
  });
  document.addEventListener("paste",async e=>{
    try{
      let kind="";
      if($("page-news")&&$("page-news").classList.contains("on"))kind="news";
      else if($("page-fun")&&$("page-fun").classList.contains("on"))kind="fun";
      if(!kind)return;
      const cd=e.clipboardData;
      let file=null;
      const items=cd&&cd.items?[...cd.items]:[];
      for(const it of items){
        if(it&&it.kind==="file"&&/^image\//.test(it.type||"")){file=it.getAsFile&&it.getAsFile();if(file)break;}
      }
      if(!file&&cd&&cd.files){for(const f of [...cd.files]){if(f&&/^image\//.test(f.type||"")){file=f;break;}}}
      if(file){
        e.preventDefault();e.stopImmediatePropagation();
        await visionCloneFromFile(file,kind);
      }
    }catch(err){}
  },true);
}

/* =====================================================================
   10) 썸네일 스튜디오 (비율·템플릿·배경효과·누끼 스티커·배지·피드 미리보기·2MB JPG)
   ===================================================================== */
state.thumbDims={w:1280,h:720};
function thumbCurrentDims(){
  const r=thumbRatio(($("tRatio")&&$("tRatio").value)||"16x9_720");
  return {w:r.w,h:r.h,id:r.id};
}
function thumbScaleElements(ow,oh,nw,nh){
  if(!(ow>0&&oh>0)||(ow===nw&&oh===nh))return;
  const sx=nw/ow,sy=nh/oh;
  const els=currentElements("thumb");
  for(const e of els){
    if(!e)continue;
    e.x=Math.round((+e.x||0)*sx);e.y=Math.round((+e.y||0)*sy);
    e.w=Math.max(8,Math.round((+e.w||8)*sx));e.h=Math.max(8,Math.round((+e.h||8)*sy));
    if(e.size)e.size=Math.max(8,Math.round(+e.size*Math.min(sx,sy)));
  }
  state.thumb.x=Math.round((state.thumb.x||0)*sx);state.thumb.y=Math.round((state.thumb.y||0)*sy);
  const sc=designScene("thumb");if(sc)persistScenes();
}
function drawSpeedLines(x,W,H,color,strength){
  const cx=W/2,cy=H/2,maxR=Math.sqrt(W*W+H*H)/2;
  const n=44,alpha=Math.max(0.05,Math.min(0.6,(+strength||55)/100*0.45));
  x.save();x.translate(cx,cy);
  for(let i=0;i<n;i++){
    const a=(i/n)*Math.PI*2+(i%2?0.035:0);
    const w=0.012+(i%3)*0.006;
    x.beginPath();x.moveTo(0,0);
    x.lineTo(Math.cos(a-w)*maxR,Math.sin(a-w)*maxR);
    x.lineTo(Math.cos(a+w)*maxR,Math.sin(a+w)*maxR);
    x.closePath();
    x.fillStyle=hexToRgba(color||"#ffffff",alpha*(i%2?0.55:1));
    x.fill();
  }
  // 가운데 밝은 원
  const g=x.createRadialGradient(0,0,0,0,0,maxR*0.42);
  g.addColorStop(0,hexToRgba(color||"#ffffff",alpha*1.15));g.addColorStop(1,hexToRgba(color||"#ffffff",0));
  x.fillStyle=g;x.beginPath();x.arc(0,0,maxR*0.42,0,Math.PI*2);x.fill();
  x.restore();
}
function drawThumbSelection(x,els,W,H){
  if(!state.selEl||!Array.isArray(els))return;
  const el=els.find(e=>e&&e.id===state.selEl);if(!el)return;
  const rx=+el.x||0,ry=+el.y||0,rw=Math.max(2,+el.w||2),rh=Math.max(2,+el.h||2);
  const k=Math.max(0.8,W/1920);
  x.save();
  x.strokeStyle="rgba(0,0,0,.6)";x.lineWidth=8*k;x.strokeRect(rx,ry,rw,rh);
  x.strokeStyle="#39d5ff";x.lineWidth=4*k;x.setLineDash([14*k,8*k]);x.strokeRect(rx,ry,rw,rh);
  x.setLineDash([]);
  const hs=26*k,hx=rx+rw-hs/2,hy=ry+rh-hs/2;
  x.fillStyle="#39d5ff";x.fillRect(hx,hy,hs,hs);
  x.strokeStyle="#06121f";x.lineWidth=3*k;x.strokeRect(hx,hy,hs,hs);
  x.restore();
}
function drawThumbBody(x,W,H){
  const k=(W>=H?W/1280:W/1080);
  const famName=($("tFont")&&$("tFont").value)||"Pretendard";
  FONT=fontFamily(famName);
  const st=textStyleFromIds("t");
  const single=!MULTIWEIGHT_FONTS.has(famName);
  const fill=($("tFill")&&$("tFill").value)||"#ffffff";
  const accent=($("tAccent")&&$("tAccent").value)||"#f5b301";
  x.clearRect(0,0,W,H);
  // 1) 배경
  const mode=($("tBgMode")&&$("tBgMode").value)||"gradient";
  const bg1=($("tBg1")&&$("tBg1").value)||"#0b4ea2",bg2=($("tBg2")&&$("tBg2").value)||"#14213d";
  const zoom=(+($("tZoom")&&$("tZoom").value)||100)/100;
  const blur=Math.max(0,+($("tBlur")&&$("tBlur").value)||0);
  if(mode==="solid"){x.fillStyle=bg1;x.fillRect(0,0,W,H);}
  else if(mode==="gradient"){
    const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,bg1);g.addColorStop(1,bg2);
    x.fillStyle=g;x.fillRect(0,0,W,H);
  }else{
    if(state.img){
      x.save();
      if(blur>0){try{x.filter=`blur(${blur*k}px)`;}catch(e){}}
      // 확대 시 가장자리까지 채우도록 여분 여백을 더 크게
      const pad=blur>0?blur*k*2:0;
      const scale=Math.max((W+pad*2)/state.img.width,(H+pad*2)/state.img.height)*zoom;
      const dw=state.img.width*scale,dh=state.img.height*scale;
      x.drawImage(state.img,(W-dw)/2+(state.thumb.x||0),(H-dh)/2+(state.thumb.y||0),dw,dh);
      x.restore();
    }else{
      const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,bg1);g.addColorStop(1,bg2);
      x.fillStyle=g;x.fillRect(0,0,W,H);
    }
  }
  // 2) 템플릿 장식
  const tpl=($("tTemplate")&&$("tTemplate").value)||"news";
  if(tpl==="vs"){
    x.save();x.globalAlpha=.45;
    x.fillStyle="#0b3f9e";x.beginPath();x.moveTo(0,0);x.lineTo(W*0.54,0);x.lineTo(W*0.46,H);x.lineTo(0,H);x.closePath();x.fill();
    x.fillStyle="#b01212";x.beginPath();x.moveTo(W,0);x.lineTo(W*0.54,0);x.lineTo(W*0.46,H);x.lineTo(W,H);x.closePath();x.fill();
    x.restore();
    x.save();x.strokeStyle="rgba(255,255,255,.9)";x.lineWidth=8*k;
    x.beginPath();x.moveTo(W*0.54,0);x.lineTo(W*0.46,H);x.stroke();x.restore();
  }
  // 3) 집중선 (방사형 임팩트)
  if($("tSpeedLines")&&$("tSpeedLines").checked)drawSpeedLines(x,W,H,($("tSpeedColor")&&$("tSpeedColor").value)||"#ffffff",($("tSpeedStrength")&&$("tSpeedStrength").value)||55);
  // 4) 어둡게 (딤 / 비네트)
  const dim=Math.max(0,Math.min(100,+($("tDim")&&$("tDim").value)||0))/100;
  if(dim>0){
    x.save();
    x.fillStyle=`rgba(5,10,22,${dim*0.42})`;x.fillRect(0,0,W,H);
    const g=x.createRadialGradient(W/2,H/2,Math.min(W,H)*0.24,W/2,H/2,Math.max(W,H)*0.72);
    g.addColorStop(0,"rgba(5,10,22,0)");g.addColorStop(1,`rgba(5,10,22,${Math.min(1,dim*0.95)})`);
    x.fillStyle=g;x.fillRect(0,0,W,H);
    x.restore();
  }
  // 5) 배지 (tBadge)
  const badge=($("tBadge")&&$("tBadge").value||"").trim();
  if(badge&&tpl!=="blank"){
    const bs=Math.round(40*k);
    x.font=`900 ${bs}px ${FONT}`;
    const bwid=x.measureText(badge).width+Math.round(44*k),bh=Math.round(64*k);
    const bx=Math.round(48*k),by=Math.round(42*k);
    x.fillStyle=accent;rr(x,bx,by,bwid,bh,Math.round(12*k));x.fill();
    x.fillStyle="#14213d";x.textAlign="center";x.textBaseline="middle";x.fillText(badge,bx+bwid/2,by+bh/2+2);
    x.textAlign="left";
  }
  // 6) 큰 제목 (부분 서식 spans)
  const title=($("tTitle")&&$("tTitle").value)||"";
  const lines=splitPlainLinesOff(title);
  const spans=getFieldSpans("thumb","tTitle");
  const sizeBase=Math.max(20,+($("tSize")&&$("tSize").value)||150)*k;
  const pos=state.thumb.pos||"left";
  const margin=Math.round(62*k);
  const maxW=W-margin*2;
  let size=sizeBase;
  x.font=`${st.italic?"italic ":""}${st.bold?900:800} ${size}px ${FONT}`;
  const widest=Math.max(1,...lines.map(l=>x.measureText(l.text).width));
  if(widest>maxW)size=Math.max(16,Math.floor(size*maxW/widest));
  const lh=size*1.14,totalH=lh*Math.max(1,lines.length);
  let align=pos==="center"?"center":pos==="right"?"right":(st.align||"left");
  if(pos==="center"&&st.align==="left")align="center";
  let tx=pos==="center"?W/2:pos==="right"?W-margin:margin;
  let y0;
  if(pos==="bottom")y0=H-Math.round(70*k)-totalH+lh*0.5;
  else if(pos==="center")y0=H/2-totalH/2+lh*0.5;
  else y0=Math.max(margin+Math.round(50*k),H*0.5-totalH/2+lh*0.5);
  if(pos==="left"&&tpl==="news")y0=Math.max(margin+Math.round(90*k),H*0.56-totalH/2+lh*0.5);
  try{x.letterSpacing=Math.max(-4,Math.min(20,st.spacing||0))+"px";}catch(e){}
  const strokeW=st.stroke||Math.max(6,Math.round(size*0.105));
  const st2={bold:st.bold,italic:st.italic,shadow:st.shadow,line:st.line||"#0a101e",stroke:strokeW,spacing:st.spacing,align};
  lines.forEach((ln,i)=>{
    paintRichLine(x,ln.text,ln.offset,tx,y0+i*lh,align,st2,{size,fill,single,family:FONT,doubleShadow:true},spans);
  });
  try{x.letterSpacing="0px";}catch(e){}
  // 7) 디자인 요소·스티커·누끼 스티커
  drawDesignElements(x,currentElements("thumb"));
  x.textAlign="left";x.textBaseline="alphabetic";
}
function drawThumbFeed(){
  const src=$("cvThumb"),feed=$("cvThumbFeed");if(!src||!feed)return;
  const fw=320,fh=Math.max(60,Math.round(320*src.height/Math.max(1,src.width)));
  if(feed.width!==fw)feed.width=fw;if(feed.height!==fh)feed.height=fh;
  const x=feed.getContext("2d");x.clearRect(0,0,fw,fh);x.fillStyle="#000";x.fillRect(0,0,fw,fh);
  try{x.imageSmoothingEnabled=true;x.imageSmoothingQuality="high";}catch(e){}
  x.drawImage(src,0,0,fw,fh);
}
function drawThumb(target){
  const cv=target||$("cvThumb");if(!cv)return;
  let W,H;
  if(target){W=cv.width;H=cv.height;}
  else{
    const d=thumbCurrentDims();
    if(state.thumbDims&&(state.thumbDims.w!==d.w||state.thumbDims.h!==d.h))thumbScaleElements(state.thumbDims.w,state.thumbDims.h,d.w,d.h);
    state.thumbDims={w:d.w,h:d.h};
    W=d.w;H=d.h;
    if(cv.width!==W)cv.width=W;if(cv.height!==H)cv.height=H;
    const lbl=$("thumbStageLabel");if(lbl)lbl.textContent="썸네일 미리보기 · "+W+"×"+H+" ("+(d.id==="9x16"?"쇼츠·릴스 9:16":d.id==="1x1"?"정방형 1:1":"유튜브 16:9")+")";
  }
  const x=cv.getContext("2d");
  drawThumbBody(x,W,H);
  if(!target){
    drawThumbSelection(x,currentElements("thumb"),W,H);
    drawThumbFeed();
    scheduleThumbSizeEstimate();
  }
}
let thumbSizeEstTimer=null;
/* v1.6.6: 예상 크기와 실제 저장이 같은 '깨끗한 캔버스'(선택 상자·피드 제외 + 투명 영역 흰색 평탄화)를 쓰고,
   입력 시 최대 35회 JPEG 인코딩이 몰리지 않도록 디바운스 + 단일 실행(in-flight) 보호 */
const THUMB_EST_DEBOUNCE_MS=420;
let thumbEstBusy=false,thumbEstPending=false;
function scheduleThumbSizeEstimate(){
  clearTimeout(thumbSizeEstTimer);
  thumbSizeEstTimer=setTimeout(()=>{runThumbSizeEstimate();},THUMB_EST_DEBOUNCE_MS);
}
function runThumbSizeEstimate(){
  if(thumbEstBusy){thumbEstPending=true;return;}
  thumbEstBusy=true;
  Promise.resolve().then(()=>updateThumbSizeEstimate()).catch(()=>{}).finally(()=>{
    thumbEstBusy=false;
    if(thumbEstPending){thumbEstPending=false;runThumbSizeEstimate();}
  });
}
function flattenCanvasOnWhite(cv){
  const c=mkCanvas(cv.width,cv.height),x=c.getContext("2d");
  x.fillStyle="#ffffff";x.fillRect(0,0,c.width,c.height);
  x.drawImage(cv,0,0);
  return c;
}
function thumbCleanCanvas(){
  const cv=$("cvThumb");if(!cv)return null;
  const c=mkCanvas(cv.width,cv.height);
  drawThumb(c);                    // 선택 상자·피드 미리보기 없이 깨끗하게
  return flattenCanvasOnWhite(c);  // JPEG 는 알파가 없으므로 투명 영역을 흰색으로 평탄화
}
function canvasJpegBlob(cv,q){return new Promise(res=>cv.toBlob(b=>res(b),"image/jpeg",q));}
async function fitThumbQuality(cv){
  const limit=2*1024*1024;
  let scale=1,cur=cv;
  for(let attempt=0;attempt<5;attempt++){
    let blob=await canvasJpegBlob(cur,0.92);
    if(blob&&blob.size<=limit){
      let lo=0.92,hi=1.0,best=blob,bq=0.92;
      for(let i=0;i<5;i++){const mid=(lo+hi)/2;const b=await canvasJpegBlob(cur,mid);
        if(b&&b.size<=limit){best=b;bq=mid;lo=mid;}else hi=mid;if(hi-lo<0.025)break;}
      return {blob:best,quality:Math.round(bq*100)/100,scale};
    }
    if(blob){
      let lo=0.3,hi=0.92,best=null,bq=0.3;
      for(let i=0;i<7;i++){const mid=(lo+hi)/2;const b=await canvasJpegBlob(cur,mid);
        if(b&&b.size<=limit){best=b;bq=mid;lo=mid;}else hi=mid;if(hi-lo<0.025)break;}
      if(best)return {blob:best,quality:Math.round(bq*100)/100,scale};
    }
    scale*=0.82;
    const c2=mkCanvas(Math.max(64,Math.round(cv.width*scale)),Math.max(64,Math.round(cv.height*scale)));
    c2.getContext("2d").drawImage(cv,0,0,c2.width,c2.height);cur=c2;
  }
  return {blob:await canvasJpegBlob(cur,0.3),quality:0.3,scale};
}
async function updateThumbSizeEstimate(){
  const cv=$("cvThumb"),info=$("thumbSizeInfo");if(!cv||!info)return;
  const clean=thumbCleanCanvas();if(!clean)return;
  const r=await fitThumbQuality(clean);
  if(!r||!r.blob)return;
  const kb=Math.round(r.blob.size/1024);
  state.thumb.est={size:r.blob.size,quality:r.quality,scale:r.scale,source:"clean"};
  state.thumb.estRuns=(state.thumb.estRuns||0)+1;
  info.textContent="예상 JPG 크기: "+kb.toLocaleString()+" KB · 품질 "+Math.round(r.quality*100)+"%"
    +(r.blob.size<=2*1024*1024?" · 유튜브 2MB 이내 ✓":" · 2MB 맞춤 축소 저장");
}
async function saveThumbJpg(){
  const cv=$("cvThumb");if(!cv)return;
  const clean=thumbCleanCanvas();
  if(!clean){toast("JPG를 만들지 못했습니다");return;}
  const r=await fitThumbQuality(clean);
  if(!r||!r.blob){toast("JPG를 만들지 못했습니다");return;}
  const kb=Math.round(r.blob.size/1024);
  await download(r.blob,"썸네일_"+cv.width+"x"+cv.height+".jpg");
  toast("썸네일 JPG 저장 — "+kb.toLocaleString()+" KB · 품질 "+Math.round(r.quality*100)+"% (유튜브 2MB 이내 자동 맞춤"+(r.scale<1?" · "+Math.round(r.scale*100)+"% 크기":"")+")");
  return r;
}
async function saveThumbPng(){
  const cv=$("cvThumb");if(!cv)return;
  const c=mkCanvas(cv.width,cv.height);drawThumb(c);
  await saveCanvas(c,"png","썸네일_"+cv.width+"x"+cv.height);
}
function syncThumbSceneFields(){
  const sc=designScene("thumb");
  if(!sc)return;
  sc.fields=Object.assign({},sc.fields||{},collectFields(THUMB_FIELDS));
  persistScenes();scheduleThumbRefresh();
}
/* ---- 실전 썸네일 템플릿 ---- */
function thumbBaseEl(o,baseW,baseH,W,H){
  const sx=W/baseW,sy=H/baseH;
  const e=Object.assign(defaultElement(o.kind||"text"),o);
  e.x=Math.round((+o.bx||0)*sx);e.y=Math.round((+o.by||0)*sy);
  e.w=Math.round((+o.bw||100)*sx);e.h=Math.round((+o.bh||40)*sy);
  if(o.bsize)e.size=Math.max(8,Math.round(o.bsize*Math.min(sx,sy)));
  delete e.bx;delete e.by;delete e.bw;delete e.bh;delete e.bsize;
  e.id=newElementId();
  return e;
}
function buildThumbTemplateElements(id,W,H){
  const B=(o)=>thumbBaseEl(o,1280,720,W,H);
  if(id==="news")return [
    B({kind:"rect",bx:56,by:420,bw:470,bh:46,bg:"#ffe600",bgAlpha:.92,radius:6,shadow:false,x:0}),
    B({kind:"sticker",sticker:"arrow",bx:880,by:90,bw:320,bh:110,bg:"#e11d48",bgAlpha:1,borderColor:"#ffffff",borderW:8,rotate:-8,shadow:true,shadow:true}),
    B({kind:"text",bx:60,by:590,bw:620,bh:64,text:"현장 취재 · UBC",font:"Pretendard",bsize:42,color:"#ffffff",bg:"#0f172a",bgAlpha:.72,radius:12,align:"center",shadow:false})
  ];
  if(id==="vs")return [
    B({kind:"sticker",sticker:"badge",bx:530,by:288,bw:220,bh:144,text:"VS",font:"Black Han Sans",bsize:100,color:"#111111",bg:"#ffcf00",bgAlpha:1,radius:20,align:"center",shadow:true,borderW:0}),
    B({kind:"text",bx:70,by:540,bw:480,bh:100,text:"찬성 측 주장",font:"Pretendard",bsize:58,color:"#ffffff",bg:"#0b3f9e",bgAlpha:.85,radius:12,align:"center",shadow:false}),
    B({kind:"text",bx:730,by:540,bw:480,bh:100,text:"반대 측 주장",font:"Pretendard",bsize:58,color:"#ffffff",bg:"#b01212",bgAlpha:.85,radius:12,align:"center",shadow:false})
  ];
  if(id==="fun")return [
    B({kind:"sticker",sticker:"badge",bx:860,by:50,bw:300,bh:110,text:"충격",font:"Black Han Sans",bsize:68,color:"#111111",bg:"#ffe600",bgAlpha:1,radius:16,align:"center",shadow:true,rotate:6,sticker:"badge"}),
    B({kind:"sticker",sticker:"arrow",bx:910,by:520,bw:290,bh:104,bg:"#ff4fa3",bgAlpha:1,borderColor:"#ffffff",borderW:8,rotate:-14,shadow:true}),
    B({kind:"sticker",sticker:"circle",bx:80,by:470,bw:420,bh:170,bg:"#000000",bgAlpha:0,borderColor:"#ffe600",borderW:12,rotate:-4,shadow:false})
  ];
  if(id==="interview")return [
    B({kind:"sticker",sticker:"box",bx:820,by:120,bw:360,bh:440,bg:"#000000",bgAlpha:0,borderColor:"#7fd0ff",borderW:8,radius:18,shadow:false}),
    B({kind:"text",bx:840,by:580,bw:320,bh:70,text:"인물 사진은 [＋ 이미지·누끼]",font:"Pretendard",bsize:28,color:"#cfe6ff",bg:"#0b1626",bgAlpha:.7,radius:10,align:"center",shadow:false}),
    B({kind:"sticker",sticker:"circle",bx:60,by:80,bw:300,bh:120,bg:"#0b4ea2",bgAlpha:.9,borderColor:"#ffffff",borderW:5,rotate:-5,shadow:true})
  ];
  if(id==="radio")return [
    B({kind:"rect",bx:60,by:430,bw:560,bh:40,bg:"#ffb703",bgAlpha:.75,radius:6,shadow:false}),
    B({kind:"text",bx:70,by:560,bw:640,bh:70,text:"🎧 매일 밤 12시 · Green FM",font:"Pretendard",bsize:40,color:"#fff2d6",bg:"#1b1145",bgAlpha:.78,radius:12,align:"center",shadow:false}),
    B({kind:"sticker",sticker:"badge",bx:1000,by:60,bw:200,bh:96,text:"LIVE",font:"Black Han Sans",bsize:52,color:"#ffffff",bg:"#e11d48",bgAlpha:1,radius:48,align:"center",shadow:true})
  ];
  return [];
}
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
function markThumbTplButtons(current){
  document.querySelectorAll("#thumbTplBtns button").forEach(b=>b.classList.toggle("on",b.dataset.tpl===current));
}
function applyThumbTemplate(id){
  const t=THUMB_TPL_PRESETS[id]||THUMB_TPL_PRESETS.news;
  if(!$("tTemplate"))return;
  $("tTemplate").value=id;
  applyFields(Object.assign({},t),false);
  const W=+$("cvThumb").width||1280,H=+$("cvThumb").height||720;
  const els=buildThumbTemplateElements(id,W,H);
  const sc=designScene("thumb");
  if(sc){const arr=sceneEls(sc);arr.length=0;arr.push(...els);persistScenes();}
  else{state.draftEls=state.draftEls||{};state.draftEls.thumb=els;}
  state.selEl=null;state.thumb.pos=t.tAlign==="center"?"center":"left";
  document.querySelectorAll("#tPos button").forEach(b=>b.classList.toggle("on",b.dataset.pos===state.thumb.pos));
  markThumbTplButtons(id);
  syncThumbSceneFields();
  drawThumb();renderThumbElList();drawCgPvw(true);scheduleThumbRefresh();
  if(typeof syncElementInspector==="function")syncElementInspector("thumb");
  toast("썸네일 템플릿 '"+((THUMB_TEMPLATES.find(x=>x.id===id)||{}).name||id)+"' 적용 — 글자를 더블클릭해 고치세요");
}
function renderThumbTplButtons(){
  const box=$("thumbTplBtns");if(!box)return;
  const cur=($("tTemplate")&&$("tTemplate").value)||"news";
  box.innerHTML="";
  THUMB_TEMPLATES.forEach(t=>{
    const b=document.createElement("button");b.type="button";b.dataset.tpl=t.id;b.textContent=t.name;
    b.classList.toggle("on",t.id===cur);
    b.addEventListener("click",()=>applyThumbTemplate(t.id));
    box.appendChild(b);
  });
}
function renderThumbElList(){
  const box=$("thumbElList");if(!box)return;
  const els=currentElements("thumb");box.innerHTML="";
  if(!els.length){const h=document.createElement("p");h.className="hint";h.style.cssText="display:block;margin:2px 0;font-size:11.5px;color:#8fa6bf";
    h.textContent="요소가 없습니다 — 위 [＋ 텍스트]·[＋ 형광펜 바]·[＋ 이미지·누끼] 또는 배지·스티커 버튼으로 추가하세요.";box.appendChild(h);return;}
  els.forEach((el,i)=>{
    if(!el)return;
    const row=document.createElement("div");row.className="thumb-elrow"+(state.selEl===el.id?" on":"");
    const kind=el.kind==="text"?"텍스트":el.kind==="image"?"이미지":el.kind==="sticker"?"스티커("+(el.sticker||"badge")+")":"도형";
    const nm=document.createElement("span");nm.className="el-name";nm.textContent=(i+1)+". "+(el.kind==="image"?"누끼·이미지":(String(el.text||"").split("\n")[0]||kind));
    const kd=document.createElement("span");kd.className="el-kind";kd.textContent=kind;
    const del=document.createElement("button");del.type="button";del.className="mini danger";del.textContent="🗑";del.title="삭제";
    del.addEventListener("click",e=>{e.stopPropagation();state.selEl=el.id;deleteSelectedElement("thumb");renderThumbElList();});
    row.append(nm,kd,del);
    row.addEventListener("click",()=>{state.selEl=el.id;if(typeof syncElementInspector==="function")syncElementInspector("thumb");drawThumb();renderThumbElList();});
    box.appendChild(row);
  });
}
function addThumbElement(kind,opts){
  const els=currentElements("thumb");
  const W=+$("cvThumb").width||1280,H=+$("cvThumb").height||720;
  const el=defaultElement(kind);
  const k=W>=H?W/1280:W/1080;
  if(kind==="text"){
    Object.assign(el,{x:Math.round(70*k),y:Math.round(H*0.62),w:Math.round(W-140*k),h:Math.round(120*k),
      text:"새 텍스트",font:($("tFont")&&$("tFont").value)||"Black Han Sans",size:Math.round(72*k),bold:true,
      color:($("tFill")&&$("tFill").value)||"#ffffff",bg:"#0d2658",bgAlpha:0,radius:10,shadow:true,borderW:0,align:"left"});
  }else if(kind==="rect"){
    Object.assign(el,{x:Math.round(70*k),y:Math.round(H*0.5),w:Math.round(W*0.55),h:Math.round(46*k),
      bg:"#ffe600",bgAlpha:0.82,radius:6,shadow:false,borderW:0});
  }
  if(opts)Object.assign(el,opts);
  const off=(els.length%5)*Math.round(22*k);
  el.x=Math.round(Math.max(-el.w+40,Math.min(W-40,el.x+off)));
  el.y=Math.round(Math.max(-el.h+40,Math.min(H-40,el.y+off)));
  els.push(el);state.selEl=el.id;
  syncThumbSceneFields();
  if(typeof syncElementInspector==="function")syncElementInspector("thumb");
  drawThumb();renderThumbElList();drawCgPvw(true);scheduleThumbRefresh();
  return el;
}
function addThumbSticker(btn){
  const kind=btn.dataset.sticker||"badge";
  const W=+$("cvThumb").width||1280,H=+$("cvThumb").height||720,k=W>=H?W/1280:W/1080;
  if(kind==="badge"){
    const text=btn.dataset.text||"속보";
    const fs=Math.round((+$("cvThumb").width>=1920?76:60)*k);
    const bw=Math.round(Math.max(150,text.length*fs*0.68+Math.round(60*k)));
    const el=addThumbElement("sticker",{sticker:"badge",text,font:($("tFont")&&$("tFont").value)||"Black Han Sans",
      size:fs,bold:true,color:btn.dataset.color||"#ffffff",bg:btn.dataset.bg||"#d92d20",bgAlpha:1,
      w:bw,h:Math.round(fs*1.55),radius:Math.round(14*k),x:Math.round(54*k),y:Math.round(50*k),shadow:true,align:"center"});
    toast("강조 배지 '"+text+"' 추가 — 끌어서 이동, 모서리로 크기 조절");
    return el;
  }
  if(kind==="arrow"){
    return addThumbElement("sticker",{sticker:"arrow",bg:"#e11d48",bgAlpha:1,borderColor:"#ffffff",borderW:Math.round(6*k),
      w:Math.round(260*k),h:Math.round(96*k),x:Math.round(W*0.62),y:Math.round(H*0.6),rotate:-12,shadow:true,text:""});
  }
  if(kind==="circle"){
    return addThumbElement("sticker",{sticker:"circle",bg:"#000000",bgAlpha:0,borderColor:"#ff2d2d",borderW:Math.round(10*k),
      w:Math.round(360*k),h:Math.round(220*k),x:Math.round(W*0.18),y:Math.round(H*0.35),shadow:false,text:""});
  }
  return addThumbElement("sticker",{sticker:"box",bg:"#000000",bgAlpha:0,borderColor:"#ffe600",borderW:Math.round(9*k),
    radius:Math.round(10*k),w:Math.round(460*k),h:Math.round(150*k),x:Math.round(W*0.2),y:Math.round(H*0.42),shadow:false,text:""});
}
function addThumbCutout(url,announce){
  return new Promise(async resolve=>{
    const W=+$("cvThumb").width||1280,H=+$("cvThumb").height||720;
    let iw=600,ih=340;
    try{const im=await loadImageEl(url);const k=Math.min(W*0.55/im.naturalWidth,H*0.72/im.naturalHeight,1.6);
      iw=Math.round(im.naturalWidth*k);ih=Math.round(im.naturalHeight*k);}catch(e){}
    const ow=Math.max(6,Math.round(Math.min(W,H)*0.022));
    const ocol=($("tStickerOutline")&&$("tStickerOutline").value)||"#ffffff";
    const shad=!$("tStickerShadow")||$("tStickerShadow").checked;
    const el=addThumbElement("image",{imgSrc:url,w:iw,h:ih,x:Math.round(W-iw-Math.round(W*0.05)),y:Math.round(H-ih-Math.round(H*0.04)),
      bgAlpha:0,radius:0,outlineW:ow,outlineColor:ocol,shadow:shad,doubleShadow:false});
    if(announce!==false)toast("누끼를 썸네일 스티커로 보냈습니다 — 외곽선·그림자 적용, 끌어서 이동·모서리로 크기 조절");
    resolve(el);
  });
}
function addBlankThumbScene(){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  const scene={id:newSceneId(),type:"thumb",tpl:state.thumb.pos||"left",
    fields:Object.assign({},THUMB_DEFAULTS,collectFields(THUMB_FIELDS)),elements:[]};
  state.scenes.push(scene);ensureSceneIds(state.scenes);
  const i=state.scenes.length-1;
  state.editingScene=-1;state.quickLoaded=-1;state.prodEditing={index:i,type:"thumb"};state.selEl=null;
  setCgCursor(i);setCgPreview(i);
  persistScenes();renderScenes();renderProdLists();drawThumb();renderThumbElList();drawCgPvw(true);
  toast("📄 빈 썸네일 페이지를 "+(i+1)+"번으로 추가했습니다");
}
/* ---------- 누끼 → 썸네일 스티커 포함 전달 ---------- */
function sendCutTo(target){
  const src=state.work||state.img;
  if(!src){toast("먼저 누끼·변환 탭에서 사진을 열어 주세요");return;}
  state.img=cloneCanvas(src);
  const type=target==="fun"?"fun":target==="thumb"?"thumb":"news";
  let url="";try{url=canvasToDataUrl(src);}catch(e){}
  state.clipImg=url;state.cutClipboard=url;state.cutClipboardName=String(state.name||"누끼").replace(/\.[^.]+$/,"");
  if(target==="thumb"){
    openPage("thumb");
    if(url)addThumbCutout(url,true);else drawThumb();
    return;
  }
  if(target==="fun")$("fPhoto").checked=true;else $("nPhoto").checked=true;
  openPage(type);
  if(url){
    addImageElementToType(type,url,false).then(()=>{
      if(typeof renderProdLists==="function")renderProdLists();
      toast((type==="fun"?"🎉 예능자막":"📰 뉴스자막")+" 페이지에 누끼 이미지를 이미지 레이어로 추가했습니다 — 끌어서 위치, 모서리로 크기 조절, 하단에서 꾸미기");
    });
  }else{
    drawAll();
    toast("누끼 이미지를 "+(type==="fun"?"예능자막":"뉴스자막")+" 배경으로 보냈습니다");
  }
}
function wireThumbUI(){
  if(!$("tTemplate")){
    const h=document.createElement("input");h.type="hidden";h.id="tTemplate";h.value="news";
    $("thumbLayout")?$("thumbLayout").appendChild(h):document.body.appendChild(h);
  }
  if($("tElFont")&&!$("tElFont").options.length)fillFontSelect("tElFont","Pretendard");
  renderThumbTplButtons();renderThumbElList();
  // 비율 변경
  const ratio=$("tRatio");
  if(ratio)ratio.addEventListener("change",()=>{
    const d=thumbCurrentDims();
    if($("tTitle")){/* 값 유지 */}
    drawThumb();syncThumbSceneFields();renderThumbElList();drawCgPvw(true);
    toast("썸네일 비율 — "+d.w+"×"+d.h);
  });
  // 새 배경/효과 입력
  ["tBgMode","tBg1","tBg2","tBlur","tSpeedColor","tSpeedStrength","tSpeedLines","tBlur"].forEach(id=>{
    const el=$(id);if(!el)return;
    if(id==="tSpeedStrength"){const v=$("tSpeedVal");if(v)v.textContent=el.value;el.addEventListener("input",()=>{if(v)v.textContent=el.value;});}
    if(el.type==="checkbox")el.addEventListener("change",()=>{drawThumb();syncThumbSceneFields();});
    else el.addEventListener("input",()=>{drawThumb();syncThumbSceneFields();});
  });
  ["tTitle","tBadge","tSize","tFill","tAccent","tZoom","tDim","tFont","tBold","tItalic","tShadow","tLine","tStroke","tSpacing","tAlign"].forEach(id=>{
    const el=$(id);if(!el)return;
    el.addEventListener(id==="tFont"?"change":"input",()=>{drawThumb();if(el.type!=="checkbox"||true)syncThumbSceneFields();renderThumbElList();});
  });
  // 템플릿 추가 버튼
  ["tAddText","tAddRect","tAddImage"].forEach(id=>{const b=$(id);if(!b)return;
    b.addEventListener("click",()=>{
      if(id==="tAddImage"){$("tElFile").click();return;}
      const el=addThumbElement(id==="tAddText"?"text":"rect");
      if(el)toast((id==="tAddText"?"텍스트 박스":"형광펜 바")+"를 추가했습니다 — 작업창에서 끌어 이동, 아래에서 꾸미기");
    });});
  if($("tElFile"))$("tElFile").addEventListener("change",e=>{const f=e.target.files[0];e.target.value="";if(f)addImageElementFromFile("thumb",f);});
  // 스티커 팔레트
  const pal=$("thumbStickerPalette");
  if(pal)pal.addEventListener("click",e=>{const b=e.target.closest("button[data-sticker]");if(!b)return;addThumbSticker(b);});
  // 누끼 스티커 외곽선 설정
  const applySticker=()=>{
    const el=selectedDesignElement("thumb");if(!el||el.kind!=="image"){toast("먼저 캔버스에서 누끼·이미지 요소를 선택하세요");return;}
    el.outlineColor=($("tStickerOutline")&&$("tStickerOutline").value)||"#ffffff";
    el.outlineW=+($("tStickerOutlineW")&&$("tStickerOutlineW").value)||0;
    el.shadow=!$("tStickerShadow")||$("tStickerShadow").checked;
    syncThumbSceneFields();if(typeof syncElementInspector==="function")syncElementInspector("thumb");drawThumb();scheduleThumbRefresh();
    toast("누끼 스티커 외곽선 "+el.outlineW+"px · "+(el.shadow?"드롭 섀도우 ON":"그림자 OFF"));
  };
  if($("btnStickerApply"))$("btnStickerApply").addEventListener("click",applySticker);
  if($("btnStickerYellow"))$("btnStickerYellow").addEventListener("click",()=>{$("tStickerOutline").value="#ffd400";applySticker();});
  if($("btnStickerWhite"))$("btnStickerWhite").addEventListener("click",()=>{$("tStickerOutline").value="#ffffff";applySticker();});
  if($("btnNewBlankThumbPage"))$("btnNewBlankThumbPage").addEventListener("click",addBlankThumbScene);
  // 요소 인스펙터(tEl*)
  const tf=[["Text","text"],["Font","font"],["Size","size"],["Color","color"],["Bg","bg"],["BgAlpha","bgAlpha"],["Opacity","opacity"],
    ["Radius","radius"],["BorderColor","borderColor"],["BorderW","borderW"],["Align","align"],["X","x"],["Y","y"],["W","w"],["H","h"],
    ["Rotate","rotate"],["OutlineColor","outlineColor"],["OutlineW","outlineW"]];
  tf.forEach(([sfx,field])=>{const c=$("tEl"+sfx);if(!c)return;c.addEventListener("input",()=>applyElChange("thumb",field,c.value));});
  ["Bold","Italic","Shadow","DoubleShadow"].forEach(k=>{const b=$("tEl"+k);if(!b)return;
    b.addEventListener("click",()=>{const el=selectedDesignElement("thumb");if(!el)return;const f=k==="DoubleShadow"?"doubleShadow":k.toLowerCase();el[f]=!el[f];applyElChange("thumb",f,el[f]);});});
  [["tElFront",()=>moveElementLayer("thumb",1)],["tElBack",()=>moveElementLayer("thumb",-1)],
   ["tElDup",()=>{duplicateSelectedElement("thumb");renderThumbElList();}],["tElDel",()=>{deleteSelectedElement("thumb");renderThumbElList();}]]
    .forEach(([id,fn])=>{const b=$(id);if(b)b.addEventListener("click",fn);});
  if(typeof syncElementInspector==="function")syncElementInspector("thumb");
  // 부분 서식 색 적용/초기화 버튼
  const spanBtn=(id,type)=>{const b=$(id);if(!b)return;b.addEventListener("click",()=>{
    const col=($((type==="news"?"n":type==="fun"?"f":"t")+"SpanColor")||{}).value||"#ffe600";
    if(!applySpanToSelection({color:col}))toast("먼저 글자 일부를 드래그 선택하세요 (제목 입력칸 또는 작업창 더블클릭 입력창)");
  });};
  spanBtn("btnNewsSpanColor","news");spanBtn("btnFunSpanColor","fun");spanBtn("btnThumbSpanColor","thumb");
  const clrBtn=(id,type,field)=>{const b=$(id);if(!b)return;b.addEventListener("click",()=>{
    setFieldSpans(type,field,[]);redrawForType(type);scheduleThumbRefresh();toast("부분 서식을 초기화했습니다");});};
  clrBtn("btnNewsSpanClear","news","nTitle");clrBtn("btnFunSpanClear","fun","fText");clrBtn("btnThumbSpanClear","thumb","tTitle");
}

/* =====================================================================
   11) 작업창 인라인 자막 입력 (뉴스·예능·PVW·썸네일) + 선택 부분 서식
   ===================================================================== */
state.inline=null;
function inlineFieldDefs(type,scene){
  const W=type==="thumb"?((scene&&scene.fields&&thumbRatio(scene.fields.tRatio))?thumbRatio(scene.fields.tRatio).w:thumbCurrentDims().w):1920;
  const H=type==="thumb"?((scene&&scene.fields&&thumbRatio(scene.fields.tRatio))?thumbRatio(scene.fields.tRatio).h:thumbCurrentDims().h):1080;
  if(type==="fun"){
    const size=+($("fSize")&&$("fSize").value)||150;
    const cx=W*(+($("fX")&&$("fX").value)||50)/100,cy=H*(+($("fY")&&$("fY").value)||78)/100;
    const lines=Math.max(1,String(($("fText")&&$("fText").value)||"").split("\n").filter(s=>s.trim()).length);
    const w=Math.min(W-40,Math.max(600,size*7)),h=Math.max(120,lines*size*1.25);
    return [{field:"fText",inputId:"fText",rect:{x:cx-w/2,y:cy-h/2,w,h},align:($("fAlign")&&$("fAlign").value)||"center",
      fontSize:size,color:($("fFill")&&$("fFill").value)||"#ffe600",font:($("fFont")&&$("fFont").value)||"Black Han Sans",
      bold:!!($("fBold")&&$("fBold").checked),italic:!!($("fItalic")&&$("fItalic").checked),spansField:"fText"}];
  }
  if(type==="thumb"){
    const k=(W>=H?W/1280:W/1080);
    const pos=state.thumb.pos||"left",margin=Math.round(62*k);
    return [
      {field:"tBadge",inputId:"tBadge",rect:{x:Math.round(40*k),y:Math.round(34*k),w:Math.round(340*k),h:Math.round(84*k)},align:"left",
       fontSize:Math.round(40*k),color:"#14213d",font:($("tFont")&&$("tFont").value)||"Pretendard",bold:true,spansField:""},
      {field:"tTitle",inputId:"tTitle",rect:pos==="center"?{x:margin,y:Math.round(H*0.2),w:W-margin*2,h:Math.round(H*0.6)}
        :pos==="bottom"?{x:margin,y:Math.round(H*0.58),w:W-margin*2,h:Math.round(H*0.38)}
        :{x:margin,y:Math.round(H*0.28),w:W-margin*2,h:Math.round(H*0.55)},align:pos==="center"?"center":pos==="right"?"right":(($("tAlign")&&$("tAlign").value)||"left"),
       fontSize:(+($("tSize")&&$("tSize").value)||150)*k,color:($("tFill")&&$("tFill").value)||"#ffffff",
       font:($("tFont")&&$("tFont").value)||"Pretendard",bold:!!($("tBold")&&$("tBold").checked),italic:!!($("tItalic")&&$("tItalic").checked),spansField:"tTitle"}
    ];
  }
  if(type==="scroll"){
    return [{field:"ovTickerText",inputId:"ovTickerText",rect:{x:300,y:H-170,w:W-320,h:170},align:"left",
      fontSize:56,color:($("scColor")&&$("scColor").value)||"#ffffff",font:($("scFont")&&$("scFont").value)||"Pretendard",
      bold:!!($("scBold")&&$("scBold").checked),italic:!!($("scItalic")&&$("scItalic").checked),spansField:""}];
  }
  const tpl=($("nShape")&&$("nShape").value)||(scene&&scene.tpl)||"lower";
  const size=+($("nSize")&&$("nSize").value)||64;
  const fill=($("nFill")&&$("nFill").value)||"#0d2658";
  const font=($("nFont")&&$("nFont").value)||"Pretendard";
  const bold=!!($("nBold")&&$("nBold").checked),italic=!!($("nItalic")&&$("nItalic").checked);
  const base={align:($("nAlign")&&$("nAlign").value)||"left",fontSize:size+6,color:fill,font,bold,italic,spansField:"nTitle"};
  const barY=H-64-178;
  const defs=[];
  if(tpl==="lower"){
    defs.push(Object.assign({field:"nLabel",inputId:"nLabel",rect:{x:40,y:barY-10,w:250,h:198},align:"center",fontSize:44,color:"#ffffff",font,bold:true},{}));
    defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:298,y:barY+8,w:W-125-298-40,h:barH178()},align:base.align},base));
  }else if(tpl==="sync"){
    defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:294,y:700,w:W-125-294-40,h:260},align:base.align},base));
    const nm=syncNameMetrics(mkCanvas(4,4).getContext("2d"),{
      nTitle:($("nTitle")&&$("nTitle").value)||"",nSize:size,
      nName:($("nName")&&$("nName").value)||"",nRole:($("nRole")&&$("nRole").value)||"",
      nNameDx:($("nNameDx")&&$("nNameDx").value)||0,nNameDy:($("nNameDy")&&$("nNameDy").value)||0,nFont:font
    },fontFamily(font));
    const bx=nm.boxX+24,by=nm.boxY+8,bh=Math.max(24,nm.nameH-16);
    if(nm.who){
      defs.push({field:"nName",inputId:"nName",rect:{x:bx,y:by,w:Math.max(60,nm.nameW+16),h:bh},align:"left",fontSize:36,color:fill,font,bold,italic,spansField:""});
      const rx=bx+(nm.name?nm.nameW+nm.sepW:0)+(nm.name?8:0);
      defs.push({field:"nRole",inputId:"nRole",rect:{x:rx,y:by,w:Math.max(60,nm.roleW+16),h:bh},align:"left",fontSize:36,color:fill,font,bold,italic,spansField:""});
    }else{
      defs.push({field:"nName",inputId:"nName",rect:{x:bx,y:by,w:220,h:bh},align:"left",fontSize:36,color:fill,font,bold,italic,spansField:""});
      defs.push({field:"nRole",inputId:"nRole",rect:{x:bx+230,y:by,w:260,h:bh},align:"left",fontSize:36,color:fill,font,bold,italic,spansField:""});
    }
  }else if(tpl==="breaking"){
    defs.push({field:"nLabel",inputId:"nLabel",rect:{x:60,y:H-210,w:320,h:70},align:"left",fontSize:54,color:"#ffe600",font,bold:true,italic,spansField:""});
    defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:60,y:H-160,w:W-120,h:130},align:base.align},base));
  }else if(tpl==="name"||tpl==="interview"){
    if(tpl==="interview")defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:120,y:H-440,w:W-240,h:94},align:"left"},base));
    defs.push({field:"nName",inputId:"nName",rect:{x:110,y:H-320,w:600,h:80},align:"left",fontSize:72,color:($("nFill")&&$("nFill").value)||"#ffffff",font,bold:true,italic,spansField:""});
    defs.push({field:"nRole",inputId:"nRole",rect:{x:110,y:H-240,w:600,h:60},align:"left",fontSize:38,color:"#ffffff",font,bold:false,italic,spansField:""});
  }else if(tpl==="info"){
    defs.push({field:"nLabel",inputId:"nLabel",rect:{x:W-760,y:210,w:640,h:96},align:"left",fontSize:48,color:"#ffffff",font,bold:true,italic,spansField:""});
    defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:W-720,y:390,w:560,h:330},align:"left"},base));
  }else if(tpl==="ticker"){
    defs.push({field:"nLabel",inputId:"nLabel",rect:{x:0,y:H-118,w:300,h:118},align:"center",fontSize:46,color:"#ffffff",font,bold:true,italic,spansField:""});
    defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:340,y:H-118,w:W-420,h:118},align:"left"},base));
  }else if(tpl==="converted"){
    const cx=W*(+(($("nPosX")||{}).value||50))/100,cy=H*(+(($("nPosY")||{}).value||80))/100;
    const lines=Math.max(1,String(($("nTitle")&&$("nTitle").value)||"").split("\n").filter(l=>l.trim()).length);
    defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:cx-700,y:cy-lines*size*0.62,w:1400,h:lines*size*1.24},align:"center",color:fill},base));
  }else if(tpl==="blank"){
    // 빈 페이지는 디자인 텍스트 요소만
  }else{
    const by=H-236;
    defs.push({field:"nLabel",inputId:"nLabel",rect:{x:64,y:by+30,w:320,h:54},align:"center",fontSize:32,color:"#ffffff",font,bold:true,italic,spansField:""});
    defs.push(Object.assign({field:"nTitle",inputId:"nTitle",rect:{x:64,y:by+82,w:W-140,h:126},align:base.align},base));
    defs.push({field:"nSub",inputId:"nSub",rect:{x:64,y:by+160,w:820,h:54},align:"left",fontSize:36,color:"#c9d6ea",font,bold:false,italic,spansField:""});
    defs.push({field:"nName",inputId:"nName",rect:{x:W-460,y:by+160,w:396,h:54},align:"right",fontSize:32,color:"#ffe27a",font,bold:true,italic,spansField:""});
  }
  return defs;
}
function barH178(){return 178;}
function inlineCssRect(target){
  const cv=target.cv;const br=cv.getBoundingClientRect();
  const sx=br.width/Math.max(1,cv.width),sy=br.height/Math.max(1,cv.height);
  let a,b;
  if(target.type==="thumb"||!target.lay){
    a={x:(+target.rect.x||0)*sx,y:(+target.rect.y||0)*sy};
    b={x:((+target.rect.x||0)+(+target.rect.w||0))*sx,y:((+target.rect.y||0)+(+target.rect.h||0))*sy};
  }else{
    const pa=sceneToCanvasXY(target.rect.x,target.rect.y,target.lay,cv.width,cv.height);
    const pb=sceneToCanvasXY(target.rect.x+target.rect.w,target.rect.y+target.rect.h,target.lay,cv.width,cv.height);
    a={x:pa.x*sx,y:pa.y*sy};b={x:pb.x*sx,y:pb.y*sy};
  }
  return {left:br.left+a.x,top:br.top+a.y,width:Math.max(70,b.x-a.x),height:Math.max(36,b.y-a.y),
    cssPerPx:(b.x-a.x)/Math.max(1,target.rect.w||1)};
}
function positionInlineEditor(){
  const t=state.inline,ed=$("inlineEditor"),ta=$("inlineInput");if(!t||!ed||!ta)return;
  const r=inlineCssRect(t);
  const fs=Math.max(12,Math.min(84,(+t.fontSize||60)*Math.max(0.05,r.cssPerPx)));
  const lines=String(ta.value||"").split("\n").length;
  const need=Math.max(r.height,lines*fs*1.24+12,fs*1.5+12);
  ed.style.left=Math.round(r.left)+"px";ed.style.top=Math.round(r.top)+"px";
  ed.style.width=Math.max(90,Math.round(r.width))+"px";ed.style.height=Math.round(Math.min(need,Math.max(r.height,need)))+"px";
  ta.style.fontFamily=quoteFontFamily(t.font||"Pretendard");
  ta.style.fontSize=fs+"px";ta.style.fontWeight=t.bold?900:700;
  ta.style.fontStyle=t.italic?"italic":"normal";
  ta.style.color=t.color||"#ffffff";
  ta.style.textAlign=t.align||"left";
  ta.style.transform=t.rotate?"rotate("+t.rotate+"deg)":"";
  const bar=$("inlineFormatBar");
  if(bar){const below=r.top<70;bar.style.bottom=below?"auto":"calc(100% + 6px)";bar.style.top=below?"calc(100% + 6px)":"auto";}
}
function quoteFontFamily(name){return fontFamily(name);}
function updateInlineBar(){
  const t=state.inline,ta=$("inlineInput");if(!t||!ta)return;
  const a=ta.selectionStart==null?0:ta.selectionStart,b=ta.selectionEnd==null?0:ta.selectionEnd;
  const st=spanStyleAt(t.spans||[],a);
  const bBtn=$("inlineBold"),iBtn=$("inlineItalic");
  const effB=st.bold==null?!!t.bold:st.bold,effI=st.italic==null?!!t.italic:st.italic;
  if(bBtn)bBtn.classList.toggle("on",!!effB);
  if(iBtn)iBtn.classList.toggle("on",!!effI);
  const hint=$("inlineHint");
  if(hint)hint.textContent=(b>a)?("선택 "+(b-a)+"자 — 색·B·I·크기 적용"):("드래그로 선택 → 색·B·I·크기 · "+ta.value.length+"자");
}
function openInlineEditor(target){
  const ed=$("inlineEditor"),ta=$("inlineInput");if(!ed||!ta)return;
  target.value=String(target.value==null?"":target.value);
  target.spans=normalizeSpans(target.spans||[],target.value.length,target.value);
  target.composing=false;
  state.inline=target;
  ta.value=target.value;
  ed.hidden=false;
  positionInlineEditor();
  try{ta.focus();ta.setSelectionRange(ta.value.length,ta.value.length);}catch(e){}
  updateInlineBar();
  setTimeout(()=>{try{ta.focus();ta.setSelectionRange(ta.value.length,ta.value.length);updateInlineBar();}catch(e){}},40);
  toast("작업창에서 바로 입력하세요 — 줄바꿈 Enter · 드래그 선택 후 색·B·I·크기 · Esc/완료로 닫기");
}
function closeInlineEditor(save){
  const ed=$("inlineEditor");if(ed)ed.hidden=true;
  if(state.inline){state.inline=null;}
}
function inlineApplyText(target,value,spans){
  if(!target)return;
  const txt=String(value==null?"":value);
  const cleanSpans=normalizeSpans(spans||[],txt.length,txt);
  if(target.kind==="element"){
    const el=target.el;el.text=txt;el.spans=cleanSpans;
    if(designScene(target.type))persistScenes();
    redrawForType(target.type);
    if(typeof syncElementInspector==="function")syncElementInspector(target.type);
    renderThumbElListSafe();
    return;
  }
  if(target.type==="scroll"){
    const scene=target.sceneId?state.scenes.find(s=>s&&s.id===target.sceneId):designScene("scroll");
    if(scene){scene.fields=scene.fields||{};scene.fields[target.field]=txt;}
    const ns=$("nsText");if(ns&&ns.value!==txt)ns.value=txt;
    const inp=$("ovTickerText");if(inp&&inp.value!==txt)inp.value=txt;
    if(scene)persistScenes();
    drawScrollPreview();if($("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
    return;
  }
  const inp=$(target.inputId);
  if(inp&&inp.value!==txt)inp.value=txt;
  if(target.spansField)setFieldSpans(target.type,target.field,cleanSpans);
  if(inp){
    try{inp.dispatchEvent(new Event("input",{bubbles:true}));}catch(e){}
  }else{
    const scene=target.sceneId?state.scenes.find(s=>s&&s.id===target.sceneId):null;
    if(scene){scene.fields=scene.fields||{};scene.fields[target.field]=txt;persistScenes();}
  }
  redrawForType(target.type);
  if(target.page==="cgpvw"||$("page-broadcast").classList.contains("on"))drawCgPvw(true);
  if(target.type==="thumb")renderThumbElListSafe();
}
function renderThumbElListSafe(){try{if(typeof renderThumbElList==="function")renderThumbElList();}catch(e){}}
function openInlineFromCanvas(cv,page,e){
  if(!cv||!e)return false;
  const br=cv.getBoundingClientRect();
  const px=(e.clientX-br.left)*cv.width/Math.max(1,br.width);
  const py=(e.clientY-br.top)*cv.height/Math.max(1,br.height);
  let type=page,scene=null,W=cv.width,H=cv.height,lay=null;
  if(page==="cgpvw"){
    const pv=pvwScene();if(!pv)return false;
    try{ensureQuickLoaded(state.cgPreview);}catch(err){}
    scene=pv;type=pv.type;W=1920;H=1080;lay=sceneLayout(pv);
  }else{
    if(page==="thumb")type="thumb";
    scene=designScene(type);
    if(type==="news"||type==="fun")lay=(typeof previewLayoutFor==="function")?previewLayoutFor(type):null;
    else if(type==="scroll")lay=null;
  }
  // 좌표(장면 좌표)
  let q;
  if(type==="thumb")q={x:px,y:py};
  else q=canvasToSceneXY(px,py,lay,W,H);
  // 1) 디자인 텍스트 요소 더블클릭
  const els=type==="scroll"?[]:(scene?sceneEls(scene):currentElements(type));
  const hit=elementAt(els,q.x,q.y);
  if(hit&&(hit.kind==="text"||(hit.kind==="sticker"&&(hit.sticker==="badge"||!hit.sticker)))){
    state.selEl=hit.id;
    if(typeof syncElementInspector==="function")syncElementInspector(type);
    redrawForType(type);
    openInlineEditor({page,type,kind:"element",el:hit,inputId:"",field:"",sceneId:scene?scene.id:null,
      cv,lay,rect:{x:+hit.x||0,y:+hit.y||0,w:Math.max(60,+hit.w||60),h:Math.max(30,+hit.h||30)},
      align:hit.align||"left",fontSize:Math.max(12,+hit.size||60),color:hit.color||"#ffffff",font:hit.font||"Pretendard",
      bold:!!hit.bold,italic:!!hit.italic,rotate:+hit.rotate||0,value:String(hit.text||""),spans:(hit.spans||[]).map(s=>Object.assign({},s))});
    return true;
  }
  if(hit)return false;   // 이미지·도형 위 더블클릭은 일반 동작
  // 2) 템플릿 글자 필드
  const defs=inlineFieldDefs(type,scene);
  let def=null;
  for(const d of defs){const r=d.rect;if(q.x>=r.x&&q.x<=r.x+r.w&&q.y>=r.y&&q.y<=r.y+r.h){def=d;break;}}
  if(!def){
    if(type==="news"&&tplNotBlank(scene))def=defs.find(d=>d.field==="nTitle")||null;
    else if(type==="fun")def=defs.find(d=>d.field==="fText")||null;
    else if(type==="thumb")def=defs.find(d=>d.field==="tTitle")||null;
    else if(type==="scroll")def=defs[0]||null;
  }
  if(!def)return false;
  let inputId=def.inputId,value="";
  if(type==="scroll"){
    // PVW의 스크롤 장면이면 그 장면 필드에서 읽는다
    if(scene&&scene.fields&&typeof scene.fields[def.field]==="string")value=scene.fields[def.field];
    else value=($("ovTickerText")&&$("ovTickerText").value)||($("nsText")&&$("nsText").value)||"";
  }else{
    const inp=$(inputId);value=inp?inp.value:"";
  }
  const spans=def.spansField?getFieldSpans(type,def.spansField):[];
  openInlineEditor({page,type,kind:"field",field:def.field,inputId,sceneId:scene?scene.id:null,cv,lay,rect:def.rect,
    align:def.align||"left",fontSize:def.fontSize||60,color:def.color||"#ffffff",font:def.font||"Pretendard",
    bold:!!def.bold,italic:!!def.italic,rotate:0,value,spans:spans.map(s=>Object.assign({},s)),
    spansField:def.spansField,baseBold:!!def.bold,baseItalic:!!def.italic});
  return true;
}
function tplNotBlank(scene){
  const tpl=($("nShape")&&$("nShape").value)||(scene&&scene.tpl)||"lower";
  return tpl!=="blank";
}
/* 선택한 텍스트 요소를 단축키(Enter/F2)로 바로 인라인 편집 */
function openInlineForSelectedElement(page){
  const type=page==="thumb"?"thumb":page==="fun"?"fun":"news";
  const cv=$(page==="thumb"?"cvThumb":page==="fun"?"cvFun":"cvNews");if(!cv)return false;
  const el=selectedDesignElement(type);
  if(!el||!(el.kind==="text"||(el.kind==="sticker"&&(el.sticker==="badge"||!el.sticker))))return false;
  const scene=designScene(type);
  const lay=(type==="news"||type==="fun")?((typeof previewLayoutFor==="function")?previewLayoutFor(type):null):null;
  openInlineEditor({page,type,kind:"element",el,inputId:"",field:"",sceneId:scene?scene.id:null,cv,lay,
    rect:{x:+el.x||0,y:+el.y||0,w:Math.max(60,+el.w||60),h:Math.max(30,+el.h||30)},
    align:el.align||"left",fontSize:Math.max(12,+el.size||60),color:el.color||"#ffffff",font:el.font||"Pretendard",
    bold:!!el.bold,italic:!!el.italic,rotate:+el.rotate||0,value:String(el.text||""),spans:(el.spans||[]).map(s=>Object.assign({},s))});
  return true;
}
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

function applyInlinePatch(patch){
  const t=state.inline,ta=$("inlineInput");if(!t||!ta)return false;
  let a=ta.selectionStart,b=ta.selectionEnd;
  if(a==null||b==null){a=0;b=ta.value.length;}
  const whole=(a===b);
  if(whole){a=0;b=ta.value.length;}
  if(!(b>a))return false;
  const len=ta.value.length;
  let p=Object.assign({},patch);
  if("bold" in p||"italic" in p){
    const key="bold" in p?"bold":"italic";
    const st=spanStyleAt(t.spans||[],a);
    const base=key==="bold"?!!t.baseBold:!!t.baseItalic;
    const cur=st[key]==null?base:!!st[key];
    p[key]=!cur;
  }
  t.spans=applySpanStyle(t.spans||[],a,b,p,len,ta.value);
  inlineApplyText(t,t.value,t.spans);
  updateInlineBar();
  return true;
}
function wireInlineEditor(){
  const ta=$("inlineInput"),ed=$("inlineEditor");if(!ta||!ed)return;
  /* v1.6.6: 한글 IME 조합 중(input 이벤트가 isComposing)에는 persistScenes/장면 반영을 미루고
     compositionend 에서 한 번에 반영한다. 이모지(서로게이트 쌍)은 diffTextChange 로 경계를 보호한다. */
  const applyInlineFromTa=()=>{
    const t=state.inline;if(!t)return;
    const oldVal=String(t.value||""),nv=String(ta.value==null?"":ta.value);
    if(oldVal===nv)return;
    const ch=diffTextChange(oldVal,nv);
    t.value=nv;
    t.spans=shiftSpans(t.spans||[],ch.pos,ch.removed,ch.inserted,nv.length,nv);
    inlineApplyText(t,nv,t.spans);
    positionInlineEditor();updateInlineBar();
  };
  ta.addEventListener("compositionstart",()=>{const t=state.inline;if(t)t.composing=true;});
  ta.addEventListener("compositionend",()=>{const t=state.inline;if(!t)return;t.composing=false;applyInlineFromTa();});
  ta.addEventListener("input",e=>{
    const t=state.inline;if(!t)return;
    if((e&&e.isComposing)||t.composing)return;   // IME 조합 중에는 지연
    applyInlineFromTa();
  });
  ["keyup","mouseup","select","click","focus"].forEach(ev=>ta.addEventListener(ev,updateInlineBar));
  ["mousedown","pointerdown"].forEach(ev=>{
    const bar=$("inlineFormatBar");if(bar)bar.addEventListener(ev,e=>e.preventDefault());
  });
  const bb=$("inlineBold"),ib=$("inlineItalic"),col=$("inlineColor"),sz=$("inlineSize"),clr=$("inlineClear"),done=$("inlineDone");
  if(bb)bb.addEventListener("click",()=>applyInlinePatch({bold:true}));
  if(ib)ib.addEventListener("click",()=>applyInlinePatch({italic:true}));
  if(col)col.addEventListener("input",()=>applyInlinePatch({color:col.value}));
  if(sz)sz.addEventListener("change",()=>{if(!sz.value){return;}applyInlinePatch({size:+sz.value});sz.value="";});
  if(clr)clr.addEventListener("click",()=>{const t=state.inline;if(!t)return;t.spans=[];inlineApplyText(t,t.value,[]);updateInlineBar();toast("이 글자의 부분 서식을 초기화했습니다");});
  if(done)done.addEventListener("click",()=>closeInlineEditor(true));
  ta.addEventListener("keydown",e=>{
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();closeInlineEditor(true);return;}
    if(e.isComposing)return;
    // Enter 는 줄바꿈으로 자연스럽게 동작 (브로드캐스트 TAKE 단축키는 입력칸에서 동작하지 않음)
  },true);
  document.addEventListener("mousedown",e=>{
    if(!state.inline)return;
    if(ed.contains(e.target))return;
    if(e.target.closest&&e.target.closest("#inlineFormatBar"))return;
    closeInlineEditor(true);
  },true);
  window.addEventListener("resize",()=>{if(state.inline)positionInlineEditor();});
}
/* ---- 선택 구간 부분 서식 (하단 세부 설정 입력칸에서 드래그 선택 후 B·I·색) ---- */
const RICH_FIELDS={nTitle:["news","nTitle"],fText:["fun","fText"],tTitle:["thumb","tTitle"]};
function richSelectionInActive(){
  const ae=document.activeElement;
  if(!ae||(ae.tagName!=="TEXTAREA"&&ae.tagName!=="INPUT"))return null;
  if(typeof ae.selectionStart!=="number")return null;
  const a=ae.selectionStart,b=ae.selectionEnd;
  if(!(b>a))return null;
  if(RICH_FIELDS[ae.id])return {type:RICH_FIELDS[ae.id][0],field:RICH_FIELDS[ae.id][1],input:ae,start:a,end:b,text:ae.value};
  const m=/^([nft])ElText$/.exec(ae.id||"");
  if(m){
    const type=m[1]==="f"?"fun":m[1]==="t"?"thumb":"news";
    const el=selectedDesignElement(type);
    if(el&&(el.kind==="text"||el.kind==="sticker"))return {element:el,type,input:ae,start:a,end:b,text:ae.value};
  }
  return null;
}
function applySpanToSelection(patch){
  const sel=richSelectionInActive();
  if(!sel)return false;
  if(sel.element){
    const el=sel.element;
    el.spans=applySpanStyle(el.spans||[],sel.start,sel.end,patch,Math.max(0,(el.text||"").length),String(el.text||""));
    if(designScene(sel.type))persistScenes();
    redrawForType(sel.type);
    if(typeof syncElementInspector==="function")syncElementInspector(sel.type);
    toast("선택한 글자("+(sel.end-sel.start)+"자)에 부분 서식을 적용했습니다");
    return true;
  }
  const cur=getFieldSpans(sel.type,sel.field);
  const next=applySpanStyle(cur,sel.start,sel.end,patch,sel.input.value.length,sel.input.value);
  setFieldSpans(sel.type,sel.field,next);
  redrawForType(sel.type);
  if(typeof scheduleThumbRefresh==="function")scheduleThumbRefresh();
  toast("선택한 글자("+(sel.end-sel.start)+"자)에만 부분 서식 적용 — 나머지 글자는 그대로");
  return true;
}
function wireRichPanel(){
  const FORMAT_IDS="#btnNewsBold,#btnFunBold,#btnThumbBold,#btnNewsItalic,#btnFunItalic,#btnThumbItalic,#btnNewsSpanColor,#btnFunSpanColor,#btnThumbSpanColor";
  window.addEventListener("mousedown",e=>{
    if(!e.target.closest)return;
    const tgt=e.target.closest(FORMAT_IDS);
    if(tgt&&richSelectionInActive())e.preventDefault();
  },true);
  window.addEventListener("click",e=>{
    if(!e.target.closest)return;
    const tgt=e.target.closest(FORMAT_IDS);
    if(!tgt)return;
    const sel=richSelectionInActive();
    if(!sel)return;
    const id=tgt.id;
    const type=id.includes("News")?"news":id.includes("Fun")?"fun":"thumb";
    if(sel.type!==type)return;
    if(id.endsWith("SpanColor")){
      const col=($((type==="news"?"n":type==="fun"?"f":"t")+"SpanColor")||{}).value||"#ffe600";
      applySpanToSelection({color:col});
    }else{
      const isBold=id.endsWith("Bold");
      if(sel.element){
        const el=sel.element;
        const st=spanStyleAt(el.spans||[],sel.start);
        const key=isBold?"bold":"italic";
        const cur=st[key]==null?!!el[key]:!!st[key];
        applySpanToSelection({[key]:!cur});
      }else{
        const cur=getFieldSpans(sel.type,sel.field);
        const st=spanStyleAt(cur,sel.start);
        const key=isBold?"bold":"italic";
        const glob=$(({news:"nBold",fun:"fBold",thumb:"tBold"}[type])&&({news:"nBold",fun:"fBold",thumb:"tBold"}[type]));
        const base=!!(glob&&glob.checked);
        const eff=st[key]==null?base:!!st[key];
        applySpanToSelection({[key]:!eff});
      }
    }
    e.preventDefault();e.stopPropagation();
  },true);
}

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
function aiIsActive(){return !!(state.ai&&state.ai.configured&&state.ai.provider!=="rules");}
function aiProviderText(){return aiIsActive()?((state.ai.providerLabel||state.ai.provider)+(state.ai.model?" · "+state.ai.model:"")):"규칙 기반 (AI 미연결)";}
function updateAiBadges(){
  const txt=aiProviderText();
  for(const id of ["aiCgProviderBadge","preflightProviderBadge"]){const el=$(id);if(el)el.textContent=txt;}
}
function fillAiSettingsUI(keepSelection){
  const sel=$("aiProvider");if(!sel)return;
  if(!keepSelection&&sel.value!==(state.ai.provider||"rules"))sel.value=state.ai.provider||"rules";
  const cur=sel.value||"rules";
  const defs=AI_DEFAULTS[cur]||AI_DEFAULTS.rules;
  const ep=$("aiEndpoint"),md=$("aiModel"),key=$("aiKey"),hint=$("aiStatusHint");
  const same=cur===state.ai.provider;
  if(ep){ep.value=(same&&state.ai.endpoint)||defs.endpoint||"";ep.placeholder=defs.endpoint||"";ep.disabled=cur==="rules";}
  if(md){md.value=(same&&state.ai.model)||defs.model||"";md.placeholder=defs.model||"";md.disabled=cur==="rules";}
  if(key){key.value="";key.placeholder=state.ai.hasKey?"저장된 키 있음 — 바꿀 때만 입력":"API 키 (OpenAI 호환·Gemini에 필요)";key.disabled=cur==="rules";}
  if(hint)hint.textContent=cur==="rules"?"규칙 기반 모드 — AI 연결 없이 기사 분배와 송출 전 검수가 바로 동작합니다.":
    "저장됨: "+(state.ai.providerLabel||cur)+" · "+(state.ai.model||defs.model)+" · "+(state.ai.endpoint||defs.endpoint)+" · "+(state.ai.hasKey?"API 키 저장됨(화면에 표시 안 함)":"API 키 없음");
  updateAiBadges();
}
async function refreshAiStatus(){
  try{
    const r=await fetch("/api/ai/status");const d=await r.json();
    const a=d&&d.assistant;
    if(a){
      state.ai=Object.assign({},state.ai,{provider:a.provider||"rules",providerLabel:a.providerLabel||"",
        endpoint:a.endpoint||"",model:a.model||"",hasKey:!!a.hasKey,configured:!!a.configured,providers:a.providers||[]});
      fillAiSettingsUI();
    }
  }catch(e){}
  updateAiBadges();
  return state.ai;
}
function onAiProviderChange(){
  const sel=$("aiProvider");if(!sel)return;
  const defs=AI_DEFAULTS[sel.value]||AI_DEFAULTS.rules;
  const ep=$("aiEndpoint"),md=$("aiModel");
  if(ep){ep.value=defs.endpoint||"";ep.placeholder=defs.endpoint||"";}
  if(md){md.value=defs.model||"";md.placeholder=defs.model||"";}
  if(sel.value==="rules"){const k=$("aiKey");if(k){k.value="";k.placeholder="규칙 기반 모드에서는 키가 필요 없습니다";}}
  fillAiSettingsUI(true);
}
async function saveAiSettings(clearKeyExtra){
  const provider=($("aiProvider")&&$("aiProvider").value)||"rules";
  const body={provider,endpoint:($("aiEndpoint")&&$("aiEndpoint").value)||"",model:($("aiModel")&&$("aiModel").value)||""};
  const kv=$("aiKey")&&$("aiKey").value;
  if(kv&&kv.trim())body.apiKey=kv.trim();
  if(clearKeyExtra)body.clearKey=true;
  try{
    const r=await fetch("/api/ai/config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const d=await r.json();
    if(!d.ok){toast("AI 설정 저장 실패: "+(d.message||""));return false;}
    if(d.assistant)state.ai=Object.assign({},state.ai,d.assistant);
    fillAiSettingsUI();updateAiBadges();
    toast("AI 설정 저장 — "+aiProviderText());
    return true;
  }catch(err){toast("AI 설정 저장 실패: "+err.message);return false;}
}
async function testAiConnection(){
  const hint=$("aiTestHint");
  if(hint)hint.textContent="연결 확인 중…";
  const body={provider:($("aiProvider")&&$("aiProvider").value)||"rules",endpoint:($("aiEndpoint")&&$("aiEndpoint").value)||"",
    model:($("aiModel")&&$("aiModel").value)||""};
  const kv=$("aiKey")&&$("aiKey").value;if(kv&&kv.trim())body.apiKey=kv.trim();
  try{
    const r=await fetch("/api/ai/test",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const d=await r.json();
    if(hint)hint.textContent=(d.ok?"✅ ":"❌ ")+(d.message||"")+(d.latency_ms!=null?" · "+d.latency_ms+"ms":"");
    toast((d.ok?"AI 연결 확인 OK — ":"AI 연결 확인 실패 — ")+(d.message||""));
    return d;
  }catch(err){if(hint)hint.textContent="❌ 연결 확인 실패: "+err.message;return {ok:false,message:err.message};}
}
async function aiChat(messages){
  const r=await fetch("/api/ai/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages})});
  const d=await r.json();
  if(!d||!d.ok)throw new Error((d&&d.error)||"AI 호출 실패");
  return d.text;
}
const AI_ARTICLE_SAMPLE="울산시, 신형 전기버스 100대 도입\n울산시는 오는 3월부터 신형 전기버스 100대를 도입한다. 김철수 울산시장은 10일 기자회견을 열고 3천억 원을 투입하겠다고 밝혔다. 시는 2027년까지 충전소 20곳을 설치할 계획이다.";
state.aiCg={plan:null,sourceText:""};
function aiCgPromptMessages(text){
  return [{role:"system",content:"너는 한국 지역방송 뉴스 자막 CG 편집자다. 기사 원고를 방송용 자막 장면으로 분배한다. 반드시 아래 JSON 형식만 출력한다: {\"scenes\":[{\"shape\":\"lower|breaking|name|sync|info\",\"label\":\"\",\"title\":\"\",\"name\":\"\",\"role\":\"\"}]}. lower=하단 제목바(짧은 제목, 줄바꿈으로 최대 2줄), breaking=속보 바, name=이름자막(name·role), sync=핵심 싱크자막(여러 장 가능, 1장에 최대 2줄·40자 내외, 발언자 이름·직함이 원고에 있으면 name·role에도 반드시 채움), info=숫자·일정 정보 박스(title에 '• ' 줄바꿈). 원고에 없는 사실을 지어내지 말고 과장·비속어를 쓰지 않는다."},
    {role:"user",content:"다음 기사 원고를 방송 자막 CG로 분배해 JSON으로만 답하라:\n\n"+text}];
}
async function generateAiCgPlan(text){
  const src=String(text||"").trim();
  if(!src)return {mode:"rules",items:[],note:"기사 원고를 입력하세요"};
  const tagged=parseTaggedArticleCg(src);
  if(tagged.tagged&&tagged.items.length)return articleToCgPlan(src,null);   // 태그는 AI 없이 정확히
  if(aiIsActive()){
    try{
      const raw=await aiChat(aiCgPromptMessages(src));
      return articleToCgPlan(src,raw);
    }catch(err){
      const plan=articleToCgPlan(src,null);
      plan.mode="rules-fallback";plan.note="AI 호출 실패("+err.message+") — 규칙 파서로 대체했습니다";
      return plan;
    }
  }
  return articleToCgPlan(src,null);
}
function aiCgItemLabel(it){
  const map={lower:"하단 제목바",breaking:"속보 바",name:"이름자막",sync:"싱크자막",info:"정보 박스"};
  return map[it.shape]||it.shape;
}
function renderAiCgPreview(plan,note){
  const box=$("aiCgPreview"),st=$("aiCgStatus"),add=$("btnAiCgAdd");if(!box)return;
  box.innerHTML="";
  state.aiCg.plan=plan||null;
  if(st)st.textContent=note||"";
  const items=(plan&&plan.items)||[];
  if(!items.length){
    const e=document.createElement("div");e.className="ai-empty";
    e.textContent="분배된 자막이 없습니다 — 기사 원고를 입력하고 [✨ 분배 미리보기]를 누르세요.";
    box.appendChild(e);
  }
  items.forEach((it,i)=>{
    const d=document.createElement("div");d.className="ai-item";
    const h=document.createElement("div");h.className="ai-head";
    const num=document.createElement("span");num.textContent="+"+(i+1);
    const lb=document.createElement("span");lb.className="ai-tag";lb.textContent=aiCgItemLabel(it);
    const src=document.createElement("span");src.style.cssText="font-size:10.5px;color:#93a6bd;font-weight:700";
    src.textContent=it.source==="ai"?"AI":(it.source==="rules"?"규칙":"태그");
    h.append(num,lb,src);
    const body=document.createElement("div");body.className="ai-body";
    const label=String(it.label||"").trim();
    const bodyText=it.shape==="name"?((it.name||"")+(it.role?" · "+it.role:""))
      :((it.shape==="sync"&&it.name?"["+it.name+(it.role?" · "+it.role:"")+"] ":"")+String(it.title||""));
    body.textContent=(label&&it.shape!=="name"?"["+label+"] ":"")+(bodyText||"(빈 내용)");
    const meta=document.createElement("div");meta.className="ai-meta";meta.textContent="모양: "+it.shape+(label?" · 라벨: "+label:"");
    d.append(h,body,meta);box.appendChild(d);
  });
  if(add)add.disabled=!items.length;
  return items;
}
async function aiCgPreviewRun(){
  const inp=$("aiArticleInput"),st=$("aiCgStatus");const text=inp?inp.value:"";
  if(!String(text||"").trim()){toast("기사 원고를 입력하거나 .txt 파일을 올리세요");return null;}
  if(st)st.textContent="분배 중… "+(aiIsActive()?"("+aiProviderText()+")":"(규칙 파서)");
  const plan=await generateAiCgPlan(text);
  state.aiCg.sourceText=text;
  renderAiCgPreview(plan,plan.note);
  return plan;
}
function buildNewsSceneFromCgItem(it){
  const shape=["lower","breaking","name","sync","info"].includes(it.shape)?it.shape:"lower";
  const tpl=NEWS_TEMPLATES.find(t=>t.id===shape)||NEWS_TEMPLATES[0];
  const fields=Object.assign({},NEWS_DEFAULTS,{
    nShape:shape,nLabel:(it.label||tpl.label||""),nTitle:String(it.title||""),
    nSub:it.sub||"",nName:it.name||"",nRole:it.role||"",
    nAccent:tpl.accent,nFill:tpl.fill||"#0d2658",nFont:tpl.font||"Pretendard",nSize:"64",
    nTrans:true,nPhoto:false,nBold:false,nItalic:false,nLine:"#101c30",nStroke:"0",nShadow:false,nSpacing:"0",nAlign:"left"
  });
  if(shape==="breaking")fields.nLabel=it.label||"속보";
  if(shape==="name")fields.nTitle="";
  return {id:newSceneId(),type:"news",tpl:shape,fields,elements:[]};
}
function addAiCgPlanToScenes(plan){
  const items=(plan&&plan.items)||[];
  if(!items.length){toast("목록에 추가할 자막이 없습니다");return 0;}
  const room=Math.max(0,SCENE_MAX-state.scenes.length);
  if(room<=0){toast("장면을 더 추가할 수 없습니다 (최대 "+SCENE_MAX+"장)");return 0;}
  const use=items.slice(0,room);
  const firstIdx=state.scenes.length;
  for(const it of use)state.scenes.push(buildNewsSceneFromCgItem(it));
  ensureSceneIds(state.scenes);
  state.editingScene=-1;state.quickLoaded=-1;
  state.prodEditing={index:firstIdx,type:"news"};
  setCgCursor(firstIdx);setCgPreview(firstIdx);
  applyScene(state.scenes[firstIdx]);
  if(typeof sceneThumbCache!=="undefined"&&sceneThumbCache)sceneThumbCache.clear();
  try{drawNews();}catch(e){}
  persistScenes();renderScenes();renderProdLists();drawCgPvw(true);
  if(typeof updateAttrPanel==="function")updateAttrPanel();
  toast("🤖 AI 기사→CG "+use.length+"장을 방송송출 목록 "+(firstIdx+1)+"번부터 추가했습니다 — 방송송출 탭에서 확인하세요");
  return use.length;
}
function openAiCgModal(){
  const m=$("aiCgModal");if(!m)return;
  m.hidden=false;updateAiBadges();
  if(!state.aiCg.plan)renderAiCgPreview(null,"");
  setTimeout(()=>{try{const ta=$("aiArticleInput");if(ta)ta.focus();}catch(e){}},30);
}
function closeAiCgModal(){const m=$("aiCgModal");if(m)m.hidden=true;}
function wireAiCgUI(){
  const b=(id,fn)=>{const el=$(id);if(el&&!el.dataset.wired){el.dataset.wired="1";el.addEventListener("click",fn);}};
  b("btnAiCg",openAiCgModal);
  b("btnAiCgCancel",closeAiCgModal);
  b("btnAiCgGenerate",()=>aiCgPreviewRun());
  b("btnAiCgAdd",()=>{const n=addAiCgPlanToScenes(state.aiCg.plan);if(n)closeAiCgModal();});
  b("btnAiArticleSample",()=>{const ta=$("aiArticleInput");if(ta)ta.value=AI_ARTICLE_SAMPLE;});
  const fi=$("aiArticleFile");
  if(fi&&!fi.dataset.wired){fi.dataset.wired="1";fi.addEventListener("change",async e=>{
    const f=e.target.files[0];e.target.value="";if(!f)return;
    try{const t=await f.text();$("aiArticleInput").value=t;toast("기사 파일을 불러왔습니다: "+f.name+" ("+t.length+"자)");}
    catch(err){toast("파일을 읽지 못했습니다: "+err.message);}
  });}
  const m=$("aiCgModal");
  if(m&&!m.dataset.wired){m.dataset.wired="1";m.addEventListener("click",e=>{if(e.target===m)closeAiCgModal();});}
}
function wireAiUI(){
  const sel=$("aiProvider");if(sel&&!sel.dataset.wired){sel.dataset.wired="1";sel.addEventListener("change",onAiProviderChange);}
  const b=(id,fn)=>{const el=$(id);if(el&&!el.dataset.wired){el.dataset.wired="1";el.addEventListener("click",fn);}};
  b("btnAiSave",()=>saveAiSettings(false));
  b("btnAiTest",()=>testAiConnection());
  b("btnAiClearKey",async()=>{
    if(await appModalConfirm({title:"API 키 삭제",message:"저장된 AI API 키를 삭제할까요?",okText:"삭제",danger:true}))await saveAiSettings(true);
  });
  wireAiCgUI();
  refreshAiStatus();
}

/* ---- AI 송출 전 검수 ---- */
state.preflight={findings:[],ranAt:0,mode:"",note:"",ruleCount:0,aiCount:0};
function preflightPromptMessages(scenes){
  const lines=scenes.map((s,i)=>`[${i}] ${sceneTitle(s)} :: `+preflightSceneTexts(s).map(t=>t.text.replace(/\n/g," / ")).join(" | ")).join("\n");
  return [{role:"system",content:"너는 한국 지역방송 뉴스 CG 송출 전 검수자다. 각 장면 텍스트의 오탈자·맞춤법·띄어쓰기·날짜/요일 불일치·단위 표기·방송 부적합/금지어·중복 문장을 찾아라. 반드시 JSON만 출력: {\"findings\":[{\"sceneIndex\":0,\"category\":\"맞춤법\",\"severity\":\"warn\",\"message\":\"...\",\"suggestion\":\"...\"}]}. 문제가 없으면 findings를 빈 배열로 둔다."},
    {role:"user",content:"장면 목록 (sceneIndex 는 대괄호 번호):\n"+lines}];
}
async function runPreflight(){
  const scenes=state.scenes||[];
  const status=$("aiPreflightStatus");
  if(status)status.textContent="검수 중…";
  const ruleF=preflightRulesCheck(scenes,{now:Date.now()});
  let aiF=[],note="";
  if(aiIsActive()&&scenes.length){
    if(status)status.textContent="검수 중… (규칙 + "+aiProviderText()+")";
    try{
      const raw=await aiChat(preflightPromptMessages(scenes));
      const parsed=parseAiPreflightResponse(raw,scenes);
      if(parsed.ok){aiF=parsed.findings.map(f=>Object.assign({source:"ai"},f));note="규칙 "+ruleF.length+"건 + AI "+aiF.length+"건 · "+aiProviderText();}
      else note="AI 응답 해석 실패("+parsed.error+") — 규칙 검수 결과만 표시";
    }catch(err){note="AI 호출 실패("+err.message+") — 규칙 검수 결과만 표시";}
  }else{
    note="규칙 기반 검수 — 날짜/요일·단위·맞춤법·금지어·중복·개인정보 (AI 미연결에서도 즉시 동작)";
  }
  const all=mergePreflightFindings(ruleF,aiF);
  state.preflight={findings:all,ranAt:Date.now(),mode:aiF.length?"ai+rules":"rules",note,ruleCount:ruleF.length,aiCount:aiF.length};
  renderPreflightResults();
  return all;
}
function renderPreflightResults(){
  const list=$("aiPreflightList"),status=$("aiPreflightStatus"),badge=$("preflightBadge");
  const pf=state.preflight||{findings:[]};
  const all=pf.findings||[];
  if(badge){badge.hidden=!all.length;badge.textContent=all.length?String(all.length):"";}
  if(status){
    let tm="";try{tm=" · "+new Date(pf.ranAt).toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"})+" 검수";}catch(e){}
    status.textContent=(pf.note||"")+(pf.ranAt?tm:"")+" · 장면 "+state.scenes.length+"장";
  }
  if(!list)return;
  list.innerHTML="";
  if(!all.length){
    const d=document.createElement("div");d.className="pf-ok";
    d.textContent="✅ 검수 결과 문제가 발견되지 않았습니다 — 바로 송출 OK";
    list.appendChild(d);return;
  }
  for(const f of all){
    const btn=document.createElement("button");btn.type="button";btn.className="pf-item";btn.dataset.sev=f.severity||"warn";
    const sc=document.createElement("span");sc.className="pf-scene";sc.textContent=(f.sceneIndex+1)+"번";
    const cat=document.createElement("span");cat.className="pf-cat";cat.textContent=f.category||"검수";
    const wrap=document.createElement("span");wrap.style.cssText="flex:1;display:flex;flex-direction:column;min-width:0";
    const msg=document.createElement("span");msg.className="pf-msg";msg.textContent=f.message||"";
    wrap.appendChild(msg);
    if(f.suggestion){const sug=document.createElement("span");sug.className="pf-sug";sug.textContent="제안: "+f.suggestion;wrap.appendChild(sug);}
    btn.title="누르면 "+(f.sceneIndex+1)+"번 장면 편집으로 이동합니다";
    btn.append(sc,cat,wrap);
    btn.addEventListener("click",()=>gotoSceneForFix(f.sceneIndex));
    list.appendChild(btn);
  }
}
function gotoSceneForFix(i){
  if(!(i>=0&&i<state.scenes.length)){toast("해당 장면이 없습니다");return false;}
  closePreflightModal();
  editScene(i);
  const sc=state.scenes[i];
  toast("🔍 "+(i+1)+"번 장면("+(sc?sceneTitle(sc):"")+") 편집으로 이동했습니다 — 검수 항목을 고치세요");
  return true;
}
function openPreflightModal(){
  const m=$("aiPreflightModal");if(!m)return;
  m.hidden=false;updateAiBadges();
  return runPreflight();
}
function closePreflightModal(){const m=$("aiPreflightModal");if(m)m.hidden=true;}
function wirePreflightUI(){
  const b=(id,fn)=>{const el=$(id);if(el&&!el.dataset.wired){el.dataset.wired="1";el.addEventListener("click",fn);}};
  b("btnAiPreflight",()=>openPreflightModal());
  b("btnPreflightRerun",()=>runPreflight());
  b("btnPreflightClose",closePreflightModal);
  const m=$("aiPreflightModal");
  if(m&&!m.dataset.wired){m.dataset.wired="1";m.addEventListener("click",e=>{if(e.target===m)closePreflightModal();});}
}

/* =====================================================================
   12) v1.6.5 초기화 (날씨·시계 배치·커스텀 프리셋·썸네일·인라인·단축키)
   ===================================================================== */
function refreshWeatherCitySelect(){
  const citySel=$("ovWeatherCity");if(!citySel)return;
  const cfg=weatherConfig();
  const cur=citySel.value||"ulsan";
  citySel.innerHTML="";
  for(const id of cfg.cityIds){const nm=(WEATHER_CITY_LIST.find(x=>x[0]===id)||[,id])[1];const o=document.createElement("option");o.value=id;o.textContent=nm;citySel.appendChild(o);}
  citySel.value=cfg.cityIds.includes(cur)?cur:cfg.cityIds[0];
}
function wireWeatherConfigUI(){
  const box=$("weatherCityChecks");
  const cfg=weatherConfig();
  const inp=$("weatherIntervalMin"),note=$("weatherConfigNote");
  if(inp)inp.value=cfg.intervalMin;
  if(box){
    const render=()=>{
      const c=weatherConfig();
      box.innerHTML="";
      WEATHER_CITY_LIST.forEach(([id,name])=>{
        const lb=document.createElement("label");lb.className="chk wcity";
        const cb=document.createElement("input");cb.type="checkbox";cb.value=id;cb.checked=c.cityIds.includes(id);
        cb.addEventListener("change",()=>{
          const cur=weatherConfig();
          let ids=cur.cityIds.slice();
          if(cb.checked){if(!ids.includes(id))ids.push(id);}
          else ids=ids.filter(x=>x!==id);
          if(!ids.length){cb.checked=true;toast("도시는 최소 1곳 이상 선택해야 합니다");return;}
          applyWeatherConfig({intervalMin:cur.intervalMin,cityIds:ids});
        });
        lb.append(cb,document.createTextNode(" "+name));box.appendChild(lb);
      });
      if(note)note.textContent="표시 도시 "+c.cityIds.length+"곳 · "+c.intervalMin+"분마다 자동 갱신 (방송송출 날씨 레이어와 같은 설정)";
    };
    render();
    const all=$("btnWeatherAllCities"),none=$("btnWeatherDefaultCities");
    if(all)all.addEventListener("click",()=>applyWeatherConfig({intervalMin:weatherConfig().intervalMin,cityIds:WEATHER_CITY_LIST.map(x=>x[0])}));
    if(none)none.addEventListener("click",()=>applyWeatherConfig({intervalMin:weatherConfig().intervalMin,cityIds:["ulsan","busan","seoul"]}));
  }
  if(inp&&!inp.dataset.wired){
    inp.dataset.wired="1";
    inp.addEventListener("change",()=>{
      const v=Math.max(1,Math.min(180,Math.round(+inp.value||10)));inp.value=v;
      applyWeatherConfig({intervalMin:v,cityIds:weatherConfig().cityIds});
    });
  }
}
function applyWeatherConfig(patch){
  const cfg=saveWeatherConfig(patch);
  refreshWeatherCitySelect();
  armWeatherRefresh();
  const note=$("weatherConfigNote");
  if(note)note.textContent="표시 도시 "+cfg.cityIds.length+"곳 · "+cfg.intervalMin+"분마다 자동 갱신 (방송송출 날씨 레이어와 같은 설정)";
  const box=$("weatherCityChecks");
  if(box)box.querySelectorAll("input[type=checkbox]").forEach(cb=>{cb.checked=cfg.cityIds.includes(cb.value);});
  updateWeatherStatusUI();
  try{drawCgPvw(true);}catch(e){}
  toast("날씨 설정 — 도시 "+cfg.cityIds.length+"곳 · "+cfg.intervalMin+"분마다 갱신");
  return cfg;
}
function wireWeatherUI(){
  if($("ovWeatherFont")&&!$("ovWeatherFont").options.length)fillFontSelect("ovWeatherFont","Pretendard");
  const citySel=$("ovWeatherCity");
  if(citySel&&!citySel.options.length){refreshWeatherCitySelect();citySel.value=citySel.value||"ulsan";}
  const modeSel=$("ovWeatherMode");
  if(modeSel&&citySel){
    const upd=()=>{citySel.disabled=false;citySel.title=(modeSel.value==="fixed")?"고정할 도시를 고르세요":"자동 순환 중에도 기준 도시를 고릅니다";};
    modeSel.addEventListener("change",()=>{upd();saveOverlay();});
    upd();
  }
  if($("btnWeatherRefresh"))$("btnWeatherRefresh").addEventListener("click",()=>{if(typeof ensureWeatherLoaded==="function")ensureWeatherLoaded(true);});
  ["ovWeatherMode","ovWeatherCity"].forEach(id=>{const el=$(id);if(el)el.addEventListener("change",()=>{state.weather.rotIdx=0;state.weather.lastRotate=Date.now();saveOverlay();drawCgPvw(true);if(typeof updateAttrPanel==="function")updateAttrPanel();});});
  ["ovWeatherOn","ovWeatherFont","ovWeatherSize","ovWeatherColor","ovWeatherBg","ovWeatherBgAlpha","ovWeatherRadius","ovWeatherBorder","ovWeatherLayout"].forEach(id=>{
    const el=$(id);if(!el)return;
    const upd=()=>{saveOverlay();drawCgPvw(true);if(typeof updateAttrPanel==="function")updateAttrPanel();};
    el.addEventListener("input",upd);el.addEventListener("change",upd);
  });
  ["ovClockLayout","ovClockWeekday"].forEach(id=>{
    const el=$(id);if(!el)return;
    const upd=()=>{saveOverlay();if(typeof updateAttrPanel==="function")updateAttrPanel();};
    el.addEventListener("input",upd);el.addEventListener("change",upd);
  });
  // 저장된 날씨/시계 배치 복원
  const s=loadStore("photoshop-overlay",null);
  if(s){
    if(s.clockLayout&&$("ovClockLayout"))$("ovClockLayout").value=clockLayoutMode(s.clockLayout);
    if(typeof s.showWeekday==="boolean"&&$("ovClockWeekday"))$("ovClockWeekday").checked=s.showWeekday;
    if(s.dateSize!=null&&$("ovClockDateSize"))$("ovClockDateSize").value=Math.max(0,+s.dateSize||0);
    if(s.timeDx!=null&&$("ovClockTimeDx"))$("ovClockTimeDx").value=+s.timeDx||0;
    if(s.timeDy!=null&&$("ovClockTimeDy"))$("ovClockTimeDy").value=+s.timeDy||0;
    if(s.dateDx!=null&&$("ovClockDateDx"))$("ovClockDateDx").value=+s.dateDx||0;
    if(s.dateDy!=null&&$("ovClockDateDy"))$("ovClockDateDy").value=+s.dateDy||0;
    if(typeof s.weatherOn==="boolean"&&$("ovWeatherOn"))$("ovWeatherOn").checked=s.weatherOn;
    if(s.weatherMode&&$("ovWeatherMode"))$("ovWeatherMode").value=s.weatherMode;
    if(s.weatherCity&&$("ovWeatherCity"))$("ovWeatherCity").value=s.weatherCity;
    if($("ovWeatherFont")&&s.weatherFont)$("ovWeatherFont").value=s.weatherFont;
    if(s.weatherSize!=null&&$("ovWeatherSize"))$("ovWeatherSize").value=s.weatherSize;
    if(s.weatherColor&&$("ovWeatherColor"))$("ovWeatherColor").value=s.weatherColor;
    if(s.weatherBg&&$("ovWeatherBg"))$("ovWeatherBg").value=s.weatherBg;
    if(s.weatherBgAlpha!=null&&$("ovWeatherBgAlpha"))$("ovWeatherBgAlpha").value=Math.round(s.weatherBgAlpha*100);
    if(s.weatherRadius!=null&&$("ovWeatherRadius"))$("ovWeatherRadius").value=s.weatherRadius;
    if(typeof s.weatherBorder==="boolean"&&$("ovWeatherBorder"))$("ovWeatherBorder").checked=s.weatherBorder;
    if(s.weatherLayout&&$("ovWeatherLayout"))$("ovWeatherLayout").value=weatherLayoutMode(s.weatherLayout);
  }
  /* v1.6.14: 로고 날씨 배치·도시 순환 간격 · 시계/날씨 박스 X/Y/W/H 숫자 입력 */
  if($("lgWeatherLayout")){
    $("lgWeatherLayout").value=state.logoStyle.weatherLayout==="oneline"?"oneline":"ubc2col";
    $("lgWeatherLayout").addEventListener("change",()=>{state.logoStyle.weatherLayout=$("lgWeatherLayout").value==="oneline"?"oneline":"ubc2col";logoStyleSave();try{drawLogoStage();}catch(e){}});
  }
  if($("ovWeatherRotateSec")){
    $("ovWeatherRotateSec").value=state.logoStyle.weatherRotateSec;
    $("ovWeatherRotateSec").addEventListener("change",()=>{state.logoStyle.weatherRotateSec=Math.max(1,Math.min(60,Math.round(+$("ovWeatherRotateSec").value||4)));$("ovWeatherRotateSec").value=state.logoStyle.weatherRotateSec;logoStyleSave();state.weather.rotTick=null;toast("날씨 도시 순환 간격 — "+state.logoStyle.weatherRotateSec+"초");});
  }
  const bindRect=(kind,prefix)=>{
    ["X","Y","W","H"].forEach(k=>{
      const id=prefix+k,el=$(id);if(!el)return;
      el.addEventListener("change",()=>{
        const cur=getOverlayRect(kind,1920,1080),r=Object.assign({},cur);
        r[k.toLowerCase()]=Math.round(+el.value||0);
        r.w=Math.max(kind==="clock"?140:180,r.w);r.h=Math.max(56,r.h);
        setOverlayRect(kind,r);saveOverlay();syncLogoOverlayRectInputs();
      });
    });
  };
  bindRect("clock","ovClock");bindRect("weather","ovWeather");
  weatherCacheLoad();
  updateOverlayDataStatusUI();
  armWeatherRefresh();
  wireWeatherConfigUI();
  fetchWeather(false,false);
  syncLayerButtons();
  syncLogoOverlayRectInputs();
}
function initV165UI(){
  wireWeatherUI();
  wireLogoUI();
  wireCustomShapes();
  if(typeof wireVisionUI==="function")wireVisionUI();
  wireThumbUI();
  wireInlineEditor();
  wireRichPanel();
  wireAiUI();
  wirePreflightUI();
  updateOverlayDataStatusUI();
  if($("btnSendToThumb"))$("btnSendToThumb").addEventListener("click",()=>sendCutTo("thumb"));
  const cover=$("tCoverPlay");
  // 키보드: 브로드캐스트 스크롤 재생 단축키(선택) 없음 — 버튼 사용
  try{renderProdLists();}catch(e){}
  updateShortcutLabels();
  drawThumb();renderThumbElList();
}
try{initV165UI();}catch(err){console.error("initV165UI",err);}


function drawAll(){drawCut();drawPass();drawNews();drawFun();drawThumb();if(typeof drawScrollPreview==="function")drawScrollPreview();}
drawAll();
renderScenes();
try{initTornadoUI();}catch(err){console.error("initTornadoUI",err);}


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

/* =====================================================================
   v1.6.4: 자막 디자인 도구(요소 추가·속성 편집) · 세이프가드 · 시계 디자인 ·
           우클릭 메뉴 · 클립보드 복사/붙여넣기
   ===================================================================== */
function activePage(){const el=document.querySelector(".page.on");return el?el.id.replace("page-",""):"";}
let thumbRefreshTimer=null;
function scheduleThumbRefresh(){
  clearTimeout(thumbRefreshTimer);
  thumbRefreshTimer=setTimeout(()=>{
    try{if(typeof renderScenes==="function")renderScenes();}catch(e){}
    try{if(typeof renderProdLists==="function")renderProdLists();}catch(e){}
  },260);
}
function elPrefix(type){return type==="fun"?"f":type==="thumb"?"t":"n";}
function inspectorEl(type,suffix){return $(elPrefix(type)+suffix);}
function selectedDesignElement(type){
  const els=currentElements(type);
  if(!state.selEl)return null;
  return els.find(e=>e&&e.id===state.selEl)||null;
}
const EL_INSPECT_FIELDS=[["Text","text"],["Font","font"],["Size","size"],["Color","color"],["Bg","bg"],
  ["BgAlpha","bgAlpha"],["Opacity","opacity"],["Radius","radius"],["BorderColor","borderColor"],["BorderW","borderW"],
  ["Align","align"],["X","x"],["Y","y"],["W","w"],["H","h"]];
function syncElementInspector(type){
  if(type!=="news"&&type!=="fun"&&type!=="thumb")return;
  const p=elPrefix(type);
  const el=selectedDesignElement(type);
  const info=$(p+"ElSelInfo");
  const allIds=["Text","Font","Size","Color","Bg","BgAlpha","Opacity","Radius","BorderColor","BorderW","Align","X","Y","W","H","Bold","Italic","Shadow","Front","Back","Dup","Del","Rotate","OutlineColor","OutlineW","DoubleShadow"];
  allIds.forEach(sfx=>{const c=$(p+"El"+sfx);if(c)c.disabled=!el;});
  if(info)info.textContent=el?((el.kind==="text"?"텍스트":el.kind==="rect"?"도형":el.kind==="sticker"?"스티커":"이미지")+" 요소 선택됨"):"선택 없음";
  if(!el)return;
  const isText=el.kind==="text";
  const txt=$(p+"ElText");if(txt){txt.disabled=!isText;if(document.activeElement!==txt)txt.value=el.text||"";}
  const fontSel=$(p+"ElFont");if(fontSel)fontSel.disabled=el.kind==="rect";
  const alignSel=$(p+"ElAlign");if(alignSel)alignSel.disabled=!isText;
  const rotIn=$(p+"ElRotate");if(rotIn&&document.activeElement!==rotIn)rotIn.value=Math.round(+el.rotate||0);
  const oc=$(p+"ElOutlineColor");if(oc&&document.activeElement!==oc)oc.value=el.outlineColor||"#ffffff";
  const ow=$(p+"ElOutlineW");if(ow&&document.activeElement!==ow)ow.value=Math.round(+el.outlineW||0);
  const ds=$(p+"ElDoubleShadow");if(ds)ds.classList.toggle("on",!!el.doubleShadow);
  const hl=$(p+"ElHighlight");if(hl&&document.activeElement!==hl)hl.value=el.highlight||"#ffe600";
  const setv=(sfx,v)=>{const c=$(p+"El"+sfx);if(!c||document.activeElement===c)return;if(c.type==="checkbox")c.checked=!!v;else c.value=v;};
  if(fontSel)setv("Font",el.font||"Pretendard");
  setv("Size",Math.round(+el.size||72));setv("Color",el.color||"#ffffff");setv("Bg",el.bg||"#0d2658");
  setv("BgAlpha",Math.round((el.bgAlpha==null?1:+el.bgAlpha)*100));
  setv("Opacity",Math.round((el.opacity==null?1:+el.opacity)*100));
  setv("Radius",Math.round(+el.radius||0));setv("BorderColor",el.borderColor||"#ffffff");setv("BorderW",Math.round(+el.borderW||0));
  setv("Align",el.align||"left");setv("X",Math.round(+el.x||0));setv("Y",Math.round(+el.y||0));
  setv("W",Math.round(+el.w||0));setv("H",Math.round(+el.h||0));
  const lbl=$(p+"ElBgAlphaVal");if(lbl)lbl.textContent=Math.round((el.bgAlpha==null?1:+el.bgAlpha)*100)+"%";
  const olb=$(p+"ElOpacityVal");if(olb)olb.textContent=Math.round((el.opacity==null?1:+el.opacity)*100)+"%";
  ["Bold","Italic","Shadow"].forEach(k=>{const b=$(p+"El"+k);if(b)b.classList.toggle("on",!!el[k.toLowerCase()]);});
}
function applyElChange(type,field,value){
  const el=selectedDesignElement(type);if(!el)return;
  let v=value;
  if(field==="bgAlpha"||field==="opacity")v=Math.max(0,Math.min(1,(+value||0)/100));
  else if(["size","radius","borderW","x","y","w","h"].includes(field))v=+value||0;
  if(field==="w")v=Math.max(8,v);
  if(field==="h")v=Math.max(8,v);
  if(field==="size")v=Math.max(8,Math.min(400,v));
  el[field]=v;
  if(designScene(type))persistScenes();
  syncElementInspector(type);
  if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  scheduleThumbRefresh();
}
function addDesignElement(type,kind,opts){
  const els=currentElements(type);
  const el=defaultElement(kind);
  if(opts)Object.assign(el,opts);
  const off=(els.length%6)*26;
  el.x=Math.round(Math.max(0,Math.min(1920-el.w,el.x+off)));
  el.y=Math.round(Math.max(0,Math.min(1080-el.h,el.y+off)));
  els.push(el);
  state.selEl=el.id;
  if(designScene(type))persistScenes();
  syncElementInspector(type);
  if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  scheduleThumbRefresh();
  return el;
}
function loadImageEl(url){return new Promise((res,rej)=>{const im=new Image();im.onload=()=>res(im);im.onerror=rej;im.src=url;});}
function addImageElementFromFile(type,file){
  if(!file)return;
  const r=new FileReader();
  r.onload=async()=>{
    const url=r.result;
    let w=600,h=340;
    try{const im=await loadImageEl(url);const k=Math.min(1100/im.naturalWidth,780/im.naturalHeight,1.2);w=Math.round(im.naturalWidth*k);h=Math.round(im.naturalHeight*k);}catch(e){}
    const el=addDesignElement(type,"image",{imgSrc:url,w,h,x:960-w/2,y:540-h/2});
    if(el)toast("이미지 요소를 추가했습니다 — 끌어서 위치, 모서리 핸들로 크기 조절");
  };
  r.readAsDataURL(file);
}
function moveElementLayer(type,dir){
  const els=currentElements(type);
  const i=els.findIndex(e=>e&&e.id===state.selEl);
  if(i<0)return;
  const el=els.splice(i,1)[0];
  if(dir>0)els.push(el);else els.unshift(el);
  if(designScene(type))persistScenes();
  syncElementInspector(type);
  if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  scheduleThumbRefresh();
  toast(dir>0?"요소를 맨 앞으로 보냈습니다":"요소를 맨 뒤로 보냈습니다");
}
function duplicateSelectedElement(type){
  const el=selectedDesignElement(type);if(!el)return;
  const els=currentElements(type);
  const copy=JSON.parse(JSON.stringify(el));copy.id=newElementId();
  copy.x=Math.round((+copy.x||0)+32);copy.y=Math.round((+copy.y||0)+32);
  els.push(copy);state.selEl=copy.id;
  if(designScene(type))persistScenes();
  syncElementInspector(type);
  if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  scheduleThumbRefresh();
  toast("요소를 복제했습니다");
}
function deleteSelectedElement(type){
  const els=currentElements(type);
  const i=els.findIndex(e=>e&&e.id===state.selEl);
  if(i<0)return;
  els.splice(i,1);state.selEl=null;
  if(designScene(type))persistScenes();
  syncElementInspector(type);
  if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  scheduleThumbRefresh();
  toast("요소를 삭제했습니다");
}
function sanitizeElements(raw){
  if(!Array.isArray(raw))return [];
  const out=[];
  for(const e of raw.slice(0,80)){
    if(!e||typeof e!=="object")continue;
    const kind=["text","rect","image","sticker"].includes(e.kind)?e.kind:null;
    if(!kind)continue;
    const num=(v,d,lo,hi)=>{const n=+v;return isFinite(n)?Math.max(lo,Math.min(hi,n)):d;};
    const str=(v,d,mx)=>typeof v==="string"?v.slice(0,mx):d;
    out.push({
      id:(typeof e.id==="string"&&e.id&&e.id.length<=80)?e.id:newElementId(),kind,
      x:num(e.x,560,-2000,3000),y:num(e.y,540,-2000,3000),w:num(e.w,400,4,4000),h:num(e.h,100,4,4000),
      text:str(e.text,"",4000),font:str(e.font,"Pretendard",60),size:num(e.size,72,8,400),
      bold:!!e.bold,italic:!!e.italic,shadow:!!e.shadow,
      color:str(e.color,"#ffffff",20),bg:str(e.bg,"#0d2658",20),bgAlpha:num(e.bgAlpha,1,0,1),
      radius:num(e.radius,16,0,500),borderColor:str(e.borderColor,"#ffffff",20),borderW:num(e.borderW,0,0,100),
      align:["left","center","right"].includes(e.align)?e.align:"left",opacity:num(e.opacity,1,0,1),
      spacing:num(e.spacing,0,-10,50),
      rotate:num(e.rotate,0,-45,45),
      outlineColor:str(e.outlineColor,"#ffffff",20),outlineW:num(e.outlineW,0,0,80),
      doubleShadow:!!e.doubleShadow,highlight:str(e.highlight,"",20),
      sticker:["badge","arrow","circle","box",""].includes(e.sticker)?e.sticker:"",
      spans:(typeof normalizeSpans==="function"&&Array.isArray(e.spans))?normalizeSpans(e.spans,8000):[],
      imgSrc:(typeof e.imgSrc==="string"&&e.imgSrc.length<8*1024*1024)?e.imgSrc:""
    });
  }
  return out;
}
/* ---------- 누끼 이미지 → 이미지 요소 / 클립보드 ---------- */
function canvasToDataUrl(src){
  if(!src)return "";
  const c=mkCanvas(Math.max(1,src.width),Math.max(1,src.height));
  c.getContext("2d").drawImage(src,0,0);
  return c.toDataURL("image/png");
}
function ensureDesignScene(type){
  type=type==="fun"?"fun":"news";
  let sc=designScene(type);
  if(sc)return sc;
  if(state.scenes.length>=SCENE_MAX)return null;
  let fields;
  if(type==="news")fields=Object.assign({},NEWS_DEFAULTS,{nLabel:$("nLabel")?$("nLabel").value:"",nTitle:$("nTitle")?$("nTitle").value:"",nSub:$("nSub")?$("nSub").value:"",nName:$("nName")?$("nName").value:"",nRole:$("nRole")?$("nRole").value:""});
  else fields=Object.assign({},FUN_DEFAULTS,{fText:$("fText")?$("fText").value:""});
  const scene={id:newSceneId(),type,tpl:type==="news"?(state.newsTpl||"lower"):(state.funTpl||"runningman"),fields,elements:[]};
  state.scenes.push(scene);ensureSceneIds(state.scenes);
  const i=state.scenes.length-1;
  state.editingScene=-1;state.quickLoaded=-1;state.prodEditing={index:i,type};
  state.selEl=null;
  persistScenes();
  return scene;
}
function addImageElementToType(type,dataUrl,announce){
  type=type==="fun"?"fun":"news";
  return new Promise(async resolve=>{
    const scene=ensureDesignScene(type);
    if(!scene){toast("페이지를 더 추가할 수 없습니다");resolve(null);return;}
    let w=720,h=420;
    try{const im=await loadImageEl(dataUrl);const k=Math.min(1100/im.naturalWidth,780/im.naturalHeight,1.2);w=Math.round(im.naturalWidth*k);h=Math.round(im.naturalHeight*k);}catch(e){}
    const el=defaultElement("image");
    Object.assign(el,{imgSrc:dataUrl,w,h,x:Math.round(960-w/2),y:Math.round(540-h/2),bgAlpha:0,radius:0});
    sceneEls(scene).push(el);
    state.selEl=el.id;
    persistScenes();
    syncElementInspector(type);
    if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
    if(typeof drawCgPvw==="function")drawCgPvw(true);
    scheduleThumbRefresh();
    if(announce!==false)toast("이미지를 "+(type==="fun"?"예능자막":"뉴스자막")+" 페이지에 이미지 레이어로 추가했습니다 — 끌어서 위치, 모서리로 크기 조절");
    resolve(el);
  });
}
function pasteElementCopy(type){
  if(!state.clipEl){toast("복사한 요소가 없습니다");return;}
  const scene=ensureDesignScene(type);if(!scene)return;
  const el=JSON.parse(JSON.stringify(state.clipEl));
  el.id=newElementId();
  el.x=Math.round((+el.x||0)+36);el.y=Math.round((+el.y||0)+36);
  sceneEls(scene).push(el);state.selEl=el.id;persistScenes();
  syncElementInspector(type);
  if(typeof redrawForType==="function")redrawForType(type);else if(type==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  scheduleThumbRefresh();
  toast("복사한 요소를 붙여 넣었습니다");
}
async function copyCutImageToClipboard(){
  const src=state.work||state.img;
  if(!src){toast("복사할 누끼 이미지가 없습니다");return;}
  const url=canvasToDataUrl(src);
  state.clipImg=url;
  try{
    if(navigator.clipboard&&window.ClipboardItem&&window.fetch){
      const blob=await (await fetch(url)).blob();
      await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);
      toast("누끼 이미지를 복사했습니다 — 뉴스자막·예능자막 작업창에서 Ctrl+V로 붙여 넣으세요");
      return;
    }
  }catch(e){}
  toast("누끼 이미지를 복사했습니다 — 뉴스자막·예능자막 탭에서 Ctrl+V로 붙여 넣으세요");
}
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

/* ---------- v1.6.4 초기화 ---------- */
function initV164UI(){
  try{if(typeof setSafeGuide==="function")setSafeGuide(state.safeGuide);}catch(e){}
  const sg=$("btnSafeGuide");if(sg)sg.addEventListener("click",()=>setSafeGuide(!safeGuideEnabled(),true));
  const sc=$("safeGuideChk");if(sc)sc.addEventListener("change",()=>setSafeGuide(sc.checked,false));
  // 시계 디자인 설정
  if($("ovClockFont")&&!$("ovClockFont").options.length)fillFontSelect("ovClockFont","Pretendard");
  ["ovClockFont","ovClockSize","ovClockColor","ovClockBg","ovClockBgAlpha","ovClockRadius","ovClockFormat","ovClockDate","ovClockBorder",
   "ovClockDateSize","ovClockTimeDx","ovClockTimeDy","ovClockDateDx","ovClockDateDy"].forEach(id=>{
    const el=$(id);if(!el)return;
    const upd=()=>{
      const v=$("ovClockBgAlphaVal");if(v&&$("ovClockBgAlpha"))v.textContent=$("ovClockBgAlpha").value+"%";
      saveOverlay();
      if(typeof updateAttrPanel==="function")updateAttrPanel();
    };
    el.addEventListener("input",upd);el.addEventListener("change",upd);
  });
  if($("btnClockResetPos"))$("btnClockResetPos").addEventListener("click",()=>{
    ["ovClockTimeDx","ovClockTimeDy","ovClockDateDx","ovClockDateDy","ovClockDateSize"].forEach(id=>{const el=$(id);if(el)el.value="0";});
    saveOverlay();
    if(typeof updateAttrPanel==="function")updateAttrPanel();
    toast("시계 위치·날짜 크기를 기본 정렬로 초기화했습니다");
  });
  ["news","fun"].forEach(type=>{
    const p=elPrefix(type);
    const addBtn=(suffix,kind)=>{const b=$(p+"Add"+suffix);if(b)b.addEventListener("click",()=>{
      const el=addDesignElement(type,kind);
      if(el)toast((kind==="text"?"텍스트":"사각형/바")+" 요소를 추가했습니다 — 하단 세부 설정에서 꾸미고 캔버스에서 끌어 이동하세요");
    });};
    addBtn("Text","text");addBtn("Rect","rect");
    const imgBtn=$(p+"AddImage"),file=$(p+"ElFile");
    if(imgBtn&&file)imgBtn.addEventListener("click",()=>file.click());
    if(file)file.addEventListener("change",e=>{const f=e.target.files[0];e.target.value="";if(f)addImageElementFromFile(type,f);});
    if($(p+"ElFont")&&!$(p+"ElFont").options.length)fillFontSelect(p+"ElFont","Pretendard");
    EL_INSPECT_FIELDS.forEach(([sfx,field])=>{const c=$(p+"El"+sfx);if(!c)return;c.addEventListener("input",()=>applyElChange(type,field,c.value));});
    ["Bold","Italic","Shadow"].forEach(k=>{const b=$(p+"El"+k);if(!b)return;
      b.addEventListener("click",()=>{const el=selectedDesignElement(type);if(!el)return;const f=k.toLowerCase();el[f]=!el[f];applyElChange(type,f,el[f]);});});
    const front=$(p+"ElFront"),back=$(p+"ElBack"),dup=$(p+"ElDup"),del=$(p+"ElDel");
    if(front)front.addEventListener("click",()=>moveElementLayer(type,1));
    if(back)back.addEventListener("click",()=>moveElementLayer(type,-1));
    if(dup)dup.addEventListener("click",()=>duplicateSelectedElement(type));
    if(del)del.addEventListener("click",()=>deleteSelectedElement(type));
    syncElementInspector(type);
  });
  drawCgPvw(true);
}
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

function deepCloneV168(o){try{return JSON.parse(JSON.stringify(o));}catch(e){return o;}}

/* ---------- B5: loadStore null/손상 방어 ---------- */
function loadStore(key,def){
  try{
    const raw=localStorage.getItem(key);
    if(raw==null||raw==="")return def;
    const v=JSON.parse(raw);
    if(v===null||v===undefined)return def;
    if(Array.isArray(def)){
      if(!Array.isArray(v))return def;
      return v.filter(x=>x!==null&&x!==undefined);
    }
    if(def&&typeof def==="object"&&(typeof v!=="object"||Array.isArray(v)))return def;
    return v;
  }catch(e){return def;}
}

/* ---------- A2: 세이프가드 토글 (방송송출 + 제작 탭 공용) ---------- */
function setSafeGuide(on,announce){
  state.safeGuide=!!on;
  try{localStorage.setItem("photoshop-safe-guide",on?"1":"0");}catch(e){}
  const b=$("btnSafeGuide"),c=$("safeGuideChk"),st=$("safeGuideState");
  if(b){b.classList.toggle("on",!!on);b.setAttribute("aria-pressed",on?"true":"false");}
  if(st)st.textContent=on?"ON":"OFF";
  if(c)c.checked=!!on;
  for(const [bid,sid] of [["btnProdSafeNews","prodSafeStateNews"],["btnProdSafeFun","prodSafeStateFun"]]){
    const pb=$(bid),ps=$(sid);
    if(pb){pb.classList.toggle("on",!!on);pb.setAttribute("aria-pressed",on?"true":"false");}
    if(ps)ps.textContent=on?"ON":"OFF";
  }
  if(announce)toast(on?"🛡️ 방송 세이프가드 ON — Action Safe 90% · Title Safe 80% (송출·저장에는 안 찍힘)":"🛡️ 방송 세이프가드 OFF");
  if(typeof drawAll==="function")drawAll();
  if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
}

/* ---------- A3: 회전을 고려한 요소 히트 테스트 ---------- */
function elementAt(els,qx,qy){
  if(!Array.isArray(els))return null;
  for(let i=els.length-1;i>=0;i--){
    const e=els[i];if(!e)continue;
    const ex=+e.x||0,ey=+e.y||0,ew=Math.max(4,+e.w||4),eh=Math.max(4,+e.h||4);
    const rot=(+e.rotate||0)*Math.PI/180;
    if(rot){
      const cx=ex+ew/2,cy=ey+eh/2,dx=qx-cx,dy=qy-cy;
      const rx=dx*Math.cos(-rot)-dy*Math.sin(-rot),ry=dx*Math.sin(-rot)+dy*Math.cos(-rot);
      if(Math.abs(rx)<=ew/2&&Math.abs(ry)<=eh/2)return e;
    }else if(qx>=ex&&qx<=ex+ew&&qy>=ey&&qy<=ey+eh)return e;
  }
  return null;
}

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

function workListOf(kind){return kind==="fun"?(state.funWorkList||[]):(state.newsWorkList||[]);}
function workScene(kind,index){return workListOf(kind)[index]||null;}
function saveWorkList(kind){return saveStore(V168_WORK_KEYS[kind],workListOf(kind));}
function kindLabelV168(kind){return kind==="fun"?"🎉 예능":"📰 뉴스";}

/* 편집기 대상 장면: 제작 항목(workEditing) → 방송송출 장면(prodEditing/editingScene) 순 */
function designScene(type){
  const we=state.workEditing;
  if(we&&we.kind===type){const item=workScene(type,we.index);if(item)return item;}
  const pe=state.prodEditing;
  if(pe&&state.scenes[pe.index]&&state.scenes[pe.index].type===type)return state.scenes[pe.index];
  const ei=state.editingScene;
  if(ei>=0&&state.scenes[ei]&&state.scenes[ei].type===type)return state.scenes[ei];
  return null;
}
function persistScenes(){
  saveStore("photoshop-scenes",state.scenes);
  const we=state.workEditing;
  if(we&&we.kind)saveWorkList(we.kind);
}

let _workListRefreshTimer=null;
function scheduleWorkListRefresh(kind){
  clearTimeout(_workListRefreshTimer);
  _workListRefreshTimer=setTimeout(()=>{try{renderWorkList(kind);updateProdEditUI();}catch(e){}},220);
}
function renderWorkList(kind){
  const box=$(kind==="news"?"newsWorkList":"funWorkList");if(!box)return;
  const list=workListOf(kind);
  const cnt=$(kind==="news"?"newsListCount":"funListCount");if(cnt)cnt.textContent=list.length+"장";
  box.innerHTML="";
  if(!list.length){
    const e=document.createElement("p");e.className="hint work-list-empty";e.style.cssText="display:block;margin:4px 0;font-size:12px";
    e.textContent="아직 제작 항목이 없습니다. 템플릿을 고르고 [새 페이지로 목록 추가]를 누르거나 [＋ 프로그램 추가]로 만드세요.";
    box.appendChild(e);return;
  }
  list.forEach((scene,i)=>{
    const row=document.createElement("div");
    const on=state.workEditing&&state.workEditing.kind===kind&&state.workEditing.index===i;
    row.className="prow draggable"+(on?" on":"");
    row.draggable=true;
    row.dataset.i=i;row.dataset.workKind=kind;
    row.title=(i+1)+"번 · "+sceneTitle(scene)+" — 누르면 이 편집기로 불러옵니다 · 끌어 순서 변경 · 오른쪽 버튼 메뉴 · [📡 방송송출 목록으로 보내기]로 송출";
    const num=document.createElement("b");num.textContent=String(i+1).padStart(3,"0");
    const title=document.createElement("span");title.className="ptitle";title.textContent=sceneTitle(scene);
    const kb=document.createElement("span");kb.className="pkind";kb.textContent=(scene.type==="scroll"?"스크롤":sceneKindName(scene));
    row.append(num,title,kb);
    row.addEventListener("click",()=>loadWorkItem(kind,i));
    box.appendChild(row);
  });
  const onRow=box.querySelector(".prow.on");if(onRow)try{onRow.scrollIntoView({block:"nearest"});}catch(e){}
}
function renderProdLists(){
  renderWorkList("news");renderWorkList("fun");
  const box=$("scrollSceneList");
  if(box){
    box.innerHTML="";
    const cnt=$("scrollListCount");if(cnt)cnt.textContent=state.scenes.length+"장";
    if(!state.scenes.length){
      const e=document.createElement("p");e.className="hint";e.style.cssText="display:block;margin:4px 0;font-size:12px";
      e.textContent="아직 페이지가 없습니다. 템플릿을 고르고 [새 페이지로 목록 추가]를 누르세요.";
      box.appendChild(e);
    }else{
      state.scenes.forEach((scene,i)=>{
        const row=document.createElement("div");
        const on=state.prodEditing&&state.prodEditing.index===i;
        row.className="prow draggable"+(on?" on":"");
        row.draggable=true;row.dataset.i=i;
        row.title=(i+1)+"번 · "+sceneTitle(scene)+" — 누르면 이 편집기로 불러옵니다 · 끌어 순서 변경 · 오른쪽 버튼 메뉴";
        const num=document.createElement("b");num.textContent=String(i+1).padStart(3,"0");
        const title=document.createElement("span");title.className="ptitle";title.textContent=sceneTitle(scene);
        const kb=document.createElement("span");kb.className="pkind";kb.textContent=sceneKindName(scene);
        row.append(num,title,kb);
        row.addEventListener("click",()=>loadSceneIntoProd(i));
        box.appendChild(row);
      });
    }
  }
  updateProdEditUI();
}
function updateProdEditUI(){
  for(const kind of ["news","fun"]){
    const we=state.workEditing&&state.workEditing.kind===kind;
    const item=we?workScene(kind,state.workEditing.index):null;
    const pe=state.prodEditing&&state.scenes[state.prodEditing.index]&&state.scenes[state.prodEditing.index].type===kind?state.prodEditing:null;
    const sc=pe?state.scenes[pe.index]:null;
    const st=$(kind==="news"?"newsProdStatus":"funProdStatus");
    const b=$(kind==="news"?"btnNewsUpdate":"btnFunUpdate");
    if(st)st.textContent=item?((state.workEditing.index+1)+"번 제작 항목 편집 중 · "+sceneTitle(item)):(sc?((pe.index+1)+"번 방송송출 항목 편집 중 · "+sceneTitle(sc)):"제작 목록에서 편집할 항목을 누르세요");
    if(b)b.disabled=!(item||sc);
  }
  const pe=state.prodEditing;const scene=pe?state.scenes[pe.index]:null;
  const s=$("scrollProdStatus"),b=$("btnScrollUpdate");
  if(s)s.textContent=scene?((pe.index+1)+"번 항목 편집 중 · "+sceneTitle(scene)):"목록에서 편집할 페이지를 누르세요";
  if(b)b.disabled=!scene;
}
function loadWorkItem(kind,i,quiet){
  const list=workListOf(kind),item=list[i];
  if(!item){toast("불러올 제작 항목이 없습니다");return null;}
  if(item.type==="scroll"){
    // 스크롤 초안은 스크롤 탭에서 편집
    state.workEditing={kind,index:i};state.editingScene=-1;state.prodEditing=null;state.quickLoaded=-1;
    if(!$("page-scroll").classList.contains("on"))openPage("scroll");
    applyScene(item);
    state.scrollTpl=item.tpl||"scroll_lower";
    if(typeof prodScrollFill==="function")prodScrollFill(Object.assign(scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl)),item.fields||{}));
    if(typeof markScrollTplButtons==="function")markScrollTplButtons(state.scrollTpl);
    if(typeof drawScrollPreview==="function")drawScrollPreview();
    renderProdLists();
    if(quiet!==true)toast((i+1)+"번 스크롤 제작 항목을 불러왔습니다 — 고친 뒤 [↻ 목록 항목 수정 저장]");
    return item;
  }
  state.editingScene=-1;state.prodEditing=null;state.quickLoaded=-1;
  state.workEditing={kind,index:i};
  if(!Array.isArray(item.elements))item.elements=[];
  if(!item.spans||typeof item.spans!=="object")item.spans={};
  applyScene(item);
  if(!item.elements.some(e=>e&&e.id===state.selEl))state.selEl=null;
  if(!$("page-"+kind).classList.contains("on"))openPage(kind);
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(typeof markShapePreset==="function")markShapePreset();
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  if(typeof updateNewsLogoPreview==="function")updateNewsLogoPreview();
  if(typeof syncElementInspector==="function")syncElementInspector(kind);
  if(typeof redrawForType==="function")redrawForType(kind);else if(kind==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  renderProdLists();
  if(quiet!==true)toast((i+1)+"번 제작 항목을 편집기로 불러왔습니다 — 고친 뒤 [↻ 목록 항목 수정 저장] 또는 [📡 방송송출 목록으로 보내기]");
  return item;
}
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

function addWorkItem(kind){
  kind=kind==="fun"?"fun":"news";
  const list=workListOf(kind);
  if(list.length>=SCENE_MAX){toast("제작 목록을 더 추가할 수 없습니다");return null;}
  const snap=snapshotScene(kind,{includeDraft:true});
  snap.id=newSceneId();
  if(kind==="fun"&&!snap.tpl)snap.tpl=state.funTpl||"runningman";
  if(kind==="news"&&!snap.tpl)snap.tpl=state.newsTpl||"lower";
  if(!Array.isArray(snap.elements))snap.elements=deepCloneV168(currentElements(kind)||[]);
  if(!snap.spans||typeof snap.spans!=="object")snap.spans={};
  snap.savedAt=Date.now();
  list.push(snap);
  saveWorkList(kind);
  state.workEditing={kind,index:list.length-1};
  state.editingScene=-1;state.prodEditing=null;state.quickLoaded=-1;state.selEl=null;
  renderProdLists();
  if(typeof redrawForType==="function")redrawForType(kind);else if(kind==="fun")drawFun();else drawNews();
  if(typeof drawCgPvw==="function")drawCgPvw(true);
  if(typeof syncElementInspector==="function")syncElementInspector(kind);
  toast(kindLabelV168(kind)+" 제작 목록에 추가했습니다 — [📡 방송송출 목록으로 보내기]로 송출 목록에 보냅니다");
  return snap;
}
function addBlankWorkItem(kind){
  kind=kind==="fun"?"fun":"news";
  const list=workListOf(kind);
  if(list.length>=SCENE_MAX){toast("제작 목록을 더 추가할 수 없습니다");return null;}
  let fields;
  if(kind==="news")fields=Object.assign({},NEWS_DEFAULTS,{nLabel:"",nTitle:"",nSub:"",nName:"",nRole:"",nTrans:true,nPhoto:false});
  else fields=Object.assign({},FUN_DEFAULTS,{fText:"",fPhoto:false});
  const scene={id:newSceneId(),type:kind,tpl:kind==="news"?"blank":(state.funTpl||"runningman"),fields,elements:[],spans:{}};
  list.push(scene);
  saveWorkList(kind);
  loadWorkItem(kind,list.length-1,true);
  toast("📄 빈 페이지를 "+kindLabelV168(kind)+" 제작 목록 "+(list.length)+"번으로 추가했습니다 — [＋ 텍스트/사각형/이미지]로 꾸미세요");
  return scene;
}
function updateProdScene(){
  const we=state.workEditing;
  if(we&&workScene(we.kind,we.index)){
    const kind=we.kind,list=workListOf(kind),i=we.index,prev=list[i];
    let snap;
    if(prev.type==="scroll"){
      snap={type:"scroll",tpl:state.scrollTpl||"scroll_lower",
        fields:Object.assign({},scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl||"scroll_lower")),collectProdScrollFields(),collectProdScrollStyle())};
    }else{
      snap=snapshotScene(kind);
      snap.elements=deepCloneV168(currentElements(kind));
    }
    snap.id=prev.id||newSceneId();
    if(prev.layout)snap.layout=prev.layout;
    if(prev.cue)snap.cue=prev.cue;
    if(prev.spans&&typeof prev.spans==="object")snap.spans=prev.spans;
    snap.savedAt=Date.now();
    list[i]=snap;saveWorkList(kind);
    renderProdLists();
    if(prev.type==="scroll"){
      if(typeof drawScrollPreview==="function")drawScrollPreview();
    }else{
      if(typeof markShapePreset==="function")markShapePreset();
      if(typeof redrawForType==="function")redrawForType(kind);else if(kind==="fun")drawFun();else drawNews();
    }
    if(typeof drawCgPvw==="function")drawCgPvw(true);
    toast((i+1)+"번 제작 항목을 수정 저장했습니다 — "+sceneTitle(snap));
    return;
  }
  const pe=state.prodEditing;
  if(!pe||!state.scenes[pe.index]){toast("먼저 왼쪽 제작 목록에서 편집할 항목을 누르세요");return;}
  const i=pe.index,prev=state.scenes[i],type=pe.type;
  let snap;
  if(type==="scroll")snap={type:"scroll",tpl:state.scrollTpl||"scroll_lower",
    fields:Object.assign({},scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl||"scroll_lower")),collectProdScrollFields(),collectProdScrollStyle())};
  else snap=snapshotScene(type);
  snap.id=prev.id||newSceneId();
  if(prev.layout)snap.layout=prev.layout;
  if(prev.cue)snap.cue=prev.cue;
  if(prev.spans&&typeof prev.spans==="object")snap.spans=prev.spans;
  if(type==="news"||type==="fun"||type==="thumb")snap.elements=deepCloneV168(currentElements(type));
  state.scenes[i]=snap;persistScenes();renderScenes();drawCgPvw(true);
  toast((i+1)+"번 목록 항목을 수정 저장했습니다 — "+sceneTitle(snap));
}

function reorderWorkList(kind,from,to){
  const list=workListOf(kind);
  if(from<0||to<0||from>=list.length||to>=list.length||from===to)return;
  const [it]=list.splice(from,1);
  list.splice(to,0,it);
  if(state.workEditing&&state.workEditing.kind===kind){
    let idx=state.workEditing.index;
    if(idx===from)idx=to;
    else if(from<idx&&idx<=to)idx--;
    else if(to<=idx&&idx<from)idx++;
    state.workEditing.index=Math.max(0,Math.min(list.length-1,idx));
  }
  saveWorkList(kind);
  renderProdLists();
  toast(kindLabelV168(kind)+" 제작 목록 순서를 옮겼습니다 ("+(to+1)+"번)");
}
function sendWorkToBroadcast(kind,all){
  const list=workListOf(kind);
  if(!list.length){toast("보낼 제작 항목이 없습니다");return 0;}
  let indices;
  if(all)indices=list.map((_,i)=>i);
  else if(state.workEditing&&state.workEditing.kind===kind&&list[state.workEditing.index])indices=[state.workEditing.index];
  else indices=list.map((_,i)=>i);
  const room=SCENE_MAX-state.scenes.length;
  if(room<=0){toast("방송송출 목록이 가득 찼습니다");return 0;}
  const picked=indices.slice(0,room);
  const first=state.scenes.length;
  for(const i of picked){
    const c=deepCloneV168(list[i]);
    c.id=newSceneId();
    if(Array.isArray(c.elements))c.elements.forEach(e=>{if(e)e.id=newElementId();});
    state.scenes.push(c);
  }
  ensureSceneIds(state.scenes);
  setCgCursor(first);setCgPreview(first);
  persistScenes();renderScenes();renderProdLists();drawCgPvw(true);
  toast("📡 "+(kind==="fun"?"예능":"뉴스")+" 제작 항목 "+picked.length+"장을 방송송출 목록 "+(first+1)+"번부터 추가했습니다");
  return picked.length;
}
function appendWorkScenes(kind,scenes,append){
  const list=workListOf(kind);
  const clean=scenes.filter(s=>s&&SCENE_DEFS[s.type]).map(s=>{const c=deepCloneV168(s);c.id=newSceneId();if(!Array.isArray(c.elements))c.elements=[];if(!c.spans||typeof c.spans!=="object")c.spans={};return c;});
  if(append){
    const room=Math.max(0,SCENE_MAX-list.length);
    const add=clean.slice(0,room);
    list.push(...add);
    saveWorkList(kind);
    renderProdLists();
    return add.length;
  }
  state[unitKey(kind)]=clean.slice(0,SCENE_MAX);
  state.workEditing=null;state.selEl=null;
  saveWorkList(kind);
  renderProdLists();
  return clean.length;
}
function unitKey(kind){return kind==="fun"?"funWorkList":"newsWorkList";}
function workListFileName(kind){
  const d=new Date(),p=n=>String(n).padStart(2,"0");
  return "LiveCG_"+(kind==="fun"?"예능":"뉴스")+"_제작목록_"+d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+"_"+p(d.getHours())+p(d.getMinutes())+".json";
}
function saveWorkListFile(kind){
  const list=workListOf(kind);
  const payload={app:"PhotoShop",appName:"LiveCG Studio",kind:"scene-list",workKind:kind,backupVersion:1,version:"1.6.24",
    savedAt:new Date().toISOString(),scenes:deepCloneV168(list)};
  download(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),workListFileName(kind));
  toast("💾 "+kindLabelV168(kind)+" 제작 목록 "+list.length+"장을 저장했습니다 — 방송송출 탭 [📂 목록 불러오기]로도 그대로 불러올 수 있습니다");
}
function parseWorkListJson(kind,data){
  const parsed=validateSceneData(data,SCENE_MAX);
  if(!parsed.ok)return parsed;
  const rawScenes=Array.isArray(data)?data:(data&&Array.isArray(data.scenes)?data.scenes:[]);
  const wanted=parsed.scenes.filter(s=>kind==="fun"?s.type==="fun":(s.type==="news"||s.type==="scroll"));
  if(kind==="fun"){
    for(const s of wanted){
      if(FUN_TEMPLATES.some(t=>t.id===s.tpl))continue;
      const hit=rawScenes.find(r=>r&&r.type==="fun"&&r.tpl&&funProgramById(r.tpl)&&String((r.fields||{}).fText||"")===String(s.fields.fText||""));
      if(hit)s.tpl=hit.tpl;
    }
  }
  return {ok:wanted.length>0,scenes:wanted,skipped:parsed.skipped+(parsed.scenes.length-wanted.length),
    error:wanted.length?"":"이 파일에는 "+(kind==="fun"?"예능":"뉴스")+" 항목이 없습니다"};
}
async function loadWorkListFile(kind,file){
  try{
    if(file.size>SCENE_LIST_MAX_BYTES)throw new Error("파일이 너무 큽니다 (최대 20MB)");
    const text=await file.text();
    if(!text||!text.trim())throw new Error("빈 파일입니다");
    let data;try{data=JSON.parse(text);}catch(e){throw new Error("JSON을 읽지 못했습니다 — 목록 파일이 아닙니다");}
    const parsed=parseWorkListJson(kind,data);
    if(!parsed.ok)throw new Error(parsed.error||"불러올 항목이 없습니다");
    const n=parsed.scenes.length;
    const list=workListOf(kind);
    if(!list.length){appendWorkScenes(kind,parsed.scenes,false);toast("📂 "+n+"장을 "+kindLabelV168(kind)+" 제작 목록에 불러왔습니다");return;}
    const append=await appModalConfirm({title:"제작 목록 불러오기",message:"'"+file.name+"' · "+n+"장을 현재 제작 목록("+list.length+"장)에 이어 붙일까요?\n[취소]를 누르면 덮어쓸지 다시 묻습니다.",okText:"이어 붙이기",cancelText:"취소"});
    if(append){const added=appendWorkScenes(kind,parsed.scenes,true);toast("📂 "+added+"장을 제작 목록에 이어 붙였습니다");return;}
    const over=await appModalConfirm({title:"제작 목록 덮어쓰기",message:"현재 "+kindLabelV168(kind)+" 제작 목록 "+list.length+"장을 지우고 "+n+"장으로 바꿀까요?",okText:"덮어쓰기",danger:true});
    if(!over){toast("제작 목록 불러오기를 취소했습니다");return;}
    appendWorkScenes(kind,parsed.scenes,false);toast("📂 제작 목록을 "+n+"장으로 덮어썼습니다");
  }catch(err){toast("제작 목록 불러오기 실패: "+err.message);}
}
async function exportWorkPngZip(kind){
  const list=workListOf(kind);
  if(!list.length){toast("내보낼 제작 항목이 없습니다");return;}
  const keep=Object.assign(snapshotAll(),{editing:state.editingScene,prod:state.prodEditing,work:state.workEditing,sel:state.selEl});
  const files=[];
  try{
    for(let i=0;i<list.length;i++){
      const scene=list[i];
      const c=renderSceneFinal(scene,null);
      const blob=await canvasBlob(c,"png");
      files.push({name:String(i+1).padStart(3,"0")+"_"+safeFileName(sceneTitle(scene))+".png",
        data:new Uint8Array(await blob.arrayBuffer())});
    }
    download(makeZip(files),"LiveCG_"+(kind==="fun"?"예능":"뉴스")+"_제작목록_전체PNG_"+list.length+"장.zip");
    toast("🖼 "+kindLabelV168(kind)+" 제작 목록 전체 PNG "+files.length+"장을 ZIP으로 내보냈습니다");
  }catch(err){toast("제작 목록 PNG 내보내기 실패: "+err.message);}
  finally{
    try{applyScene(keep.news);applyScene(keep.fun);applyScene(keep.thumb);applyScene(keep.scroll);}catch(e){}
    state.editingScene=keep.editing;state.prodEditing=keep.prod;state.workEditing=keep.work;state.selEl=keep.sel;
    drawAll();renderScenes();renderProdLists();drawCgPvw(true);
  }
}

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

/* ---------- A1: 누끼 복사/붙여넣기 (state.cutClipboard + 브라우저 클립보드) ---------- */
async function copyCutImageToClipboard(){
  const src=state.work||state.img;
  if(!src){toast("복사할 누끼 이미지가 없습니다 — 누끼·변환 탭에서 사진을 열고 AI 자동 누끼를 먼저 실행하세요");return false;}
  const url=canvasToDataUrl(src);
  state.clipImg=url;
  state.cutClipboard=url;
  state.cutClipboardName=String(state.name||"누끼").replace(/\.[^.]+$/,"");
  try{
    if(navigator.clipboard&&window.ClipboardItem){
      const blob=await (await fetch(url)).blob();
      await navigator.clipboard.write([new ClipboardItem({"image/png":blob})]);
      toast("📋 누끼를 복사했습니다 — 뉴스자막·예능자막·썸네일에서 Ctrl+V 또는 [📋 누끼 붙여넣기]");
      return true;
    }
  }catch(e){}
  toast("📋 누끼를 복사했습니다 — 뉴스자막·예능자막·썸네일 작업창에서 Ctrl+V 또는 [📋 누끼 붙여넣기]로 붙여넣으세요");
  return true;
}
function pasteCutToType(type,announce){
  const url=state.cutClipboard||state.clipImg||"";
  if(!url){toast("복사해 둔 누끼가 없습니다 — 누끼·변환 탭에서 [📋 누끼 복사]를 먼저 누르세요");return;}
  if(type==="thumb"){
    if(!$("page-thumb").classList.contains("on"))openPage("thumb");
    addThumbCutout(url,false).then(el=>{if(el&&announce!==false)toast("📋 누끼를 썸네일 스티커로 붙여넣었습니다 — 끌어서 이동·모서리로 크기 조절");});
    return;
  }
  type=type==="fun"?"fun":"news";
  if(!$("page-"+type).classList.contains("on"))openPage(type);
  addImageElementToType(type,url,false).then(el=>{
    if(el&&announce!==false)toast("📋 누끼를 "+(type==="fun"?"예능자막":"뉴스자막")+" 작업창에 이미지 요소로 붙여넣었습니다 — 끌어서 이동·모서리로 크기·회전(°) 조절");
  });
}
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
/* 누끼 작업 캔버스에서 이미지 요소를 만들 때 — 방송송출 목록 대신 제작 목록에 초안을 만든다 */
function ensureDesignScene(type){
  type=type==="fun"?"fun":"news";
  let sc=designScene(type);
  if(sc)return sc;
  const list=workListOf(type);
  if(list.length>=SCENE_MAX)return null;
  let fields;
  if(type==="news")fields=Object.assign({},NEWS_DEFAULTS,{nLabel:$("nLabel")?$("nLabel").value:"",nTitle:$("nTitle")?$("nTitle").value:"",nSub:$("nSub")?$("nSub").value:"",nName:$("nName")?$("nName").value:"",nRole:$("nRole")?$("nRole").value:""});
  else fields=Object.assign({},FUN_DEFAULTS,{fText:$("fText")?$("fText").value:""});
  const scene={id:newSceneId(),type,tpl:type==="news"?(state.newsTpl||"lower"):(state.funTpl||"runningman"),fields,elements:[],spans:{}};
  list.push(scene);
  saveWorkList(type);
  const i=list.length-1;
  state.editingScene=-1;state.quickLoaded=-1;state.prodEditing=null;state.workEditing={kind:type,index:i};state.selEl=null;
  renderProdLists();
  return scene;
}

/* ---------- A3: 예능 바 모양 빠른 추가 · 이모티콘 팔레트 ---------- */
function addFunBarPreset(shape){
  let el=null;
  if(shape==="pill")el=addDesignElement("fun","rect",{x:400,y:790,w:1120,h:140,text:"",bg:"#111111",bgAlpha:0.88,radius:70,borderColor:"#ffe600",borderW:5,shadow:true,rotate:0,opacity:1});
  else if(shape==="ribbon")el=addDesignElement("fun","rect",{x:360,y:770,w:1200,h:132,text:"",bg:"#ff3b30",bgAlpha:0.95,radius:10,borderColor:"#ffffff",borderW:3,shadow:true,rotate:-4,opacity:1});
  else if(shape==="highlight")el=addDesignElement("fun","rect",{x:360,y:860,w:1200,h:48,text:"",bg:"#ffe600",bgAlpha:0.85,radius:8,borderColor:"#ffffff",borderW:0,shadow:false,rotate:0,opacity:1});
  else if(shape==="double"){
    addDesignElement("fun","rect",{x:340,y:780,w:1240,h:120,text:"",bg:"#0d2658",bgAlpha:0.95,radius:18,borderColor:"#ffffff",borderW:0,shadow:true,rotate:0,opacity:1});
    el=addDesignElement("fun","rect",{x:340,y:930,w:1240,h:36,text:"",bg:"#ffe600",bgAlpha:1,radius:8,borderColor:"#ffffff",borderW:0,shadow:false,rotate:0,opacity:1});
  }
  if(el){
    const nm={pill:"둥근 알약 바",ribbon:"기울어진 리본(-4°)",highlight:"형광펜 밑줄 바",double:"2단 강조 바"}[shape]||"예능 바";
    toast("🎀 "+nm+" 추가 — 길이(너비)·높이·색상·투명도·회전(°)을 아래 속성에서 조절하고 캔버스에서 끌어 이동하세요");
  }
  return el;
}
const FUN_EMOJIS_V168=["⚡","💢","💦","💖","✨","❓","❗","🔥","😂","👏","🎉","💣"];
function addFunEmoji(em){
  const list=currentElements("fun");
  const off=(list.length%6)*24;
  const el=addDesignElement("fun","text",{text:em,size:96,w:150,h:140,x:Math.min(1700,760+off),y:Math.min(860,360+off),
    bg:"#000000",bgAlpha:0,radius:0,borderW:0,shadow:true,color:"#ffffff",align:"center",font:"Pretendard",bold:true,rotate:(list.length%3-1)*6});
  if(el)toast("😆 이모티콘 "+em+" 추가 — 끌어 이동·모서리 크기·회전(°) 조절");
  return el;
}

/* ---------- A3: 템플릿은 항상 깊은 복사로만 초안에 적용 (원본/다른 프리셋 오염 방지) ---------- */
function applyCustomShapeToEditor(kind,sh){
  if(!sh)return;
  const copy=deepCloneV168(sh);
  state.editingScene=-1;state.quickLoaded=-1;state.prodEditing=null;state.workEditing=null;
  if(kind==="news"){
    const tplOk=copy.baseTpl&&(NEWS_TEMPLATES.some(t=>t.id===copy.baseTpl)||copy.baseTpl==="blank")?copy.baseTpl:"lower";
    state.newsTpl=tplOk;renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
    if($("nShape")&&[...$("nShape").options].some(o=>o.value===tplOk))$("nShape").value=tplOk;
    applyFields(Object.assign({},NEWS_DEFAULTS,deepCloneV168(copy.fields||{})));
    if(copy.fields&&copy.fields.nBg)loadBgImage(copy.fields.nBg);
    if(typeof updateNewsLogoPreview==="function")updateNewsLogoPreview();
  }else{
    const tplOk=copy.baseTpl&&funProgramById(copy.baseTpl)?copy.baseTpl:(copy.baseTpl&&FUN_TEMPLATES.some(t=>t.id===copy.baseTpl)?copy.baseTpl:FUN_TEMPLATES[0].id);
    state.funTpl=tplOk;renderTplButtons("funTpl",FUN_TEMPLATES,state.funTpl);renderFunPack(tplOk);
    applyFields(Object.assign({},FUN_DEFAULTS,deepCloneV168(copy.fields||{})));
  }
  const els=deepCloneV168(copy.elements||[]).map(e=>{if(typeof newElementId==="function")e.id=newElementId();return e;});
  const sc=designScene(kind);
  if(sc){const arr=sceneEls(sc);arr.length=0;arr.push(...els);persistScenes();}
  else{state.draftEls=state.draftEls||{};state.draftEls[kind]=els;}
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(typeof markShapePreset==="function")markShapePreset();
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  if(kind==="news")drawNews();else drawFun();
  drawCgPvw(true);scheduleThumbRefresh();
  if(typeof syncElementInspector==="function")syncElementInspector(kind);
}

/* ---------- 예능 프로그램(세부 스타일) 추가·수정·삭제 + 기본값 복원 ---------- */
function defaultFunPrograms(){
  const out=[];
  for(const id of Object.keys(FUN_PACKS)){
    const p=deepCloneV168(FUN_PACKS[id]);
    const t=FUN_TEMPLATES.find(x=>x.id===id);
    p.base=p.base||(t?deepCloneV168(t):{id,name:p.name,fill:"#ffe600",line:"#111111",font:"Black Han Sans",size:150,stroke:18,rot:-3,bubble:false});
    p.id=id; p.name=(t&&t.name)||p.name; p.builtin=true;
    out.push(p);
  }
  return out;
}
function normalizeFunProgram(p){
  p=deepCloneV168(p||{});
  p.id=String(p.id||"fp"+Date.now().toString(36)+Math.random().toString(36).slice(2,5));
  p.name=String(p.name||"프로그램").slice(0,60);
  const t=FUN_TEMPLATES.find(x=>x.id===p.id);
  p.base=Object.assign({},(t||FUN_TEMPLATES[0]),p.base||{});
  p.cards=Array.isArray(p.cards)?p.cards.filter(c=>c&&c.id&&c.name).map(c=>({
    id:String(c.id),name:String(c.name).slice(0,60),desc:String(c.desc||"").slice(0,120),
    fields:deepCloneV168(c.fields||{}),elements:Array.isArray(c.elements)?deepCloneV168(c.elements):[]
  })):[];
  return p;
}
function ensureFunPrograms(){
  if(!Array.isArray(state.funPrograms)||!state.funPrograms.length){
    const saved=loadStore(V168_FUN_PROGRAMS_KEY,null);
    let list=null;
    if(Array.isArray(saved)&&saved.length)list=saved;
    else if(saved&&typeof saved==="object"&&Array.isArray(saved.programs)&&saved.programs.length)list=saved.programs;
    state.funPrograms=(list&&list.length)?list.map(normalizeFunProgram):defaultFunPrograms();
  }
  return state.funPrograms;
}
function saveFunPrograms(){return saveStore(V168_FUN_PROGRAMS_KEY,state.funPrograms||[]);}
function funProgramById(id){return (state.funPrograms||[]).find(p=>p&&p.id===id)||null;}
function syncFunProgramStyles(){
  for(const p of ensureFunPrograms()){
    if(!FUN_STYLES[p.id])FUN_STYLES[p.id]={fill:(p.base&&p.base.fill)||"#ffe600",line:(p.base&&p.base.line)||"#111111",bubble:!!(p.base&&p.base.bubble)};
  }
}
function funPackFor(programId){
  if(!Array.isArray(state.funPrograms)||!state.funPrograms.length){
    if(FUN_PACKS[programId])return FUN_PACKS[programId];
    const t=FUN_TEMPLATES.find(x=>x.id===programId);
    return t?FUN_PACKS[t.id]||null:null;
  }
  const programs=state.funPrograms;
  return programs.find(p=>p.id===programId)||programs.find(p=>p.id===state.funTpl)||programs[0]||null;
}
function funPackCardFields(pack,card){
  const t=(pack&&pack.base)||FUN_TEMPLATES[0];
  const base=Object.assign({},FUN_DEFAULTS,{fText:"",fFill:t.fill||"#ffe600",fLine:t.line||"#111111",fFont:t.font||"Black Han Sans",
    fSize:String(t.size==null?150:t.size),fStroke:String(t.stroke==null?18:t.stroke),fRot:String(t.rot==null?-3:t.rot),
    fBold:false,fItalic:false,fShadow:false,fSpacing:"0",fAlign:"center",fX:"50",fY:"78",fBg:"",fPhoto:false});
  return Object.assign(base,deepCloneV168(card&&card.fields||{}));
}
function funPackCardScene(pack,card){
  return {id:newSceneId(),type:"fun",tpl:pack.id,fields:funPackCardFields(pack,card),
    elements:cloneElsWithIds(deepCloneV168(card&&card.elements||[])),spans:{}};
}
function renderFunProgramButtons(current){
  const box=$("funTpl");if(!box)return;
  const cur=current||state.funTpl;
  const programs=Array.isArray(state.funPrograms)&&state.funPrograms.length?state.funPrograms:null;
  const list=programs?programs.map(p=>({id:p.id,name:p.name})):FUN_TEMPLATES.map(t=>({id:t.id,name:t.name}));
  box.dataset.tpl=cur;box.innerHTML="";
  for(const t of list){
    const b=document.createElement("button");b.type="button";b.dataset.tpl=t.id;b.textContent=t.name;
    b.title=t.name+" — 누르면 이 프로그램의 세부 스타일 카드가 열립니다";
    b.classList.toggle("on",t.id===cur);
    box.appendChild(b);
  }
}
function renderTplButtons(boxId,templates,current){
  if(boxId==="funTpl"){renderFunProgramButtons(current);return;}
  const box=$(boxId);if(!box)return;
  if(box.dataset.tpl===current&&box.children.length===templates.length){
    [...box.children].forEach(b=>b.classList.toggle("on",b.dataset.tpl===current));return;
  }
  box.dataset.tpl=current;box.innerHTML="";
  for(const t of templates){
    const b=document.createElement("button");b.type="button";b.dataset.tpl=t.id;b.textContent=t.name;
    b.title=t.name+" — 누르면 이 자막 형태로 바로 바뀝니다";
    b.classList.toggle("on",t.id===current);box.appendChild(b);
  }
}
function applyFunProgramBase(pack){
  const base=(pack&&pack.base)||{};
  FUN_STYLES[pack.id]={fill:base.fill||"#ffe600",line:base.line||"#111111",bubble:!!base.bubble};
  const set=(id,v)=>{const el=$(id);if(el)el.value=v;};
  set("fFill",base.fill||"#ffe600");set("fLine",base.line||"#111111");set("fFont",base.font||"Black Han Sans");
  set("fSize",base.size==null?150:base.size);set("fStroke",base.stroke==null?18:base.stroke);set("fRot",base.rot==null?-3:base.rot);
  const bg=$("fBg");if(bg)bg.value="";
}
function selectFunProgram(id,opts){
  const programs=ensureFunPrograms();
  const pack=programs.find(p=>p.id===id)||programs.find(p=>p.id===state.funTpl)||programs[0];
  if(!pack)return null;
  state.editingScene=-1;state.prodEditing=null;state.workEditing=null;state.quickLoaded=-1;state.selEl=null;
  state.funTpl=pack.id;state.funPackActive="";
  applyFunProgramBase(pack);
  state.draftEls=state.draftEls||{};state.draftEls.fun=[];
  renderFunProgramButtons(pack.id);renderFunPack(pack.id);
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  drawFun();
  if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
  if(opts&&opts.focusPack){
    const pb=$("funPackBox");if(pb&&pb.scrollIntoView)try{pb.scrollIntoView({block:"nearest"});}catch(err){}
  }
  return pack;
}
function applyFunTemplate(t){
  if(!t)return;
  const p=ensureFunPrograms().find(x=>x.id===t.id);
  if(p){selectFunProgram(p.id);return;}
  state.funTpl=t.id;$("fFill").value=t.fill;$("fLine").value=t.line;$("fFont").value=t.font;
  $("fSize").value=t.size;$("fStroke").value=t.stroke;$("fRot").value=t.rot;
  if($("fBg"))$("fBg").value="";
  ["fSize","fStroke","fRot"].forEach(id=>$(id).dispatchEvent(new Event("input")));
  renderTplButtons("funTpl",FUN_TEMPLATES,t.id);renderFunPack(t.id);drawFun();
}
function renderFunPack(programId){
  const box=$("funPackCards");if(!box)return;
  let pack=null;
  if(Array.isArray(state.funPrograms)&&state.funPrograms.length){
    pack=state.funPrograms.find(p=>p.id===(programId||state.funTpl))||state.funPrograms.find(p=>p.id===state.funTpl)||state.funPrograms[0];
  }
  if(!pack){
    const id=programId||state.funTpl;
    pack=FUN_PACKS[id]||FUN_PACKS.runningman||null;
    if(!pack){box.innerHTML="";return;}
  }
  const ttl=$("funPackTitle");if(ttl)ttl.textContent=pack.name+" 세부 스타일";
  const allBtn=$("btnFunPackAll");
  if(allBtn){allBtn.textContent="➕ "+pack.name+" 세트 전체 목록 추가";allBtn.dataset.pack=pack.id;}
  const active=state.funPackActive||"";
  box.dataset.pack=pack.id;box.innerHTML="";
  for(const card of (pack.cards||[])){
    const b=document.createElement("button");b.type="button";
    b.className="fun-pack-card"+(active===pack.id+":"+card.id?" on":"");
    b.dataset.pack=pack.id;b.dataset.card=card.id;
    const nm=document.createElement("b");nm.textContent=card.name;
    const ds=document.createElement("span");ds.textContent=card.desc||"";
    b.append(nm,ds);
    b.addEventListener("click",()=>applyFunPackCard(pack.id,card.id));
    box.appendChild(b);
  }
}
function applyFunPackCard(programId,cardId,announce){
  const programs=ensureFunPrograms();
  const pack=programs.find(p=>p.id===programId)||programs.find(p=>p.id===state.funTpl)||programs[0];
  if(!pack)return null;
  const card=(pack.cards||[]).find(c=>c.id===cardId)||pack.cards[0];if(!card)return null;
  state.editingScene=-1;state.prodEditing=null;state.workEditing=null;state.quickLoaded=-1;state.selEl=null;
  state.funTpl=pack.id;
  applyFunProgramBase(pack);
  state.draftEls=state.draftEls||{};
  state.draftEls.fun=cloneElsWithIds(deepCloneV168(card.elements||[]));
  applyFields(deepCloneV168(funPackCardFields(pack,card)));
  state.funPackActive=pack.id+":"+card.id;
  renderFunProgramButtons(pack.id);renderFunPack(pack.id);
  if(typeof syncProdValLabels==="function")syncProdValLabels();
  if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();
  if(typeof drawAll==="function")drawAll();else drawFun();
  drawFun();
  if(typeof syncElementInspector==="function")syncElementInspector("fun");
  if(typeof drawCgPvw==="function"&&$("page-broadcast")&&$("page-broadcast").classList.contains("on"))drawCgPvw(true);
  if(announce!==false)toast("🎯 "+pack.name+" · "+card.name+" 적용 — 글자·디자인을 고친 뒤 [새 페이지로 목록 추가]");
  return card;
}
function addFunPackAll(programId){
  const programs=ensureFunPrograms();
  const pack=programs.find(p=>p.id===(programId||state.funTpl))||programs.find(p=>p.id===state.funTpl)||programs[0];
  if(!pack){toast("프로그램 세트를 찾지 못했습니다");return 0;}
  const list=workListOf("fun");
  const room=SCENE_MAX-list.length;
  if(room<=0){toast("예능 제작 목록을 더 추가할 수 없습니다");return 0;}
  const cards=(pack.cards||[]).slice(0,room);
  const first=list.length;
  for(const card of cards)list.push(funPackCardScene(pack,card));
  saveWorkList("fun");
  state.workEditing={kind:"fun",index:first};
  state.editingScene=-1;state.prodEditing=null;state.quickLoaded=-1;state.selEl=null;
  renderProdLists();
  toast("🎉 "+pack.name+" 세트 "+cards.length+"종을 예능 제작 목록에 추가했습니다 — [📡 방송송출 목록으로 보내기]로 송출 목록에 보냅니다");
  return cards.length;
}
function buildFunProgramCardsV168(pack,curFields,curElements){
  const base=pack.base||{};const font=base.font||"Black Han Sans";
  const accent=curFields.fFill||base.fill||"#ffe600";const line=curFields.fLine||base.line||"#111111";
  const mkEl=(o)=>Object.assign({id:newElementId(),kind:"text",x:0,y:0,w:200,h:80,text:"",font:font,size:48,bold:true,italic:false,
    color:"#ffffff",bg:"#111111",bgAlpha:1,radius:14,borderColor:"#ffffff",borderW:0,shadow:false,align:"center",opacity:1,
    spacing:0,rotate:0,outlineColor:"#ffffff",outlineW:0,doubleShadow:false,highlight:"",sticker:"",spans:[],imgSrc:""},o||{});
  const f=Object.assign({},curFields||{});
  return [
    {id:"main",name:"메인 말자막",desc:"화면 아래 큰 예능 자막 — 크기·색·기울기",
     fields:Object.assign({},f,{fText:f.fText||"대박!\n이게 된다고?"}),elements:[]},
    {id:"badge",name:"좌상단 상황·장소 배지",desc:"프로그램 해시태그 · 장소 표시 배지",
     fields:{fText:"",fBold:false,fShadow:false,fItalic:false},elements:[
       mkEl({kind:"text",x:56,y:48,w:560,h:88,text:"#"+pack.name,font:font,size:48,bold:true,color:"#111111",bg:accent,bgAlpha:1,radius:14,borderColor:line,borderW:4,shadow:true,align:"left"}),
       mkEl({kind:"rect",x:56,y:144,w:72,h:8,text:"",bg:"#ff3b30",bgAlpha:1,radius:4,borderW:0,shadow:false})
     ]},
    {id:"nameplate",name:"출연자 이름표",desc:"이름 + 역할을 한 줄 이름표로",
     fields:{fText:"",fBold:false,fShadow:false,fItalic:false},elements:[
       mkEl({kind:"rect",x:64,y:896,w:640,h:112,text:"",bg:"#111111",bgAlpha:1,radius:20,borderColor:accent,borderW:5,shadow:true}),
       mkEl({kind:"text",x:96,y:912,w:230,h:80,text:"홍길동",font:font,size:60,bold:true,color:accent,bg:"#000000",bgAlpha:0,radius:0,borderW:0,shadow:false,align:"left"}),
       mkEl({kind:"text",x:342,y:920,w:330,h:66,text:"출연자 · MC",font:font,size:42,bold:true,color:"#ffffff",bg:"#000000",bgAlpha:0,radius:0,borderW:0,shadow:false,align:"left"})
     ]},
    {id:"mission",name:"미션·점수 박스",desc:"오른쪽 위 미션·점수 안내 박스",
     fields:{fText:"",fBold:false,fShadow:false,fItalic:false},elements:[
       mkEl({kind:"rect",x:1220,y:70,w:620,h:260,text:"",bg:"#0e1726",bgAlpha:0.92,radius:22,borderColor:accent,borderW:5,shadow:true}),
       mkEl({kind:"text",x:1250,y:94,w:560,h:66,text:"오늘의 미션",font:font,size:46,bold:true,color:accent,bg:"#000000",bgAlpha:0,radius:0,borderW:0,shadow:false,align:"center"}),
       mkEl({kind:"text",x:1250,y:168,w:560,h:124,text:"미션 내용을 입력하세요",font:font,size:58,bold:true,color:"#ffffff",bg:"#000000",bgAlpha:0,radius:0,borderW:0,shadow:true,align:"center"})
     ]},
    {id:"reaction",name:"포인트 리액션",desc:"큰 리액션 자막 + POINT 배지",
     fields:{fText:"대박!!",fSize:"220",fStroke:String(Math.max(24,(+f.fStroke||18)+6)),fRot:"-6",fFill:f.fFill||"#ffe600",fLine:f.fLine||"#111111",
       fFont:font,fX:"50",fY:"50",fBold:true,fItalic:false,fShadow:true,fSpacing:"0",fAlign:"center"},elements:[
       mkEl({kind:"text",x:1310,y:86,w:380,h:84,text:"⚡ POINT!",font:font,size:46,bold:true,color:"#111111",bg:accent,bgAlpha:1,radius:20,borderColor:line,borderW:4,shadow:true,align:"center"})
     ]}
  ];
}
async function addFunProgram(){
  const programs=ensureFunPrograms();
  const nmRaw=await appModalPrompt({title:"예능 프로그램 추가",message:"새 프로그램 이름을 입력하세요.\n기본 세부 스타일 5종이 만들어지고, 현재 작업창 디자인은 [💾 현재 디자인을 이 스타일에 덮어쓰기]로 넣을 수 있습니다.",value:"새 프로그램",placeholder:"예: 우리 회사 예능",okText:"추가"});
  const nm=String(nmRaw==null?"":nmRaw).trim();
  if(!nm)return null;
  if(programs.some(p=>p.name===nm)){toast("같은 이름의 프로그램이 이미 있습니다 — [✏ 이름 수정]으로 바꾸세요");return null;}
  const id="fp"+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
  const curFields=collectFields(FUN_FIELDS);
  const base={id,name:nm,fill:curFields.fFill||"#ffe600",line:curFields.fLine||"#111111",font:curFields.fFont||"Black Han Sans",
    size:+curFields.fSize||150,stroke:+curFields.fStroke||18,rot:+curFields.fRot||-3,bubble:false};
  const pack={id,name:nm,base,cards:[],builtin:false};
  pack.cards=buildFunProgramCardsV168(pack,curFields,currentElements("fun"));
  programs.push(pack);
  saveFunPrograms();
  FUN_STYLES[id]={fill:base.fill,line:base.line,bubble:false};
  state.funTpl=id;state.funPackActive="";
  renderFunProgramButtons(id);renderFunPack(id);
  if(typeof drawFun==="function")drawFun();
  toast("＋ 프로그램 '"+nm+"' 추가 — 세부 스타일을 골라 글자·디자인을 편집하고 [💾 덮어쓰기]로 저장하세요");
  return pack;
}
async function renameFunProgram(){
  const pack=funProgramById(state.funTpl);
  if(!pack){toast("먼저 이름을 바꿀 프로그램을 선택하세요");return;}
  const nmRaw=await appModalPrompt({title:"프로그램 이름 수정",message:"'"+pack.name+"'의 새 이름을 입력하세요",value:pack.name,placeholder:"예: 우리 회사 예능",okText:"이름 수정"});
  const nm=String(nmRaw==null?"":nmRaw).trim();
  if(!nm||nm===pack.name)return;
  if((state.funPrograms||[]).some(p=>p.id!==pack.id&&p.name===nm)){toast("같은 이름의 프로그램이 이미 있습니다");return;}
  const old=pack.name;pack.name=nm;if(pack.base)pack.base.name=nm;
  saveFunPrograms();renderFunProgramButtons(pack.id);renderFunPack(pack.id);
  toast("프로그램 이름 수정: "+old+" → "+nm);
}
async function deleteFunProgram(){
  const programs=ensureFunPrograms();
  const pack=funProgramById(state.funTpl);
  if(!pack){toast("먼저 삭제할 프로그램을 선택하세요");return;}
  if(programs.length<=1){toast("프로그램은 최소 1개 남아야 합니다");return;}
  const ok=await appModalConfirm({title:"프로그램 삭제",message:"프로그램 '"+pack.name+"'과 세부 스타일 "+(pack.cards||[]).length+"종을 삭제할까요?\n삭제하면 되돌릴 수 없습니다.",okText:"삭제",danger:true});
  if(!ok){toast("삭제를 취소했습니다");return;}
  const idx=programs.findIndex(p=>p.id===pack.id);
  programs.splice(idx,1);
  saveFunPrograms();
  const next=programs[Math.max(0,Math.min(idx,programs.length-1))];
  state.funTpl=next.id;state.funPackActive="";
  renderFunProgramButtons(next.id);renderFunPack(next.id);
  toast("프로그램 삭제: "+pack.name);
}
async function resetFunPrograms(){
  const ok=await appModalConfirm({title:"예능 프로그램 기본값 복원",message:"사용자가 추가·수정·삭제한 예능 프로그램과 세부 스타일을 모두 지우고 기본 7개 프로그램으로 되돌릴까요?",okText:"기본값 복원",danger:true});
  if(!ok){toast("복원을 취소했습니다");return;}
  state.funPrograms=defaultFunPrograms();
  saveFunPrograms();syncFunProgramStyles();
  if(!funProgramById(state.funTpl))state.funTpl=state.funPrograms[0].id;
  state.funPackActive="";
  renderFunProgramButtons(state.funTpl);renderFunPack(state.funTpl);
  toast("↺ 예능 프로그램을 기본 7개 구성으로 되돌렸습니다");
}
function activeFunCard(){
  const pack=funProgramById(state.funTpl);if(!pack)return null;
  const key=state.funPackActive||"";
  let card=null;
  if(key.startsWith(pack.id+":"))card=(pack.cards||[]).find(c=>c.id===key.slice(pack.id.length+1));
  if(!card)card=(pack.cards||[])[0]||null;
  return card?{pack,card}:null;
}
async function overwriteFunCard(){
  const hit=activeFunCard();
  if(!hit){toast("먼저 세부 스타일 카드를 선택하세요");return;}
  const ok=await appModalConfirm({title:"세부 스타일 덮어쓰기",message:"'"+hit.pack.name+" · "+hit.card.name+"'을(를) 현재 작업창의 글자·색·디자인 요소로 덮어쓸까요?",okText:"덮어쓰기",danger:true});
  if(!ok){toast("덮어쓰기를 취소했습니다");return;}
  hit.card.fields=collectFields(FUN_FIELDS);
  hit.card.elements=deepCloneV168(currentElements("fun"));
  state.funPackActive=hit.pack.id+":"+hit.card.id;
  saveFunPrograms();renderFunPack(hit.pack.id);
  toast("💾 '"+hit.pack.name+" · "+hit.card.name+"'에 현재 디자인을 덮어썼습니다");
}
async function addFunCard(){
  const pack=funProgramById(state.funTpl);
  if(!pack){toast("먼저 프로그램을 선택하세요");return;}
  const nmRaw=await appModalPrompt({title:"새 세부 스타일 추가",message:"'"+pack.name+"'에 추가할 세부 스타일 이름을 입력하세요 (현재 작업창 디자인으로 만듭니다)",value:"새 스타일",placeholder:"예: 코너 리액션 자막",okText:"추가"});
  const nm=String(nmRaw==null?"":nmRaw).trim();
  if(!nm)return;
  const card={id:"c"+Date.now().toString(36)+Math.random().toString(36).slice(2,4),name:nm,desc:"현재 작업창 디자인으로 만든 세부 스타일",
    fields:collectFields(FUN_FIELDS),elements:deepCloneV168(currentElements("fun"))};
  pack.cards=pack.cards||[];pack.cards.push(card);
  state.funPackActive=pack.id+":"+card.id;
  saveFunPrograms();renderFunPack(pack.id);
  toast("＋ '"+pack.name+"'에 세부 스타일 '"+nm+"' 추가 — 카드를 눌러 언제든 다시 적용할 수 있습니다");
}
async function deleteFunCard(){
  const hit=activeFunCard();
  if(!hit){toast("선택한 세부 스타일이 없습니다");return;}
  if((hit.pack.cards||[]).length<=1){toast("세부 스타일은 최소 1개 남아야 합니다");return;}
  const ok=await appModalConfirm({title:"세부 스타일 삭제",message:"'"+hit.pack.name+" · "+hit.card.name+"' 세부 스타일을 삭제할까요?",okText:"삭제",danger:true});
  if(!ok){toast("삭제를 취소했습니다");return;}
  hit.pack.cards=hit.pack.cards.filter(c=>c!==hit.card);
  state.funPackActive="";
  saveFunPrograms();renderFunPack(hit.pack.id);
  toast("세부 스타일 삭제: "+hit.card.name);
}

/* ---------- 누끼 보관함: 내 누끼 저장 + 기본 내장 스티커(106종) ---------- */
state.cutLibrary=loadStore(V168_CUT_LIB_KEY,[]).filter(x=>x&&typeof x==="object"&&x.id&&x.dataUrl);
state.cutLibTarget=state.cutLibTarget||"news";
function saveCutToLibrary(){
  const src=state.work||state.img;
  if(!src){toast("먼저 누끼·변환 탭에서 사진을 열고 누끼를 딴 뒤 저장하세요");return;}
  const d=new Date();
  const autoName="누끼 "+(d.getMonth()+1)+"/"+d.getDate()+" "+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");
  const baseName=(state.name&&state.name!=="image")?String(state.name).replace(/\.[^.]+$/,""):autoName;
  appModalPrompt({title:"누끼 보관함 저장",message:"보관함에 저장할 이름을 입력하세요 (비우면 자동 이름)",value:baseName,placeholder:"예: 우리 기자 누끼",okText:"저장"}).then(async nm=>{
    if(nm==null)return;
    const name=String(nm).trim().slice(0,40)||autoName;
    let url=canvasToDataUrl(src);
    try{
      const im=await loadImageEl(url);
      const mx=512,k=Math.min(1,mx/Math.max(im.naturalWidth||1,im.naturalHeight||1));
      if(k<1){
        const c=mkCanvas(Math.max(1,Math.round(im.naturalWidth*k)),Math.max(1,Math.round(im.naturalHeight*k)));
        c.getContext("2d").drawImage(im,0,0,c.width,c.height);
        url=c.toDataURL("image/png");
      }
    }catch(e){}
    const list=loadStore(V168_CUT_LIB_KEY,[]).filter(x=>x&&typeof x==="object"&&x.id&&x.dataUrl);
    const item={id:"uc"+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name,dataUrl:url,addedAt:Date.now()};
    list.unshift(item);
    const ok=saveStore(V168_CUT_LIB_KEY,list.slice(0,60));
    state.cutLibrary=ok?loadStore(V168_CUT_LIB_KEY,[]).filter(x=>x&&x.id&&x.dataUrl):list.slice(0,60);
    if(!ok){toast("⚠ 누끼 보관함에 저장하지 못했습니다 — 저장 공간이 부족합니다. 오래된 항목을 삭제해 주세요");return;}
    toast("💾 누끼 보관함에 저장했습니다: "+name+" (내 누끼 "+state.cutLibrary.length+"개)");
    if($("cutLibraryModal")&&!$("cutLibraryModal").hidden)renderCutLibrary();
  });
}
function removeUserCut(id){
  const list=loadStore(V168_CUT_LIB_KEY,[]).filter(x=>x&&x.id&&x.id!==id);
  saveStore(V168_CUT_LIB_KEY,list);
  state.cutLibrary=list;
  renderCutLibrary();
  toast("누끼 보관함에서 삭제했습니다");
}
function cutLibInsertTarget(){
  const p=activePage();
  if(p==="news"||p==="fun"||p==="thumb")return p;
  return state.cutLibTarget||"news";
}
function insertCutLibraryItem(item){
  if(!item)return;
  const target=cutLibInsertTarget();
  state.cutLibTarget=target;
  const url=item.user?item.dataUrl:(window.livecgStickerDataUrl?window.livecgStickerDataUrl(item.id,256):"");
  if(!url){toast("스티커 이미지를 만들지 못했습니다");return;}
  const modal=$("cutLibraryModal");if(modal)modal.hidden=true;
  if(target==="thumb"){
    if(!$("page-thumb").classList.contains("on"))openPage("thumb");
    addThumbCutout(url,false).then(el=>{if(el)toast("📚 '"+item.name+"'을(를) 썸네일 스티커로 추가했습니다 — 끌어서 이동·모서리로 크기·회전(°) 조절");});
    return;
  }
  if(!$("page-"+target).classList.contains("on"))openPage(target);
  addImageElementToType(target,url,false).then(el=>{
    if(el)toast("📚 '"+item.name+"'을(를) "+(target==="fun"?"예능자막":"뉴스자막")+" 작업창에 추가했습니다 — 끌어서 이동·모서리로 크기·회전(°) 조절");
  });
}
function renderCutLibrary(){
  const grid=$("cutLibGrid");if(!grid)return;
  const catSel=$("cutLibCat"),search=$("cutLibSearch");
  const cats=(window.LIVECG_STICKER_CATEGORIES||[]).slice();
  if(catSel&&!catSel.dataset.filled){
    catSel.innerHTML='<option value="all">전체 카테고리</option><option value="user">💾 내 누끼</option>';
    cats.forEach(c=>{const o=document.createElement("option");o.value=c;o.textContent=c;catSel.appendChild(o);});
    catSel.dataset.filled="1";
  }
  const cat=catSel?catSel.value:"all";
  const q=search?String(search.value||"").trim().toLowerCase():"";
  const users=state.cutLibrary||[];
  const builtins=window.LIVECG_BUILTIN_STICKERS||[];
  grid.innerHTML="";
  let shown=0;
  const mkCard=(name,src,onClick,delFn)=>{
    const b=document.createElement("button");b.type="button";b.className="cutlib-item";
    const img=document.createElement("img");img.src=src;img.alt=name;
    const sp=document.createElement("span");sp.textContent=name;
    b.append(img,sp);
    if(delFn){
      const del=document.createElement("button");del.type="button";del.className="cutlib-del";del.textContent="×";del.title="이 누끼 삭제";
      del.addEventListener("click",ev=>{ev.stopPropagation();delFn();});
      b.appendChild(del);
    }
    b.addEventListener("click",onClick);
    grid.appendChild(b);shown++;
  };
  const addTitle=t=>{const d=document.createElement("div");d.className="cutlib-cat-title";d.textContent=t;grid.appendChild(d);};
  if(cat==="all"||cat==="user"){
    const list=users.filter(u=>!q||String(u.name||"").toLowerCase().includes(q)||"내 누끼".includes(q));
    if(list.length){
      if(cat==="all")addTitle("💾 내 누끼 ("+list.length+")");
      for(const u of list)mkCard(u.name,u.dataUrl,()=>insertCutLibraryItem(Object.assign({user:true},u)),()=>removeUserCut(u.id));
    }
  }
  if(cat!=="user"){
    const catList=cat==="all"?cats:[cat];
    for(const c of catList){
      const list=builtins.filter(d=>d.cat===c&&(!q||String(d.name).toLowerCase().includes(q)||String(d.cat).toLowerCase().includes(q)||String(d.glyph||"").includes(q)));
      if(!list.length)continue;
      if(cat==="all")addTitle(c+" ("+list.length+")");
      for(const d of list){
        const url=window.livecgStickerDataUrl?window.livecgStickerDataUrl(d,128):"";
        mkCard(d.name,url,()=>insertCutLibraryItem({id:d.id,name:d.name,def:d}));
      }
    }
  }
  const cnt=$("cutLibCount");
  if(cnt)cnt.textContent="표시 "+shown+"종 · 내 누끼 "+users.length+"개 + 기본 내장 "+builtins.length+"종";
}
function openCutLibraryModal(){
  const p=activePage();
  if(p==="news"||p==="fun"||p==="thumb")state.cutLibTarget=p;
  const modal=$("cutLibraryModal");if(!modal)return;
  const catSel=$("cutLibCat");if(catSel){catSel.value="all";}
  const sr=$("cutLibSearch");if(sr)sr.value="";
  renderCutLibrary();
  modal.hidden=false;
  setTimeout(()=>{try{if(sr)sr.focus();}catch(e){}},30);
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
  let d=null;
  try{d=await cgPost("/api/cg/clear",{fade:+$("cgFade").value});}
  catch(err){state.cgLastError=String(err&&err.message||err);}
  state.cgPgm=-1;state.cgPgmId=null;state.cgPgmHeld=null;state.cgPgmLast=null;
  if(typeof scrollSeqReset==="function")scrollSeqReset();
  renderScenes();drawCgPvw();if(d)cgStatusText(d);
  toast("화면을 비웠습니다 (투명) — 자동 넘김도 꺼졌습니다");
}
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
  return {ok:true,pushed,clock:false,weather:false,scroll:"idle",pgm:null,autoOff:true};
}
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

/* ---------- B5: 설정 템플릿 변환 · 폰트 · 바로가기 자동 유지 ---------- */
function rebindBtnV168(id,fn){
  const b=$(id);if(!b)return null;
  const nb=b.cloneNode(true);
  b.parentNode.replaceChild(nb,b);
  nb.addEventListener("click",fn);
  return nb;
}
function bindClickV168(id,fn){const b=$(id);if(b)b.addEventListener("click",fn);}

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
