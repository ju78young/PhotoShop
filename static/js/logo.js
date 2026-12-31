"use strict";
/* LiveCG Studio v1.7.0 — logo.js (로고송출 전용 파이프라인)
   로고 전용 DeckLink Fill/Key(LOGO_OUT) 제어, 로고 목록·세트·편집·우클릭 메뉴, 크로스페이드,
   시계·날씨 레이어(F7/F8 이관), 플레이리스트·겹침 표시, 기본 로고 시드·마이그레이션을 담는다. */
function logoStyleSave(){saveStore("photoshop-logo-style",state.logoStyle||{});}
function logoFadeMs(){const n=+state.logoCrossfadeSec;if(!isFinite(n))return 450;return Math.max(0,Math.min(3000,Math.round(n*1000)));}
function setLogoCrossfadeSec(v){
  const n=Math.max(0,Math.min(3,Math.round((+v||0)*20)/20));
  state.logoCrossfadeSec=n;saveStore(LOGO_XFADE_KEY,n);
  const el=$("logoCrossfadeSec");if(el&&document.activeElement!==el)el.value=String(n);
  return n;
}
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
/* ---------- 누끼 → 예능/뉴스자막 원클릭 전달 ---------- */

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
function armWeatherRefresh(){
  if(weatherRefreshTimer){clearInterval(weatherRefreshTimer);weatherRefreshTimer=null;}
  const min=weatherConfig().intervalMin;
  weatherRefreshTimer=setInterval(()=>{if($("ovWeatherOn")&&$("ovWeatherOn").checked)fetchWeather(false,false);},min*60*1000);
}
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
    try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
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
    try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
  }
  return changed;
}
function logoPgmItem(){return logoItemById(state.logoPgmId);}function logoIsUbc(it){return !!(it&&(it.kind==="ubc"||it.kind==="ubcweather"));}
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
function logoDefaultOverrides(){const o=loadStore(LOGO_TPL_OVERRIDES_KEY,{});return (o&&typeof o==="object"&&!Array.isArray(o))?o:{};}
function logoDefaultOverridesSave(o){saveStore(LOGO_TPL_OVERRIDES_KEY,o||{});}
function logoDefaultTemplate(key){
  const def=DEFAULT_LOGO_PRESETS.find(v=>v.key===key);if(!def)return null;
  const ov=logoDefaultOverrides()[key];
  return Object.assign({},def,(ov&&typeof ov==="object")?ov:{},{key});
}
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
function logoOutSaveSettings(){
  const v=id=>{const e=$(id);return e?(e.type==="checkbox"?!!e.checked:e.value):undefined;};
  const o={fill:v("logoOutFill")||"",key:v("logoOutKey")||"",format:v("logoOutFormat")||"1080i59.94",shaped:v("logoOutShaped")||"shaped",invert:!!v("logoOutInvert")};
  state.logoOut.fill=o.fill;state.logoOut.key=o.key;state.logoOut.format=o.format;
  saveStore(LOGO_OUT_KEY,o);
}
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
  try{if(typeof engineSyncSoon==="function")engineSyncSoon();}catch(e){}
}
function logoOutStatusText(d){
  if(!d)return;
  /* v1.8.2: 서버 상태에 casparcg_active 가 오면 송출 엔진 모드를 기억 — CasparCG 는 로고 레이어(30)에 스크롤을 합성하지 않는다 */
  if("casparcg_active" in d)state.engineMode=d.casparcg_active?"casparcg":"native";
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
/* =====================================================================
   v1.8.2 — 로고송출 스크롤 띠 합성
   · 활성 스크롤(state.scrollSeq 이 lead/playing)을 로고송출 출력(LOGO_OUT)·PGM 미리보기에 합성한다.
   · CasparCG 모드는 레이어 20 이 스크롤을 따로 송출하므로 로고 출력(레이어 30)에는 넣지 않는다.
   · 자체 엔진에서 방송송출(CG)이 지금 같은 스크롤 장면을 내보내는 중이면 LOGO_OUT 에는 겹쳐 그리지 않는다.
   ===================================================================== */
function logoScrollActiveScene(){
  const sq=state.scrollSeq||{};
  if(!sq.sceneId||sq.phase==="idle"||sq.phase==="out")return null;
  if(!Array.isArray(state.scenes))return null;
  return state.scenes.find(sc=>sc&&sc.id===sq.sceneId&&sc.type==="scroll")||null;
}
function logoOutScrollShouldDraw(scene){
  if(!scene)return false;
  if(state.engineMode==="casparcg"||state.logoOut&&state.logoOut.caspar)return false;
  if(state.cgRunning&&state.cgPgmId===scene.id)return false;
  return true;
}
function drawLogoScrollComposite(x,now,forOutput){
  const sc=logoScrollActiveScene();
  if(!sc)return false;
  if(forOutput&&!logoOutScrollShouldDraw(sc))return false;
  let ok=false;
  x.save();
  try{
    drawScrollScene(null,now==null?Date.now():now,{sceneId:sc.id,fields:sc.fields||{},ctx:x});
    ok=true;
  }catch(e){}finally{x.restore();}
  return ok;
}
function composeLogoOutput(now,opts){
  opts=opts||{};
  const c=mkCanvas(1920,1080),x=c.getContext("2d");
  const t=now==null?Date.now():now;
  /* v1.6.12: 매 프레임 완전히 clearRect 한 뒤 현재 PGM 로고 하나만 그린다 — 이전 로고 잔상·겹침 없음
     v1.6.14: 로고 + (이관된) 시계·날씨 레이어 합성 · 전환 중 크로스페이드 동일 적용
     v1.8.2: 활성 스크롤 띠를 하단에 합성(opts.scroll===false 로 끌 수 있음) */
  x.clearRect(0,0,1920,1080);
  if(state.logoMaster!==false)drawLogoActiveFrame(x,t);
  drawLogoClockWeatherLayers(x,t);
  if(opts.scroll!==false)drawLogoScrollComposite(x,t,true);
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
  const t0=performance.now();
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
      /* v1.8.4: 활성 스크롤이 로고 출력에 합성되는 동안은 이전 프레임이 끝나는 즉시
         적응 간격(16~50ms, 소요 시간 기반)으로 다음 프레임을 보낸다 — 50ms(20fps) 제한 해제 */
      else if(!document.hidden&&Date.now()>=(+state.logoOut.fadeUntil||0)&&!state.logoOut.toggling&&logoOutScrollPaceActive()){
        const dur=performance.now()-t0;
        logoOutScrollPaceAfter(dur);
        const wait=Math.max(0,(+state.logoOut.scrollInterval||LOGO_SCROLL_FRAME_MIN_MS)-dur);
        state.logoOut.scrollNextAt=performance.now()+wait;
        setTimeout(()=>{try{logoOutTick();}catch(e){}},wait);
      }
    }else if(gen!==(+state.logoOut.generation||0)){state.logoOut.pendingPush=null;}
  }
}
/* ---------- v1.8.4: 로고 출력 스크롤 프레임 페이싱 ---------- */
const LOGO_SCROLL_FRAME_MIN_MS=16, LOGO_SCROLL_FRAME_IDLE_MS=50, LOGO_SCROLL_FRAME_OVERLOAD_MS=33;
function logoOutScrollPaceActive(){
  const sc=logoScrollActiveScene();
  return !!(sc&&logoOutScrollShouldDraw(sc));
}
function logoOutScrollPaceAfter(dur){
  const cur=+state.logoOut.scrollInterval||LOGO_SCROLL_FRAME_MIN_MS;
  if(dur>LOGO_SCROLL_FRAME_OVERLOAD_MS)state.logoOut.scrollInterval=Math.min(LOGO_SCROLL_FRAME_IDLE_MS,Math.max(cur*1.2,dur+4));
  else if(dur>LOGO_SCROLL_FRAME_MIN_MS)state.logoOut.scrollInterval=Math.min(cur,dur);
  else state.logoOut.scrollInterval=Math.max(LOGO_SCROLL_FRAME_MIN_MS,cur-2);
}
function logoItemFastAnimated(it){return !!(it&&it.src&&(isGifSrc(it.src)||(typeof isVideoSrc==="function"&&isVideoSrc(it.src))));}
function logoItemLiveAnimated(it){return !!(it&&((it.kind==="ubc"&&it.clock)||it.kind==="ubcweather"));}
function logoOutAnimated(){
  if(state.logoPlay.playing)return true;
  if(logoClockLayerOn()||logoWeatherLayerOn())return true;
  if(logoScrollActiveScene())return true;   /* v1.8.2: 활성 스크롤이 로고송출에 합성되는 동안 계속 갱신 */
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
  /* v1.8.2: 활성 스크롤이 로고 출력에 합성되는 동안은 매 틱 새 프레임을 보내 흐르게 한다
     v1.8.4: 50ms 틱 위에서 logoOutPush 완료 후 적응 간격(16~50ms) 타이머가 다음 프레임을 보낸다 */
  const scrScene=logoScrollActiveScene();
  if(scrScene&&logoOutScrollShouldDraw(scrScene)){
    if(performance.now()>=(+state.logoOut.scrollNextAt||0))logoOutPush(0);
    return;
  }
  state.logoOut.scrollNextAt=0;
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
    const scrollScene=logoScrollActiveScene();
    if(!fading){
      list=(state.logoMaster!==false)?logoActiveList(t):[];
      if(state.logoMaster!==false)drawLogoActiveFrame(x,t);
      drawLogoClockWeatherLayers(x,t);
      if(!list.length&&!logoClockLayerOn()&&!logoWeatherLayerOn()&&!scrollScene){
        x.fillStyle="#6d7f95";x.font=`700 40px ${fontFamily("Pretendard")}`;x.textAlign="center";x.textBaseline="middle";
        x.fillText(state.logoMaster===false?"로고 표시 OFF":"PGM 없음 — [TAKE]를 누르면 여기로 나갑니다",960,540);
      }
    }else{
      try{list=(state.logoMaster!==false)?logoActiveList(t):[];}catch(e){list=[];}
    }
    /* v1.8.2: 활성 스크롤 띠를 PGM 미리보기에도 합성 — 자체 엔진·CasparCG 모드 모두 */
    drawLogoScrollComposite(x,t,false);
    drawSafeAreaGuide(x,1920,1080);
    const nm=$("logoPgmName");
    if(nm){
      const scrTag=scrollScene?" + 스크롤":"";
      if(state.logoMaster===false)nm.textContent="로고 표시 OFF"+scrTag;
      else if(!list.length)nm.textContent=(([logoClockLayerOn()?"시계":null,logoWeatherLayerOn()?"날씨":null].filter(Boolean).join(" · ")||(scrollScene?"스크롤":"송출 로고 없음"))+(scrollScene?" + 스크롤":""));
      else nm.textContent=list.map(it=>{const i=items.indexOf(it);return (i>=0?(i+1)+"번 ":"")+(it.name||"로고");}).join(" · ")+((logoClockLayerOn()||logoWeatherLayerOn())?" + "+[logoClockLayerOn()?"시계":null,logoWeatherLayerOn()?"날씨":null].filter(Boolean).join("·"):"")+scrTag;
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
  try{updateLogoScrollPanelUI(t);}catch(e){}
}
/* =====================================================================
   v1.8.2 — 📜 스크롤 송출 (🏷️ 로고송출 탭)
   · ↔ 스크롤 탭에서 만든 스크롤 장면(state.scenes 의 type==="scroll")을 그대로 읽어 선택만 한다.
   · [▶ 스크롤 ON] → logoScrollStart() → 로고 출력·PGM 미리보기에 띠 합성 → 반복(기본 2회) 후 자동 OFF.
   · 제작·편집은 ↔ 스크롤 탭, 방송송출의 PGM/PVW + Space 스크롤은 그대로 유지.
   ===================================================================== */
function logoScrollScenes(){
  return (state.scenes||[]).filter(sc=>sc&&sc.type==="scroll");
}
function logoScrollRepeatOf(sc){
  return Math.max(1,Math.min(5,Math.round(+(((sc&&sc.fields)||{}).scRepeat)||2)));
}
function logoScrollSelectedScene(){
  const list=logoScrollScenes();
  if(state.logoScrollSel&&!list.some(s=>s.id===state.logoScrollSel))state.logoScrollSel=null;
  if(!state.logoScrollSel&&list.length)state.logoScrollSel=list[0].id;
  return list.find(s=>s.id===state.logoScrollSel)||null;
}
function logoScrollIsActive(){
  const sq=state.scrollSeq||{};
  return !!(sq.sceneId&&(sq.phase==="playing"||sq.phase==="lead")&&logoScrollScenes().some(s=>s.id===sq.sceneId));
}
/* v1.8.5: 스크롤 한 개의 미리보기 요약 — 제목(첫 줄) · 본문 전체 · 라벨·속도·글자 크기·방향·반복 */
function logoScrollSummaryOf(sc){
  const f=(sc&&sc.fields)||{};
  const raw=String(f.ovTickerText==null?"":f.ovTickerText);
  const flat=raw.replace(/\s+/g," ").trim();
  const bits=[];
  bits.push("라벨 "+(String(f.scLabel||"").trim()||"-"));
  bits.push("속도 "+(f.scSpeed||5));
  bits.push("글자 "+(f.scSize||56)+"px");
  bits.push(f.scDir==="right"?"→ 오른쪽":"← 왼쪽");
  bits.push("반복 "+logoScrollRepeatOf(sc)+"회");
  return {title:sceneTitle(sc),text:raw.trim()||flat,flat,meta:bits.join(" · ")};
}
/* v1.8.6: 전체 목록 모달(#logoScrollList) — 내용 미리보기와 선택만 */
function renderLogoScrollModal(){
  const box=$("logoScrollList");if(!box)return;
  const list=logoScrollScenes();
  logoScrollSelectedScene();
  box.innerHTML="";
  const cnt=$("lspCount");if(cnt)cnt.textContent=list.length+"개";
  if(!list.length){
    const e=document.createElement("p");e.className="ls-empty";
    e.textContent="↔ 스크롤 탭에서 만든 스크롤이 없습니다 — 스크롤 탭에서 [＋ 새 스크롤 추가]로 먼저 만드세요.";
    box.appendChild(e);
  }else{
    list.forEach((sc,i)=>{
      const s=logoScrollSummaryOf(sc);
      const row=document.createElement("button");row.type="button";row.className="ls-row";row.dataset.id=sc.id;
      row.title=(i+1)+"번 스크롤 — 누르면 선택만 · 두 번 누르면 선택하고 닫기 (송출은 로고송출 화면의 [▶ 스크롤 ON], 제작·편집은 ↔ 스크롤 탭)";
      const head=document.createElement("span");head.className="ls-head";
      const num=document.createElement("span");num.className="ls-num";num.textContent=String(i+1).padStart(2,"0");
      const txt=document.createElement("span");txt.className="ls-text";txt.textContent=s.title;
      const rep=document.createElement("span");rep.className="ls-rep";rep.textContent=logoScrollRepeatOf(sc)+"회";
      head.append(num,txt,rep);
      const body=document.createElement("span");body.className="ls-body";body.textContent=s.text||"(문구 없음)";
      const meta=document.createElement("span");meta.className="ls-meta";meta.textContent=s.meta;
      row.append(head,body,meta);
      box.appendChild(row);
    });
  }
}
/* v1.8.6: 로고송출 화면 📜 스크롤 카드 — 로고 세트처럼 3개까지 바로 보인다(선택된 것이 4번째 이후면 그 카드를 끼워 넣어 보여 준다) */
function renderLogoScrollCards(){
  const box=$("logoScrollCards");if(!box)return;
  const list=logoScrollScenes();
  const sel=logoScrollSelectedScene();
  box.innerHTML="";
  if(!list.length){
    const e=document.createElement("p");e.className="ls-empty";
    e.textContent="↔ 스크롤 탭에서 [＋ 새 스크롤 추가]로 먼저 만드세요.";
    box.appendChild(e);
    return;
  }
  let shown=list.slice(0,3);
  if(sel&&shown.indexOf(sel)<0)shown=shown.slice(0,2).concat([sel]);
  shown.forEach(sc=>{
    const i=list.indexOf(sc), s=logoScrollSummaryOf(sc);
    const row=document.createElement("div");row.className="lsc-row";row.dataset.id=sc.id;
    const use=document.createElement("button");use.type="button";use.className="lsc-use";
    use.title=(i+1)+"번 스크롤 — 누르면 선택만 (송출은 [▶ 스크롤 ON]) · 두 번 누르면 ↔ 스크롤 탭에서 편집";
    const head=document.createElement("span");head.className="ls-head";
    const num=document.createElement("span");num.className="ls-num";num.textContent=String(i+1).padStart(2,"0");
    const txt=document.createElement("span");txt.className="ls-text";txt.textContent=s.title;
    const rep=document.createElement("span");rep.className="ls-rep";rep.textContent=logoScrollRepeatOf(sc)+"회";
    head.append(num,txt,rep);
    const body=document.createElement("span");body.className="ls-body";body.textContent=s.text||"(문구 없음)";
    const meta=document.createElement("span");meta.className="ls-meta";meta.textContent=s.meta;
    use.append(head,body,meta);
    const edit=document.createElement("button");edit.type="button";edit.className="lsc-edit";edit.textContent="✏";
    edit.title="↔ 스크롤 탭에서 이 스크롤 편집 — 편집 중에는 미리보기가 정지합니다";
    edit.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();logoScrollEditScene(sc.id);});
    row.append(use,edit);
    box.appendChild(row);
  });
}
/* v1.8.6: 로고송출 화면의 편집 버튼(✏)·카드 두 번 클릭 — 기존 ↔ 스크롤 탭 편집기로 넘긴다(편집 중 재생 금지 규칙 그대로) */
function logoScrollEditScene(id){
  const list=logoScrollScenes();
  const scene=list.find(s=>s.id===id);
  if(!scene){toast("편집할 스크롤을 찾지 못했습니다");return false;}
  state.logoScrollSel=scene.id;
  closeLogoScrollPicker();
  const gi=(state.scenes||[]).indexOf(scene);
  if(gi<0)return false;
  try{
    if(typeof loadSceneIntoProd==="function")loadSceneIntoProd(gi);
    else openPage("scroll");
  }catch(e){return false;}
  return true;
}
function renderLogoScrollPanel(){
  renderLogoScrollCards();
  renderLogoScrollModal();
  updateLogoScrollPanelUI(undefined,true);
}
function updateLogoScrollPanelUI(now,reveal){
  const active0=logoScrollIsActive();
  const sq0=state.scrollSeq||{};
  const cards=$("logoScrollCards");
  if(cards){
    [...cards.querySelectorAll(".lsc-row")].forEach(row=>{
      row.classList.toggle("on-sel",row.dataset.id===state.logoScrollSel);
      row.classList.toggle("onair",!!(active0&&sq0.sceneId===row.dataset.id));
    });
  }
  const box=$("logoScrollList");
  if(box){
    [...box.querySelectorAll(".ls-row")].forEach(row=>row.classList.toggle("on-sel",row.dataset.id===state.logoScrollSel));
    if(reveal){const on=box.querySelector(".ls-row.on-sel");if(on)try{on.scrollIntoView({block:"nearest",inline:"nearest"});}catch(e){}}
  }
  const btn=$("btnLogoScrollOn"),st=$("logoScrollStatus"),mbtn=$("lspScrollOn"),pick=$("btnLogoScrollPick"),
        sum=$("logoScrollSelInfo"),lspSel=$("lspSelInfo");
  const active=logoScrollIsActive();
  const listAll=logoScrollScenes();
  if(btn){
    btn.classList.toggle("onair",active);
    btn.textContent=active?"■ 스크롤 OFF (정지)":"▶ 스크롤 ON";
    btn.title=active?"재생 중인 스크롤을 즉시 멈추고 로고송출 화면에서 뺩니다":"선택한 스크롤을 로고송출(PGM 미리보기·로고 출력)에 합성해 재생합니다 — 정해진 횟수(기본 2회) 후 자동으로 빠집니다";
    btn.disabled=!active&&!listAll.length;
  }
  if(mbtn){
    /* v1.8.6: 선택창의 버튼은 '선택만' — 송출(ON)은 로고송출 화면의 [▶ 스크롤 ON] 버튼으로만 한다 */
    mbtn.classList.remove("onair");
    const mtxt="✔ 선택";
    if(mbtn.textContent!==mtxt)mbtn.textContent=mtxt;
    mbtn.disabled=!listAll.length;
  }
  if(pick){
    const ptx="📜 스크롤 목록 전체 ("+listAll.length+"개) ▾";
    if(pick.textContent!==ptx)pick.textContent=ptx;
    pick.disabled=!listAll.length;
  }
  if(st){
    if(active){
      const sq=state.scrollSeq||{};
      const info=scrollSeqStatusOf(now==null?Date.now():now);
      const sc=logoScrollScenes().find(s=>s.id===sq.sceneId);
      const reps=info.repeats||sq.repeats||logoScrollRepeatOf(sc)||2;
      st.textContent=(info.phase==="lead"?"대기 중":Math.max(1,info.pass||1)+"/"+reps+"회 재생 중")+" · 자동 OFF";
    }else{
      const sel=logoScrollSelectedScene();
      st.textContent=sel?(logoScrollRepeatOf(sel)+"회 송출 후 자동 OFF"):"↔ 스크롤 탭에서 먼저 만드세요";
    }
  }
  const sel=logoScrollSelectedScene();
  const selNo=sel?listAll.indexOf(sel)+1:0;
  /* 현재 선택된 스크롤 — 제목 + 내용 한 줄 요약 */
  let sumTxt="선택한 스크롤 없음 — 아래 목록에서 고르세요";
  if(sel){
    const ss=logoScrollSummaryOf(sel);
    sumTxt=selNo+"번 · "+ss.title+" — "+ss.flat;
  }
  if(sum&&sum.textContent!==sumTxt)sum.textContent=sumTxt;
  if(sum)sum.title=sumTxt;
  const lspTxt=sel?("선택: "+selNo+"번 · "+sceneTitle(sel)):"선택한 스크롤 없음";
  if(lspSel&&lspSel.textContent!==lspTxt)lspSel.textContent=lspTxt;
  /* v1.8.6: 상단 툴바 📜 스크롤 ON/OFF 칩을 지금 로고송출 스크롤 상태와 바로 맞춘다 */
  try{if(typeof window.__liveDataRefreshPanel==="function")window.__liveDataRefreshPanel();}catch(e){}
}
function openLogoScrollPicker(){
  const m=$("logoScrollPicker");if(!m)return;
  renderLogoScrollPanel();
  m.hidden=false;
  const on=$("logoScrollList")&&$("logoScrollList").querySelector(".ls-row.on-sel");
  if(on)try{on.scrollIntoView({block:"nearest"});}catch(e){}
}
function closeLogoScrollPicker(){const m=$("logoScrollPicker");if(m)m.hidden=true;}
function logoScrollPickerConfirm(){
  /* v1.8.6: 목록에서 고른 스크롤을 '선택만' 하고 닫는다 — 여기서 송출(ON)하지 않는다 */
  logoScrollSelectedScene();
  closeLogoScrollPicker();
  try{updateLogoScrollPanelUI(undefined,true);}catch(e){}
  try{renderLogoScrollPanel();}catch(e){}
  try{const sel=logoScrollSelectedScene();if(sel&&typeof toast==="function")toast("'"+sceneTitle(sel)+"' 선택됨 — 송출은 로고송출 화면의 [▶ 스크롤 ON] 버튼으로");}catch(e){}
  return false;
}
function logoScrollToggle(){
  if(logoScrollIsActive())return logoScrollStop();
  const sel=logoScrollSelectedScene();
  if(!sel){toast("↔ 스크롤 탭에서 스크롤을 먼저 만드세요");return false;}
  return logoScrollStart(sel.id);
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
  /* v1.8.2: 📜 스크롤 송출 패널 — 목록 선택 + [▶ 스크롤 ON / ■ 스크롤 OFF] */
  if($("btnLogoScrollOn"))$("btnLogoScrollOn").addEventListener("click",()=>{try{logoScrollToggle();}catch(e){}});
  if($("logoScrollList"))$("logoScrollList").addEventListener("click",e=>{const row=e.target&&e.target.closest?e.target.closest(".ls-row"):null;if(row){state.logoScrollSel=row.dataset.id;updateLogoScrollPanelUI(undefined,true);}});
  /* v1.8.6: 로고송출 화면 📜 스크롤 카드 — 클릭=선택만, ✏(또는 두 번 클릭)=↔ 스크롤 탭에서 편집 */
  if($("logoScrollCards")){
    $("logoScrollCards").addEventListener("click",e=>{
      if(e.target&&e.target.closest&&e.target.closest(".lsc-edit"))return;
      const row=e.target&&e.target.closest?e.target.closest(".lsc-row"):null;
      if(!row)return;
      state.logoScrollSel=row.dataset.id;
      updateLogoScrollPanelUI(undefined,true);   /* 선택만 — 송출(ON)은 [▶ 스크롤 ON] 버튼으로 */
      renderLogoScrollPanel();
    });
    $("logoScrollCards").addEventListener("dblclick",e=>{
      if(e.target&&e.target.closest&&e.target.closest(".lsc-edit"))return;
      const row=e.target&&e.target.closest?e.target.closest(".lsc-row"):null;
      if(!row)return;
      logoScrollEditScene(row.dataset.id);
    });
  }
  if($("logoScrollList"))$("logoScrollList").addEventListener("dblclick",e=>{const row=e.target&&e.target.closest?e.target.closest(".ls-row"):null;if(!row)return;state.logoScrollSel=row.dataset.id;updateLogoScrollPanelUI(undefined,true);closeLogoScrollPicker();});  /* v1.8.6: 두 번 누르기는 선택만 하고 닫는다 — 바로 송출(ON)하지 않는다 */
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
  syncLogoMasterUI();renderLogoDefaultButtons();syncLogoModeUI();renderLogoList();loadLogoEditor();renderLogoPresets();syncLogoToolButtons();syncLogoOverlayRectInputs();renderLogoScrollPanel();drawLogoStage();
  updateLogoRemoteUI();
  try{refreshLogoOutStatus();}catch(e){}
  state.logoItems.forEach(it=>{if(it&&it.src)logoAspectFromSrc(it.src,()=>{if($("page-logo")&&$("page-logo").classList.contains("on"))drawLogoStage();try{drawCgPvw(true);}catch(e){}});});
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
