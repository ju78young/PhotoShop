"use strict";
/* LiveCG Studio v1.7.0 — core.js (공통 코어)
   기존 static/app.js(12,919줄)를 도메인별로 나눈 첫 모듈.
   상태·장면 id/PGM 상태 도우미, 캔버스·GIF·영상 그리기, 탭/모니터 크기/저장 공통, 세이프가드,
   부분 서식(spans), 폰트·저장소·설정·단축키, 앱 모달처럼 여러 도메인이 함께 쓰는 함수를 담는다.
   전역 함수 이름은 기존과 같아서 기존 호출부·테스트가 그대로 동작한다.
   실행문(상수 초기화·이벤트 배선·첫 그리기)은 boot.js 가 원래 순서대로 실행한다. */
function fontFamily(name){return `"${name||"Pretendard"}","Pretendard","Malgun Gothic",sans-serif`;}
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
/* ---------- 탭 ---------- */
function openPage(name){
  /* v1.8.5: ✂ 누끼·변환은 예능자막 탭 안쪽(서브탭)으로 들어갔다 — 상위 탭 표시는 '예능자막'을 켜 둔다 */
  const tabName=name==="cut"?"fun":name;
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x.dataset.page===tabName));
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("on",p.id==="page-"+name));
  if(typeof syncFunSubTabs==="function")syncFunSubTabs(name);
  /* v1.6.4: 모든 탭에 방송송출과 같은 다크 방송 콘솔 테마를 유지 */
  document.body.classList.add("bcast-mode");
  drawAll();
  if(name==="broadcast"&&typeof drawCgPvw==="function"){renderScenes();drawCgPvw();refreshCgStatus();updateAttrPanel();}
  if((name==="news"||name==="fun"||name==="scroll")&&typeof renderProdLists==="function"){renderProdLists();}
  if(name==="scroll"&&typeof scrollEditEnter==="function"){scrollEditEnter();drawCgPvw(true);}
  if(name!=="scroll")state.scrollPreviewPlay=null;   /* v1.8.5: 다른 탭으로 가면 편집 미리보기 재생은 끝낸다 */
  if(name==="cut"&&typeof drawCut==="function"){drawCut();}
  if(name==="news"&&typeof updateNewsLogoPreview==="function"){updateNewsLogoPreview();}
  if(name==="news"||name==="fun"||name==="scroll"){if(typeof syncProdStyleButtons==="function")syncProdStyleButtons();}
  if(name==="settings"&&typeof renderShortcutList==="function"){renderShortcutList();updateFontInfo();}
  if(name==="logo"&&typeof drawLogoStage==="function"){renderLogoList();loadLogoEditor();renderLogoPresets();if(typeof renderLogoScrollPanel==="function")renderLogoScrollPanel();drawLogoStage();if(typeof refreshLogoOutStatus==="function")refreshLogoOutStatus();if(typeof updateLogoRemoteUI==="function")updateLogoRemoteUI();setTimeout(()=>{try{fitCgMonitors($("logoCenter"));drawLogoStage();}catch(e){}},0);}
  setTimeout(()=>{if(typeof window.repositionSplitters==="function")window.repositionSplitters();
    if(typeof fitProdStageCanvases==="function")fitProdStageCanvases();},0);
}
function showPage(name){openPage(name);}
/* ---------- v1.8.5: 예능자막 탭 서브탭 — 🎉 예능자막 편집 / ✂ 누끼·변환 ----------
   상단 탭 바에서 누끼·변환 탭을 없애고 예능자막 안으로 넣었다. 누끼·변환은 페이지 id/page-cut 를 그대로 쓴다. */
