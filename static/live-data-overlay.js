/* LiveCG 실시간 데이터 송출 레이어 (feature/live-data-overlay)
   목적: 자막 제작 확장이 아니라 송출기 역할 강화.
   - 기존 로고(GIF/영상 포함)·시계(F7)·날씨(F8, Open-Meteo 주기 갱신·마지막 정상 값 유지)는 그대로 쓴다.
   - 여기에 ① 장면과 무관하게 계속 나가는 상시 스크롤 티커 레이어
            ② 정지 로고에도 움직임을 주는 로고 모션(둥실/맥동)
            ③ 로고·시계·날씨·스크롤 상태를 한곳에서 보는 데이터 송출 패널을 더한다.
   기존 플레이리스트·엔터 스탠바이·스페이스바 TAKE·키/필 출력 경로는 건드리지 않는다.
   합성은 기존 drawLogoClockWeatherLayers(로고 PVW/PGM·LOGO_OUT 공통) 뒤에 티커를 얹는 방식이다. */
(function(){
"use strict";
var KEY="photoshop-live-data-overlay";
var DEFAULTS={tickerOn:false,tickerLabel:"UBC",tickerText:"",tickerSpeed:5,
  tickerBg:"#0a1a33",tickerAccent:"#0b4ea2",tickerColor:"#ffffff",tickerSize:52,tickerAnim:"slide",tickerAnimMs:450,
  logoMotion:"none",motionAmp:8,
  captionOn:false,captionText:"",captionPos:"bottom",captionSize:64,
  captionColor:"#ffffff",captionBg:true,captionPresets:[],tickerPresets:[]};
function load(){
  try{var s=JSON.parse(localStorage.getItem(KEY)||"{}");return Object.assign({},DEFAULTS,s||{});}
  catch(e){return Object.assign({},DEFAULTS);}
}
var cfg=load();
function save(){try{localStorage.setItem(KEY,JSON.stringify(cfg));}catch(e){}}

/* ---- 순수 계산 (테스트 대상) ---- */
function tickerSpeedPx(speed){return Math.max(40,Math.min(600,(+speed||5)*36));}
function tickerOffset(now,startAt,span,speed){
  var sp=Math.max(1,+span||1);
  var elapsed=Math.max(0,(+now||0)-(+startAt||0));
  return ((elapsed/1000*tickerSpeedPx(speed))%sp+sp)%sp;
}
function motionTransform(motion,now,amp){
  var a=Math.max(0,Math.min(40,+amp||0)),t=(+now||0)/1000;
  if(motion==="float")return {dx:0,dy:Math.sin(t*1.6)*a,scale:1};
  if(motion==="sway")return {dx:Math.sin(t*1.2)*a,dy:0,scale:1};
  if(motion==="pulse")return {dx:0,dy:0,scale:1+Math.sin(t*2.2)*Math.min(0.12,a/200)};
  return {dx:0,dy:0,scale:1};
}
function overlayAnimated(c){return !!(c&&(c.tickerOn&&String(c.tickerText||"").trim()||c.logoMotion&&c.logoMotion!=="none"));}
function tickerAnimState(mode,progress){
  var p=Math.max(0,Math.min(1,+progress||0));
  var e=1-Math.pow(1-p,3); /* easeOutCubic */
  if(mode==="fade")return {alpha:e,slide:0,side:0,wipe:1};
  if(mode==="slide")return {alpha:1,slide:1-e,side:0,wipe:1};
  if(mode==="side")return {alpha:Math.min(1,e*1.4),slide:0,side:1-e,wipe:1};
  if(mode==="wipe")return {alpha:1,slide:0,side:0,wipe:e};
  if(mode==="bounce"){
    var b=p<0.5?2*p*p:1-Math.pow(-2*p+2,2)/2; /* easeInOutQuad 기반 + 끝 튐 */
    var over=Math.sin(Math.min(1,p)*Math.PI)*0.18*(1-p);
    return {alpha:1,slide:Math.max(-0.18,1-b-over),side:0,wipe:1};
  }
  return {alpha:1,slide:0,side:0,wipe:1};
}
function captionY(pos,size,H){var h=+H||1080,sz=+size||64;
  if(pos==="top")return Math.round(sz*1.15);
  if(pos==="center")return Math.round(h/2);
  return Math.round(h-sz*2.15);}
window.LiveDataOverlay={defaults:DEFAULTS,tickerSpeedPx:tickerSpeedPx,tickerOffset:tickerOffset,
  motionTransform:motionTransform,overlayAnimated:overlayAnimated,captionY:captionY,tickerAnimState:tickerAnimState,
  getConfig:function(){return Object.assign({},cfg);}};

if(typeof document==="undefined")return;
var tickerStart=Date.now();
/* 스크롤 인/아웃 애니메이션 상태: animValue 0=숨김 1=완전 표시 */
var tickerAnimValue=cfg.tickerOn?1:0,tickerAnimFrom=tickerAnimValue,
    tickerAnimTarget=tickerAnimValue,tickerAnimStart=0;
function tickerAnimProgress(now){
  if(cfg.tickerAnim==="none"||!cfg.tickerAnim)return tickerAnimTarget;
  var ms=Math.max(80,Math.min(2000,+cfg.tickerAnimMs||450));
  var p=(now-tickerAnimStart)/ms;
  if(p>=1)return tickerAnimTarget;
  if(p<=0)return tickerAnimFrom;
  return tickerAnimFrom+(tickerAnimTarget-tickerAnimFrom)*p;
}
function tickerAnimating(now){
  return cfg.tickerAnim&&cfg.tickerAnim!=="none"
    &&tickerAnimProgress(now==null?Date.now():now)!==tickerAnimTarget;
}
function setTickerOn(on){
  var now=Date.now();
  tickerAnimFrom=tickerAnimProgress(now);
  tickerAnimTarget=on?1:0;tickerAnimStart=now;
  cfg.tickerOn=!!on;
  if(on)tickerStart=now;
}

/* ---- 상시 스크롤 티커 그리기 (1920x1080 기준, 하단 띠) ---- */
function drawTickerLayer(x,now){
  var text=String(cfg.tickerText||"").trim();
  if(!text)return false;
  var prog=tickerAnimProgress(now);
  if(prog<=0&&!cfg.tickerOn)return false;
  var anim=tickerAnimState(cfg.tickerAnim,prog);
  var W=1920,H=1080,size=Math.max(28,Math.min(84,+cfg.tickerSize||52));
  /* 날씨가 켜져 있으면 날씨 박스 옆에 붙인다(같은 높이, 한 줄).
     날씨가 오른쪽에 있으면 왼쪽으로, 시계가 같은 줄에 있으면 시계 앞까지만. */
  var attached=null;
  try{
    if(typeof logoWeatherLayerOn==="function"&&logoWeatherLayerOn()
       &&typeof getOverlayRect==="function"){
      var wr=getOverlayRect("weather",W,H);
      if(wr&&isFinite(wr.x)&&isFinite(wr.y)&&wr.w>0&&wr.h>0){
        var x0,x1;
        if(wr.x>W/2){x1=wr.x;x0=48;}
        else{x0=wr.x+wr.w;x1=W-48;}
        try{
          if(typeof logoClockLayerOn==="function"&&logoClockLayerOn()){
            var cr=getOverlayRect("clock",W,H);
            if(cr&&Math.abs(cr.y-wr.y)<wr.h){
              if(wr.x<=W/2&&cr.x>x0)x1=Math.min(x1,cr.x);
              if(wr.x>W/2&&cr.x+cr.w<x1)x0=Math.max(x0,cr.x+cr.w);
            }
          }
        }catch(e){}
        if(x1-x0>=240)attached={x0:x0,x1:x1,y:wr.y,h:wr.h};
      }
    }
  }catch(e){}
  var bandH,y,stripX0,stripX1;
  if(attached){
    bandH=Math.round(attached.h);y=Math.round(attached.y);
    stripX0=Math.round(attached.x0);stripX1=Math.round(attached.x1);
    size=Math.min(size,Math.max(26,Math.round(bandH*0.52)));
  }else{
    bandH=Math.round(size*1.55);y=H-bandH;stripX0=0;stripX1=W;
  }
  var slideDy=0,sideDx=0;
  if(cfg.tickerAnim==="side")sideDx=Math.round(280*anim.side);
  if(cfg.tickerAnim==="slide"||cfg.tickerAnim==="bounce"){
    /* 상단(날씨 옆)이면 위에서 내려오고, 하단이면 아래에서 올라온다 */
    slideDy=(y<H/2?-1:1)*Math.round(bandH*anim.slide);
  }
  var fam=(typeof fontFamily==="function")?fontFamily("Pretendard"):"sans-serif";
  x.save();
  x.globalAlpha=Math.max(0,Math.min(1,anim.alpha));
  var wipeW=(stripX1-stripX0)*Math.max(0,Math.min(1,anim.wipe==null?1:anim.wipe));
  var wipeX=(attached&&stripX0>W/2)?stripX1-wipeW:stripX0;
  x.beginPath();x.rect(wipeX,attached?y:0,wipeW,attached?bandH:H);x.clip();
  x.translate(sideDx,slideDy);
  x.fillStyle=cfg.tickerBg||"#0a1a33";x.fillRect(stripX0,y,stripX1-stripX0,bandH);
  x.fillStyle="rgba(255,255,255,.18)";x.fillRect(stripX0,y,stripX1-stripX0,4);
  x.font="900 "+Math.round(size*0.82)+"px "+fam;
  var label=String(cfg.tickerLabel||"").trim();
  var labW=label?Math.ceil(x.measureText(label).width)+56:0;
  if(label){
    x.fillStyle=cfg.tickerAccent||"#0b4ea2";x.fillRect(stripX0,y,labW,bandH);
    x.fillStyle="#ffffff";x.textAlign="center";x.textBaseline="middle";
    x.fillText(label,stripX0+labW/2,y+bandH/2+2);
  }
  x.font="800 "+size+"px "+fam;
  var tw=x.measureText(text).width,span=tw+320;
  var off=tickerOffset(now,tickerStart,span,cfg.tickerSpeed);
  x.beginPath();x.rect(stripX0+labW,y,stripX1-stripX0-labW,bandH);x.clip();
  x.fillStyle=cfg.tickerColor||"#ffffff";x.textAlign="left";x.textBaseline="middle";
  x.fillText(text,stripX1-off,y+bandH/2+2);
  x.fillText(text,stripX1-off+span,y+bandH/2+2);
  x.restore();
  return true;
}

/* ---- 간단한 2D 기본 자막 (문구·위치·크기·색·배경 바만) ---- */
function drawCaptionLayer(x,now){
  if(!cfg.captionOn)return false;
  var lines=String(cfg.captionText||"").split("\n").map(function(v){return v.trim();}).filter(Boolean);
  if(!lines.length)return false;
  var W=1920,H=1080,size=Math.max(28,Math.min(120,+cfg.captionSize||64));
  var fam=(typeof fontFamily==="function")?fontFamily("Pretendard"):"sans-serif";
  var lh=Math.round(size*1.28),cy=captionY(cfg.captionPos,size,H);
  x.save();
  x.font="900 "+size+"px "+fam;x.textAlign="center";x.textBaseline="middle";
  var maxW=0;lines.forEach(function(ln){maxW=Math.max(maxW,x.measureText(ln).width);});
  if(cfg.captionBg){
    x.fillStyle="rgba(6,18,36,.78)";
    var bw=Math.min(W-120,maxW+96),bh=lh*lines.length+36;
    var bx=(W-bw)/2,by=cy-bh/2;
    if(typeof rr==="function"){rr(x,bx,by,bw,bh,16);x.fill();}
    else x.fillRect(bx,by,bw,bh);
    x.fillStyle="#0b4ea2";x.fillRect(bx,by,10,bh);
  }
  x.fillStyle=cfg.captionColor||"#ffffff";
  x.shadowColor="rgba(0,0,0,.65)";x.shadowBlur=6;x.shadowOffsetY=3;
  lines.forEach(function(ln,i){
    x.fillText(ln,W/2,cy+(i-(lines.length-1)/2)*lh);
  });
  x.restore();
  return true;
}

/* ---- 기존 합성 지점에 얹기 ---- */
if(typeof drawLogoClockWeatherLayers==="function"){
  var origLayers=drawLogoClockWeatherLayers;
  drawLogoClockWeatherLayers=function(x,now){
    origLayers(x,now);
    try{drawCaptionLayer(x,now==null?Date.now():now);}catch(e){}
    try{drawTickerLayer(x,now==null?Date.now():now);}catch(e){}
  };
}
if(typeof drawLogoItemAt==="function"){
  var origItem=drawLogoItemAt;
  drawLogoItemAt=function(x,it,now){
    var m=motionTransform(cfg.logoMotion,now==null?Date.now():now,cfg.motionAmp);
    if(!it||(m.dx===0&&m.dy===0&&m.scale===1)){origItem(x,it,now);return;}
    var cx=(+it.x||0)+Math.max(4,+it.w||200)/2,cy=(+it.y||0)+Math.max(4,+it.h||100)/2;
    x.save();x.translate(cx+m.dx,cy+m.dy);x.scale(m.scale,m.scale);x.translate(-cx,-cy);
    try{origItem(x,it,now);}finally{x.restore();}
  };
}
["logoOutAnimated","logoPreviewAnimated"].forEach(function(name){
  if(typeof window[name]==="function"){
    var orig=window[name];
    window[name]=function(){return orig()||overlayAnimated(cfg)||tickerAnimating();};
  }
});

/* 티커/모션이 켜져 있으면 LOGO_OUT 프레임을 계속 보낸다.
   logoOutPush 자체가 전송 중·페이드·OFF 상태를 막으므로 여기서는 요청만 한다. */
setInterval(function(){
  if(!overlayAnimated(cfg)&&!tickerAnimating())return;
  try{
    if(typeof state!=="undefined"&&state.logoOut&&state.logoOut.onAir&&state.logoOut.running
       &&!state.logoOut.sending&&typeof logoOutPush==="function")logoOutPush(0);
  }catch(e){}
},100);

/* ---- 데이터 송출 패널 (로고송출 탭 툴바 버튼 + 패널) ---- */
function el(id){return document.getElementById(id);}
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){
  return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function statusText(){
  var parts=[];
  try{parts.push("로고 "+(state.logoMaster===false?"OFF":"ON"));}catch(e){}
  try{parts.push("시계 "+(el("ovClockOn")&&el("ovClockOn").checked?"ON":"OFF"));}catch(e){}
  try{
    var wOn=el("ovWeatherOn")&&el("ovWeatherOn").checked;
    var age=(typeof state!=="undefined"&&state.weather&&state.weather.updated)
      ?Math.round((Date.now()-state.weather.updated)/60000):null;
    parts.push("날씨 "+(wOn?("ON"+(age!=null?" · "+age+"분 전 갱신":" · 데이터 없음")):"OFF"));
  }catch(e){}
  parts.push("기본자막 "+(cfg.captionOn?"ON":"OFF"));
  parts.push("스크롤 "+(cfg.tickerOn?"ON":"OFF"));
  parts.push("로고 움직임 "+({none:"없음",float:"둥실",sway:"좌우",pulse:"맥동"}[cfg.logoMotion]||"없음"));
  return parts.join(" · ");
}
function refreshPanel(){
  var b=el("btnLayerTicker");
  if(b){b.classList.toggle("on",!!cfg.tickerOn);b.setAttribute("aria-pressed",cfg.tickerOn?"true":"false");}
  ["btnLayerClock","btnLayerWeather","btnLogoToolLive","btnLayerTicker"].forEach(function(id){
    var btn=el(id);if(!btn)return;
    var chip=btn.querySelector(".ld-statechip");
    if(!chip){chip=document.createElement("span");chip.className="ld-statechip";btn.appendChild(chip);}
    var on=btn.classList.contains("on");
    chip.textContent=on?"ON":"OFF";
    btn.setAttribute("aria-pressed",on?"true":"false");
  });
  var cap=el("ldCaptionToggle");
  if(cap){cap.textContent=cfg.captionOn?"기본 자막 ON":"기본 자막 OFF";
    cap.classList.toggle("ld-on",!!cfg.captionOn);}
  var st=el("liveDataStatus");if(st)st.textContent=statusText();
  var panel=el("liveDataPanel");
  if(panel&&panel.dataset.open==="1"){
    var logoPage=el("page-logo");
    panel.style.display=(logoPage&&logoPage.classList.contains("on"))?"block":"none";
  }
}
function redraw(){
  save();refreshPanel();
  try{if(typeof drawLogoStage==="function")drawLogoStage();}catch(e){}
  try{if(typeof logoOutSync==="function")logoOutSync();}catch(e){}
}
function buildPanel(){
  /* 별도 스크롤 탭 숨김: 스크롤은 로고송출 탭에서 날씨 옆 배치+버튼으로 운용.
     기존 스크롤 장면 데이터는 건드리지 않는다(탭 버튼만 숨김). */
  document.querySelectorAll('button[data-page="scroll"]').forEach(function(t){t.style.display="none";});
  var group=el("logoLayerToggles");
  if(group&&!el("btnLayerTicker")){
    var btn=document.createElement("button");
    btn.className="tbtn layer";btn.id="btnLayerTicker";btn.type="button";
    btn.title="상시 스크롤 티커 레이어 ON/OFF — 날씨 옆에 붙어 로고송출 PVW/PGM·LOGO_OUT에 계속 나갑니다";
    btn.innerHTML="📜 스크롤";
    btn.addEventListener("click",function(){
      setTickerOn(!cfg.tickerOn);
      redraw();
      if(typeof toast==="function")toast(cfg.tickerOn?"스크롤 티커 ON AIR — 로고송출에 합성됩니다":"스크롤 티커 꺼짐");
    });
    var weatherBtn=el("btnLayerWeather");
    if(weatherBtn&&weatherBtn.parentNode===group)group.insertBefore(btn,weatherBtn.nextSibling);
    else group.appendChild(btn);
  }
  if(el("liveDataPanel"))return;
  var panel=document.createElement("div");
  panel.id="liveDataPanel";
  panel.dataset.open="1";
  panel.style.cssText="position:fixed;left:12px;right:12px;bottom:10px;z-index:60;width:auto;max-height:40vh;overflow:auto;"
    +"background:rgba(10,22,40,.97);color:#eef4fb;border:1px solid rgba(125,190,255,.55);border-radius:14px;"
    +"padding:12px 16px;box-shadow:0 14px 40px rgba(0,0,0,.45);font-size:16px;line-height:1.45;display:block";
  panel.innerHTML=
    "<div style='font-weight:900;font-size:17px;margin-bottom:4px'>📡 실시간 데이터 송출</div>"
    +"<div id='liveDataStatus' style='opacity:.85;margin-bottom:10px'></div>"
    +"<div class='ld-cols'><div class='ld-col'>"
    +"<button type='button' id='ldCaptionToggle' class='ld-bigbtn' style='margin:4px 0 8px'>기본 자막 OFF</button>"
    +"<input type='checkbox' id='ldCaptionOn' style='display:none'>"
    +"<textarea id='ldCaptionText' rows='3' style='width:100%;box-sizing:border-box;font-size:21px;font-weight:700;padding:12px;border-radius:10px;line-height:1.4' placeholder='자막 문구 (줄바꿈 가능)'></textarea>"
    +"<div class='ld-presets'><button type='button' id='ldCaptionSave' class='ld-savebtn'>＋ 지금 문구 저장</button><span id='ldCaptionPresets'></span></div>"
    +"<div style='display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center'>"
    +"<label>위치 <select id='ldCaptionPos' style='font-size:15px;padding:6px;border-radius:8px'>"
    +"<option value='bottom'>하단</option><option value='center'>중앙</option><option value='top'>상단</option></select></label>"
    +"<label>크기 <input id='ldCaptionSize' type='range' min='36' max='110' step='2' style='vertical-align:middle'></label>"
    +"<label>글자색 <input id='ldCaptionColor' type='color' style='vertical-align:middle'></label>"
    +"<label><input type='checkbox' id='ldCaptionBg'> 배경 바</label>"
    +"</div></div><div class='ld-col'>"
    +"<label style='display:block;font-weight:900;font-size:18px;margin:4px 0 8px'>📜 스크롤 문구</label>"
    +"<textarea id='ldTickerText' rows='3' style='width:100%;box-sizing:border-box;font-size:21px;font-weight:700;padding:12px;border-radius:10px;line-height:1.4' placeholder='예: 울산 날씨와 교통 정보를 전해드립니다'></textarea>"
    +"<div class='ld-presets'><button type='button' id='ldTickerSave' class='ld-savebtn'>＋ 지금 문구 저장</button><span id='ldTickerPresets'></span></div>"
    +"<div style='display:flex;gap:8px;margin-top:8px;flex-wrap:wrap'>"
    +"<label>라벨 <input id='ldTickerLabel' size='6' style='font-size:15px;padding:6px;border-radius:8px'></label>"
    +"<label>속도 <input id='ldTickerSpeed' type='range' min='1' max='12' step='1' style='vertical-align:middle'></label>"
    +"<label>크기 <input id='ldTickerSize' type='range' min='32' max='76' step='2' style='vertical-align:middle'></label>"
    +"</div>"
    +"<div style='margin-top:10px'><div style='font-weight:900;font-size:16px;margin-bottom:6px'>인/아웃 애니메이션 (누르면 미리보기 재생)</div>"
    +"<div style='display:flex;gap:8px;flex-wrap:wrap'>"
    +[["none","없음"],["fade","페이드"],["slide","아래에서 슬라이드"],["side","옆에서 슬라이드"],["wipe","펼쳐지기"],["bounce","바운스"]].map(function(p){
        return "<button type='button' class='ldTickerAnimBtn' data-anim='"+p[0]+"' "
          +"style='font-size:16px;font-weight:800;padding:10px 14px;border-radius:9px;border:1px solid rgba(255,255,255,.35);background:transparent;color:inherit;cursor:pointer;min-height:44px'>"
          +p[1]+"</button>";}).join("")
    +"</div></div></div><div class='ld-col'>"
    +"<label style='display:block;font-weight:900;font-size:18px;margin:4px 0 8px'>로고 움직임</label>"
    +"<div style='display:flex;gap:8px;flex-wrap:wrap'>"
    +[["none","없음"],["float","둥실"],["sway","좌우"],["pulse","맥동"]].map(function(p){
        return "<button type='button' class='ldMotion' data-motion='"+p[0]+"' "
          +"style='font-size:15px;font-weight:800;padding:8px 14px;border-radius:9px;border:1px solid rgba(255,255,255,.35);background:transparent;color:inherit;cursor:pointer'>"
          +p[1]+"</button>";}).join("")
    +"<label>정도 <input id='ldMotionAmp' type='range' min='2' max='24' step='1' style='vertical-align:middle'></label>"
    +"</div>"
    +"<div style='display:flex;gap:8px;margin-top:14px;flex-wrap:wrap'>"
    +"<button type='button' id='ldWeatherRefresh' style='font-size:15px;font-weight:800;padding:9px 14px;border-radius:9px;cursor:pointer'>🌤 날씨 지금 갱신</button>"
    +"<button type='button' id='ldClockSync' style='font-size:15px;font-weight:800;padding:9px 14px;border-radius:9px;cursor:pointer'>🕒 시계 맞추기</button>"
    +"<button type='button' id='ldClose' style='font-size:15px;font-weight:800;padding:9px 14px;border-radius:9px;cursor:pointer;margin-left:auto'>닫기</button>"
    +"</div>"
    +"</div></div>"
    +"<div style='opacity:.75;margin-top:10px'>날씨는 Open-Meteo에서 주기적으로 가져오고, 끊기면 마지막 정상 값을 유지합니다. 시계·날씨 ON/OFF는 위 F7·F8 버튼, 로고는 기존 목록·TAKE 그대로입니다.</div>";
  var style=document.createElement("style");
  style.textContent=
    "#logoLayerToggles .tbtn.layer{height:54px!important;min-width:158px!important;font-size:19px!important;font-weight:900!important;padding:0 16px!important;border-radius:11px!important;border:2px solid #3b4a5e!important;background:#141d29!important;color:#7e93ab!important;gap:8px!important}"
    +"#logoLayerToggles .tbtn.layer kbd{font-size:14px!important;padding:3px 8px!important;border-radius:6px!important}"
    +"#logoLayerToggles .tbtn.layer.on{background:linear-gradient(180deg,#f04444,#b91c1c)!important;border-color:#ffb4b4!important;color:#fff!important;box-shadow:0 0 18px rgba(255,60,60,.75),inset 0 1px 0 rgba(255,255,255,.35)!important}"
    +"#logoLayerToggles .tbtn.layer .airchip{display:none!important}"
    +"#logoLayerToggles .ld-statechip{font-size:14px;font-weight:900;letter-spacing:.06em;padding:3px 10px;border-radius:999px;background:#2a3646;color:#8fa3ba;border:1px solid #46566b}"
    +"#logoLayerToggles .tbtn.layer.on .ld-statechip{background:#fff;color:#c62828;border-color:#fff}"
    +"#btnLiveDataPanel{background:linear-gradient(180deg,#2f7cf6,#1d55c4)!important;border-color:#8dbcff!important;color:#fff!important}"
    +"#liveDataPanel .ld-bigbtn{font-size:19px;font-weight:900;padding:12px 22px;border-radius:11px;border:2px solid #46566b;background:#141d29;color:#8fa3ba;cursor:pointer;min-height:54px}"
    +"#liveDataPanel .ld-bigbtn.ld-on{background:linear-gradient(180deg,#f04444,#b91c1c);border-color:#ffb4b4;color:#fff;box-shadow:0 0 16px rgba(255,60,60,.7)}"
    +"#liveDataPanel .ld-presets{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}"
    +"#liveDataPanel .ld-savebtn,#liveDataPanel .ld-chip{font-size:16px;font-weight:800;padding:10px 14px;border-radius:999px;border:1px solid rgba(125,190,255,.55);background:#12263f;color:#dbeafe;cursor:pointer;min-height:44px}"
    +"#liveDataPanel .ld-chip{max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
    +"#liveDataPanel .ld-cols{display:grid;grid-template-columns:1fr 1fr 400px;gap:22px;align-items:start}"
    +"@media (max-width:1200px){#liveDataPanel .ld-cols{grid-template-columns:1fr 1fr}}"
    +"#liveDataPanel input,#liveDataPanel textarea,#liveDataPanel select{"
    +"background:#0f1f38;color:#eef4fb;border:1px solid rgba(125,190,255,.4)}"
    +"#liveDataPanel input[type=range]{accent-color:#2f7fd0;background:transparent;border:0}"
    +"#liveDataPanel input[type=color]{padding:2px;height:34px}";
  document.head.appendChild(style);
  document.body.appendChild(panel);
  el("ldCaptionOn").checked=!!cfg.captionOn;
  el("ldCaptionText").value=cfg.captionText||"";
  el("ldCaptionPos").value=cfg.captionPos||"bottom";
  el("ldCaptionSize").value=cfg.captionSize;
  el("ldCaptionColor").value=cfg.captionColor||"#ffffff";
  el("ldCaptionBg").checked=cfg.captionBg!==false;
  el("ldCaptionOn").addEventListener("change",function(){cfg.captionOn=this.checked;redraw();});
  el("ldCaptionText").addEventListener("input",function(){cfg.captionText=this.value;redraw();});
  el("ldCaptionPos").addEventListener("change",function(){cfg.captionPos=this.value;redraw();});
  el("ldCaptionSize").addEventListener("input",function(){cfg.captionSize=+this.value;redraw();});
  el("ldCaptionColor").addEventListener("input",function(){cfg.captionColor=this.value;redraw();});
  el("ldCaptionBg").addEventListener("change",function(){cfg.captionBg=this.checked;redraw();});
  el("ldTickerText").value=cfg.tickerText||"";
  el("ldTickerLabel").value=cfg.tickerLabel||"";
  el("ldTickerSpeed").value=cfg.tickerSpeed;
  el("ldTickerSize").value=cfg.tickerSize;
  el("ldMotionAmp").value=cfg.motionAmp;
  el("ldTickerText").addEventListener("input",function(){cfg.tickerText=this.value;redraw();});
  el("ldTickerLabel").addEventListener("input",function(){cfg.tickerLabel=this.value;redraw();});
  el("ldTickerSpeed").addEventListener("input",function(){cfg.tickerSpeed=+this.value;redraw();});
  el("ldTickerSize").addEventListener("input",function(){cfg.tickerSize=+this.value;redraw();});
  function markTickerAnim(){
    panel.querySelectorAll(".ldTickerAnimBtn").forEach(function(b){
      var on=b.dataset.anim===(cfg.tickerAnim||"slide");
      b.style.background=on?"#0b4ea2":"transparent";
      b.style.borderColor=on?"#8dbcff":"rgba(255,255,255,.35)";
    });
  }
  panel.querySelectorAll(".ldTickerAnimBtn").forEach(function(b){
    b.addEventListener("click",function(){
      cfg.tickerAnim=b.dataset.anim;markTickerAnim();
      /* 미리보기 바로 확인: 인 애니메이션을 처음부터 재생 */
      tickerAnimFrom=0;tickerAnimTarget=1;tickerAnimStart=Date.now();cfg.tickerOn=true;
      redraw();
    });
  });
  markTickerAnim();
  el("ldMotionAmp").addEventListener("input",function(){cfg.motionAmp=+this.value;redraw();});
  panel.querySelectorAll(".ldMotion").forEach(function(b){
    b.addEventListener("click",function(){cfg.logoMotion=b.dataset.motion;markMotion();redraw();});
  });
  function markMotion(){
    panel.querySelectorAll(".ldMotion").forEach(function(b){
      var on=b.dataset.motion===cfg.logoMotion;
      b.style.background=on?"#0b4ea2":"transparent";
    });
  }
  markMotion();
  el("ldCaptionToggle").addEventListener("click",function(){
    cfg.captionOn=!cfg.captionOn;el("ldCaptionOn").checked=cfg.captionOn;redraw();});
  function renderPresets(kind){
    var box=el(kind==="caption"?"ldCaptionPresets":"ldTickerPresets");
    var list=(kind==="caption"?cfg.captionPresets:cfg.tickerPresets)||[];
    box.innerHTML="";
    list.forEach(function(text,i){
      var chip=document.createElement("button");
      chip.type="button";chip.className="ld-chip";chip.textContent=text;chip.title="누르면 불러오기 · 우클릭 삭제";
      chip.addEventListener("click",function(){
        if(kind==="caption"){cfg.captionText=text;el("ldCaptionText").value=text;}
        else{cfg.tickerText=text;el("ldTickerText").value=text;tickerStart=Date.now();}
        redraw();
      });
      chip.addEventListener("contextmenu",function(ev){
        ev.preventDefault();list.splice(i,1);save();renderPresets(kind);
      });
      box.appendChild(chip);
    });
  }
  function savePreset(kind){
    var text=(kind==="caption"?cfg.captionText:cfg.tickerText||"").trim();
    if(!text){if(typeof toast==="function")toast("저장할 문구가 비어 있습니다");return;}
    var list=kind==="caption"?cfg.captionPresets:cfg.tickerPresets;
    if(!Array.isArray(list)){list=[];if(kind==="caption")cfg.captionPresets=list;else cfg.tickerPresets=list;}
    if(list.indexOf(text)<0)list.unshift(text);
    cfg.captionPresets=(cfg.captionPresets||[]).slice(0,12);
    cfg.tickerPresets=(cfg.tickerPresets||[]).slice(0,12);
    save();renderPresets(kind);
    if(typeof toast==="function")toast("문구를 저장했습니다");
  }
  el("ldCaptionSave").addEventListener("click",function(){savePreset("caption");});
  el("ldTickerSave").addEventListener("click",function(){savePreset("ticker");});
  renderPresets("caption");renderPresets("ticker");
  el("ldWeatherRefresh").addEventListener("click",function(){
    if(typeof ensureWeatherLoaded==="function")ensureWeatherLoaded(true);
    setTimeout(refreshPanel,800);
  });
  el("ldClockSync").addEventListener("click",function(){
    if(typeof syncNaverClock==="function")syncNaverClock(true);
    setTimeout(refreshPanel,800);
  });
  el("ldClose").addEventListener("click",function(){panel.dataset.open="0";panel.style.display="none";});
  var open=document.createElement("button");
  open.id="btnLiveDataPanel";open.type="button";open.className="tbtn layer";
  open.title="실시간 데이터 송출 패널 — 스크롤 문구·로고 움직임·날씨/시계 상태";
  open.textContent="📡 데이터 입력";
  open.addEventListener("click",function(){
    panel.dataset.open=panel.dataset.open==="1"?"0":"1";
    panel.style.display=panel.dataset.open==="1"?"block":"none";
    refreshPanel();
  });
  if(group)group.appendChild(open);
  refreshPanel();
  setInterval(refreshPanel,1000);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",buildPanel);
else buildPanel();
})();