function syncFunSubTabs(name){
  document.querySelectorAll("[data-funsub]").forEach(b=>{
    const sub=b.dataset.funsub;
    if(sub==="edit")b.classList.toggle("on",name==="fun");
    else if(sub==="cut")b.classList.toggle("on",name==="cut");
  });
}
function initFunSubTabs(){
  document.querySelectorAll("[data-funsub]").forEach(b=>{
    b.addEventListener("click",()=>openPage(b.dataset.funsub==="cut"?"cut":"fun"));
  });
}
/* ---------- 모니터 크기 설정 (1920x1080 / QHD / 4K UHD) ---------- */
function monitorModeForWidth(w){
  return w>=3200?"uhd":w>=2300?"qhd":w<=1450?"small":"fhd";
}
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
function newElementId(){elIdSeq++;return "e"+Date.now().toString(36)+"-"+elIdSeq.toString(36)+"-"+Math.random().toString(36).slice(2,5);}
function sceneEls(scene){
  if(!scene)return [];
  if(!Array.isArray(scene.elements))scene.elements=[];
  return scene.elements;
}
/* 그리기 함수가 쓰는 요소 배열: 렌더링 임시 지정 → 편집 장면 → 새 템플릿 초안 */
function currentElements(type){
  if(Array.isArray(state._renderElsOverride))return state._renderElsOverride;
  const sc=designScene(type);
  if(sc)return sceneEls(sc);
  if(!Array.isArray(state.draftEls[type]))state.draftEls[type]=[];
  return state.draftEls[type];
}
/* v1.7.0: 장면 데이터 객체에서 직접 그릴 때 쓰는 필드 맵 — 장면에 없는 값은 편집 기본값으로 채운다.
   (예전 applyScene 이 DOM 입력칸에 적용했던 것과 같은 값이 되도록 defaults 를 합친다.) */
function sceneFieldsForRender(scene){
  if(!scene)return null;
  const f=scene.fields||{};
  if(scene.type==="news"){
    const m=Object.assign({},NEWS_DEFAULTS,f);
    /* 기존 applyScene 은 자막 모양(nShape)도 장면 tpl 로 맞춰 그렸다 */
    if(scene.tpl&&["lower","sync","breaking","name","info","tornado","blank","converted"].includes(scene.tpl))m.nShape=scene.tpl;
    return m;
  }
  if(scene.type==="fun")return Object.assign({},FUN_DEFAULTS,f);
  if(scene.type==="thumb")return Object.assign({},THUMB_DEFAULTS,f);
  if(scene.type==="scroll"){
    let base={};
    try{base=scrollFieldsFromTemplate(scrollTemplate(scene.tpl));}catch(e){}
    return Object.assign({},base,f);
  }
  return Object.assign({},f);
}
/* 장면 렌더 중인 템플릿(모양/예능 프로그램/썸네일 위치) — 없으면 현재 편집 상태 값을 쓴다 */
function renderTplOr(fallback){
  return (typeof window!=="undefined"&&window.__lcgRenderTpl!=null)?window.__lcgRenderTpl:fallback;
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
/* ---------- 슬라이더/입력 공통 바인딩 ---------- */
function bindVal(id,labelId,suffix){
  const el=$(id);const show=()=>{$(labelId).textContent=el.value+(suffix||"");};
  el.addEventListener("input",show);show();
}
function collectFields(ids){
  const o={};for(const id of ids){const el=$(id);if(!el)continue;o[id]=el.type==="checkbox"?el.checked:el.value;}return o;
}
function applyFields(o,silent){
  if(!o)return;
  for(const [id,v] of Object.entries(o)){const el=$(id);if(!el)continue;
    if(el.type==="checkbox")el.checked=!!v;else if(el.type!=="file")el.value=v;
    if(!silent)el.dispatchEvent(new Event("input"));}
}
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
function storeFailKeySet(){
  try{
    if(typeof state==="undefined"||!state)return null;
    if(!(state.storeFailedKeys instanceof Set))state.storeFailedKeys=new Set();
    return state.storeFailedKeys;
  }catch(e){return null;}
}
/* v1.8.6: 저장 실패 상태를 토스트가 아니라 화면 배너(#storeSaveBar)로 계속 보여 준다.
   실패한 저장 키가 하나라도 남아 있으면 배너를 유지하고, 그 키가 다시 저장되면 사라진다. */
function updateStoreStatusUI(){
  try{
    const bar=$("storeSaveBar");if(!bar)return;
    const set=storeFailKeySet();
    const failed=!!(set&&set.size);
    if(typeof state!=="undefined"&&state)state.storeSaveFailed=failed;
    if(!failed){bar.hidden=true;return;}
    const msg=$("storeSaveMsg");
    if(msg){
      let t="⚠ 저장 공간 부족 — 바꾼 내용이 브라우저 저장소에 저장되지 않고 있습니다.";
      if(set.has("photoshop-scenes")){
        if(state&&state.storeBackupOk)t+=" 장면 목록은 서버 백업 파일에 자동 보관 중입니다.";
        else if(state&&state.storeBackupError)t+=" 서버 백업도 실패했습니다: "+(state.storeBackupError||"")+".";
        else t+=" 장면 목록을 서버 백업 파일에 보관하는 중입니다.";
      }
      t+=" 오래된 장면의 큰 이미지를 정리하거나 [💾 목록 저장]으로 백업하세요.";
      if(msg.textContent!==t)msg.textContent=t;
    }
    bar.hidden=false;
  }catch(e){}
}
function saveStore(key,v){
  const set=storeFailKeySet();
  try{
    localStorage.setItem(key,JSON.stringify(v));
    if(set&&set.delete(key))updateStoreStatusUI();
    else updateStoreStatusUI();
    return true;
  }
  catch(e){
    if(set)set.add(key);
    if(isQuotaError(e))handleStoreQuotaError(key,e);
    else{try{if(typeof state!=="undefined"&&state)state.lastStoreError=key+": "+String(e&&e.message||e);}catch(err){}}
    updateStoreStatusUI();
    return false;
  }
}
function shortcutModifierHeld(e){return !!(e&&(e.ctrlKey||e.altKey||e.metaKey));}
function normalizeKey(e){
  if(!e)return "";
  if(shortcutModifierHeld(e))return "";      // v1.8.6: 조합키(Ctrl/Alt/Meta)와 함께 누른 키는 단축키로 보지 않는다
  if(e.code==="Space"||e.key===" ")return "Space";
  if(e.key==="Escape"||e.key==="Esc")return "Escape";
  return e.key||"";
}
function shortcutDisplay(action){const k=SHORTCUTS[action]||SHORTCUT_DEFAULTS[action]||"";return k==="Escape"?"Esc":k;}
function matchShortcut(e,action){const a=SHORTCUTS[action];if(!a)return false;if(shortcutModifierHeld(e))return false;return normalizeKey(e)===a;}
/* v1.8.6: 열려 있는 대화상자(모달)가 있으면 송출 단축키·방향키를 가로채지 않는다.
   #appModal · #cutLibraryModal · #logoScrollPicker · #aiCgModal · #aiPreflightModal · 목록 확인창(listLoadModal)
   · 창 잠금(#windowLock.show) 등 .app-modal / role=dialog / role=alertdialog 가 실제로 보이는지 확인한다. */
function isModalDialogOpen(){
  try{
    const list=document.querySelectorAll(".app-modal,[role='dialog'],[role='alertdialog']");
    for(const el of list){
      if(!el||el.hidden)continue;
      if(el.closest&&el.closest("[hidden]"))continue;
      const cs=(typeof getComputedStyle==="function")?getComputedStyle(el):null;
      if(cs&&(cs.display==="none"||cs.visibility==="hidden"))continue;
      if(el.getClientRects&&el.getClientRects().length===0)continue;
      return true;
    }
  }catch(e){}
  return false;
}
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
  if($("btnNewsScrollScene"))$("btnNewsScrollScene").addEventListener("click",()=>addProdScrollScene());
  ["nsLabel","nsText","nsSpeed","nsDir","nsSize","nsAccent","nsBg","nsColor","scFont","scBold","scItalic","scLine","scStroke","scShadow","scSpacing","scAlign"].forEach(id=>{
    const el=$(id);if(el)el.addEventListener("input",()=>{
      /* v1.8.5: 편집 중에는 미리보기를 재생하지 않는다 — 재생 중이면 멈추고 정지 미리보기만 갱신 */
      if(typeof scrollProdFieldChanged==="function")scrollProdFieldChanged();
      else{syncProdValLabels();drawScrollPreview();syncProdStyleButtons();}
    });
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
  attachProdCanvasDrag($("cvScroll"),"scroll",()=>{state.scrollPreviewDirty=true;drawScrollPreview(true);});
  attachProdCanvasDrag($("cvThumb"),"thumb",()=>drawThumb());
  (function scrollProdAnim(){
    /* v1.8.4: ↔ 스크롤 제작 탭 미리보기도 rAF 주기(약 60fps)로 그린다 — 종전 33ms(약 30fps) 제한 해제.
       탭이 보일 때만 그리고, 창이 숨겨지면 rAF 가 브라우저에 의해 멈춘다. */
    let last=-1;
    function tick(t){
      if(t-last>=15){
        last=t;
        if(!document.hidden&&document.getElementById("page-scroll")&&$("page-scroll").classList.contains("on")&&$("cvScroll"))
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
function drawAll(){drawCut();drawPass();drawNews();drawFun();drawThumb();if(typeof drawScrollPreview==="function")drawScrollPreview();}
/* =====================================================================
   v1.6.4: 자막 디자인 도구(요소 추가·속성 편집) · 세이프가드 · 시계 디자인 ·
           우클릭 메뉴 · 클립보드 복사/붙여넣기
   ===================================================================== */
function activePage(){const el=document.querySelector(".page.on");return el?el.id.replace("page-",""):"";}
function elPrefix(type){return type==="fun"?"f":type==="thumb"?"t":"n";}
function inspectorEl(type,suffix){return $(elPrefix(type)+suffix);}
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
function persistScenes(){
  const ok=saveStore("photoshop-scenes",state.scenes);
  try{
    if(typeof state!=="undefined"&&state){
      state.scenesSavedAt=Date.now();
      if(ok)saveStore(SCENES_STAMP_KEY,state.scenesSavedAt);
      scheduleStoreBackup();
    }
  }catch(e){}
  const we=state.workEditing;
  if(we&&we.kind)saveWorkList(we.kind);
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
}
/* ---------- v1.8.6: 장면 목록 서버 자동 백업·복구 ----------
   localStorage 저장이 실패(할당량 초과)하거나 로컬 저장소를 통째로 잃어도,
   편집할 때마다(디바운스 0.8초) data\backups\store-backup.json 에 자동 보관한다.
   시작할 때 서버 백업이 로컬보다 최신이거나 로컬 장면이 비어 있으면 서버 백업에서 복구한다. */
const SCENES_STAMP_KEY="photoshop-scenes-saved-at";
let storeBackupTimer=null, storeBackupSending=false, storeBackupPending=false;
function scheduleStoreBackup(delay){
  try{
    if(typeof state==="undefined"||!state||state.storeBackupHold)return;
    if(storeBackupTimer)clearTimeout(storeBackupTimer);
    storeBackupTimer=setTimeout(()=>{storeBackupTimer=null;pushStoreBackup();},delay==null?800:delay);
  }catch(e){}
}
async function pushStoreBackup(){
  if(typeof state==="undefined"||!state||state.storeBackupHold)return false;
  if(typeof fetch!=="function")return false;
  if(storeBackupSending){storeBackupPending=true;return false;}
  storeBackupSending=true;
  try{
    const payload={kind:"livecg-store-backup",version:1,savedAt:+state.scenesSavedAt||Date.now(),scenes:state.scenes};
    const r=await fetch("/api/store-backup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    let d={};try{d=await r.json();}catch(e){}
    const ok=!!(r.ok&&d&&d.ok);
    state.storeBackupOk=ok;
    state.storeBackupError=ok?"":String((d&&d.message)||("HTTP "+r.status));
    state.storeBackupAt=Date.now();
    updateStoreStatusUI();
    return ok;
  }catch(e){
    state.storeBackupOk=false;state.storeBackupError=String(e&&e.message||e);
    updateStoreStatusUI();
    return false;
  }finally{
    storeBackupSending=false;
    if(storeBackupPending){storeBackupPending=false;scheduleStoreBackup(250);}
  }
}
async function restoreScenesFromServerBackup(manual){
  try{
    if(typeof fetch!=="function")return false;
    const r=await fetch("/api/store-backup");
    let d={};try{d=await r.json();}catch(e){}
    const b=d&&d.backup;
    if(!b||!Array.isArray(b.scenes)||!b.scenes.length)return false;
    const clean=b.scenes.filter(s=>s&&typeof s==="object"&&typeof SCENE_DEFS!=="undefined"&&SCENE_DEFS[s.type]).slice(0,SCENE_MAX);
    if(!clean.length)return false;
    const backupAt=+b.savedAt||0;
    if(!manual&&!state.bootScenesEmpty&&backupAt<=(+state.scenesSavedAt||0))return false;
    state.scenes=clean;
    if(typeof ensureSceneIds==="function")ensureSceneIds(state.scenes);
    if(typeof sceneIdSeqInit==="function")sceneIdSeqInit();
    state.scenesSavedAt=backupAt||Date.now();
    const saved=saveStore("photoshop-scenes",state.scenes);
    if(saved)saveStore(SCENES_STAMP_KEY,state.scenesSavedAt);
    if(typeof renderScenes==="function")renderScenes();
    if(typeof drawCgPvw==="function")drawCgPvw(true);
    try{toast((manual?"↩ 서버 백업에서 ":"🛟 서버 백업에서 ")+clean.length+"장을 복구했습니다");}catch(e){}
    return true;
  }catch(e){return false;}
}
async function initSceneBackupRestore(){
  let restored=false;
  try{restored=await restoreScenesFromServerBackup(false);}catch(e){}
  if(typeof state!=="undefined"&&state)state.storeBackupHold=false;
  if(!restored){try{scheduleStoreBackup(100);}catch(e){}}
}
