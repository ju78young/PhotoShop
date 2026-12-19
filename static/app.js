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
  newsTpl:"ubc", funTpl:"runningman", scrollTpl:"scroll_lower", cutQueue:[], scenes:[], editingScene:-1,
  sel:"cg", sceneView:"list", quickLoaded:-1, applyingScene:false,
  newsEdit:"news",      // 뉴스자막 탭 제작 종류: "news" | "scroll"(하단 스크롤 띠자막)
  prodEditing:null,     // 제작 탭 왼쪽 목록에서 불러온 항목 {index,type}
};
function mkCanvas(w,h){const c=document.createElement("canvas");c.width=w;c.height=h;return c;}
function cloneCanvas(src){const c=mkCanvas(src.width,src.height);c.getContext("2d").drawImage(src,0,0);return c;}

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
  document.body.classList.toggle("bcast-mode",name==="broadcast");
  drawAll();
  if(name==="broadcast"&&typeof drawCgPvw==="function"){renderScenes();drawCgPvw();refreshCgStatus();updateAttrPanel();}
  if((name==="news"||name==="fun")&&typeof renderProdLists==="function"){renderProdLists();}
}
$("tabs").addEventListener("click",e=>{
  const b=e.target.closest("button[data-page]");if(!b)return;
  openPage(b.dataset.page);
});
function showPage(name){openPage(name);}
$("btnGoPassport").addEventListener("click",()=>showPage("passport"));
$("btnBackCut").addEventListener("click",()=>showPage("cut"));

/* ---------- 모니터 크기 설정 (1920x1080 / QHD) ---------- */
(function monitorPreset(){
  const sel=$("monitorPreset");
  function apply(v){
    let mode=v;
    if(v==="auto")mode=window.innerWidth>=2300?"qhd":window.innerWidth<=1450?"small":"fhd";
    document.body.dataset.monitor=mode;
    try{localStorage.setItem("photoshop-monitor",v);}catch(e){}
  }
  let saved="auto";try{saved=localStorage.getItem("photoshop-monitor")||"auto";}catch(e){}
  sel.value=saved;apply(saved);
  sel.addEventListener("change",()=>{apply(sel.value);drawAll();
    toast(sel.value==="qhd"?"QHD(2560×1440)에 맞췄습니다":sel.value==="fhd"?"1920×1080에 맞췄습니다":"화면에 자동으로 맞췄습니다");});
  window.addEventListener("resize",()=>{if(sel.value==="auto")apply("auto");});
})();

/* ---------- 간격 조절: 좌측 패널/플레이리스트 폭 · 3단(아래) 기본 설정 높이 ----------
   경계를 마우스로 끌면 조절되고, 두 번 누르면 기본값으로 돌아간다. 조절값은 저장된다. */
(function layoutSplitters(){
  const KEY="photoshop-layout-size";
  let saved={};
  try{saved=JSON.parse(localStorage.getItem(KEY)||"{}");}catch(e){}
  const VARS={panelw:"--panelw",playlistw:"--playlistw",
              bottomh:"--bottomh",bcastBottomh:"--bcast-bottomh"};
  for(const k in VARS)if(saved[k])document.body.style.setProperty(VARS[k],saved[k]+"px");
  function save(){try{localStorage.setItem(KEY,JSON.stringify(saved));}catch(e){}}
  function place(layout,sv,sh){
    const panel=layout.querySelector(":scope>.panel");
    const bottom=layout.querySelector(":scope>.bottombar");
    const lr=layout.getBoundingClientRect();
    if(panel&&sv){
      const pr=panel.getBoundingClientRect();
      sv.style.left=(pr.right-lr.left+5)+"px";
      sv.style.height=pr.height+"px";sv.style.bottom="auto";
    }
    if(bottom&&sh){
      const br=bottom.getBoundingClientRect();
      sh.style.top=(br.top-lr.top-5)+"px";
      sh.style.left=(br.left-lr.left)+"px";
      sh.style.width=br.width+"px";sh.style.right="auto";
    }
  }
  document.querySelectorAll(".layout:not(.prod3)").forEach(layout=>{
    const isBcast=layout.classList.contains("broadcast");
    const sv=document.createElement("div");sv.className="split-v";
    sv.title="끌어서 좌측 폭 조절 (두 번 누르면 기본값)";
    const sh=document.createElement("div");sh.className="split-h";
    sh.title="끌어서 아래 기본 설정 높이 조절 (두 번 누르면 기본값)";
    layout.append(sv,sh);
    const reposition=()=>place(layout,sv,sh);
    if(window.ResizeObserver)new ResizeObserver(reposition).observe(layout);
    window.addEventListener("resize",reposition);
    function drag(handle,axis){
      handle.addEventListener("pointerdown",e=>{
        e.preventDefault();handle.setPointerCapture(e.pointerId);
        handle.classList.add("drag");
        const lr=layout.getBoundingClientRect();
        const move=ev=>{
          if(axis==="v"){
            const key=isBcast?"playlistw":"panelw";
            const w=Math.max(260,Math.min(780,Math.round(ev.clientX-lr.left)));
            saved[key]=w;document.body.style.setProperty(VARS[key],w+"px");
          }else{
            const key=isBcast?"bcastBottomh":"bottomh";
            const h=Math.max(120,Math.min(560,Math.round(lr.bottom-ev.clientY)));
            saved[key]=h;document.body.style.setProperty(VARS[key],h+"px");
          }
          reposition();
        };
        const up=()=>{
          handle.classList.remove("drag");save();reposition();
          handle.removeEventListener("pointermove",move);
          handle.removeEventListener("pointerup",up);
        };
        handle.addEventListener("pointermove",move);
        handle.addEventListener("pointerup",up);
      });
      handle.addEventListener("dblclick",()=>{
        const key=axis==="v"?(isBcast?"playlistw":"panelw")
                           :(isBcast?"bcastBottomh":"bottomh");
        delete saved[key];document.body.style.removeProperty(VARS[key]);
        save();reposition();toast("기본 간격으로 되돌렸습니다");
      });
    }
    drag(sv,"v");drag(sh,"h");
    reposition();
  });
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
  // 뉴스: 폰트·강조색·제목크기
  group("bottomNews",$("nShape"));group("bottomNews",$("nFont"));
  group("bottomNews",$("nAccent").closest(".row"));group("bottomNews",$("nSize"));
  group("bottomNews",$("nBug").closest("label"));
  // v1.6.1 내 템플릿 저장·불러오기(변환 템플릿 포함)는 편집 패널에 둔다 (아래 설정칸에는 기본 설정만)
  group("bottomNews",$("btnNewsPng").closest(".row"));group("bottomNews",$("btnNewsScene"));
  // 예능: 폰트·크기·테두리·색상·위치·기울기
  group("bottomFun",$("fFont"));group("bottomFun",$("fSize"));group("bottomFun",$("fStroke"));
  group("bottomFun",$("fFill").closest(".row"));group("bottomFun",$("fX"));group("bottomFun",$("fY"));group("bottomFun",$("fRot"));
  // v1.6.1 예능 내 템플릿 저장·불러오기는 편집 패널에 둔다 (아래 설정칸에는 기본 설정만)
  group("bottomFun",$("btnFunPng").closest(".row"));group("bottomFun",$("btnFunScene"));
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
    ctx.fillStyle="#8aa0bd";ctx.font="700 30px "+FONT;ctx.textAlign="center";
    ctx.fillText("사진을 열어 주세요",480,275);return;
  }
  const shown=composite(state.work,state.bg);
  cv.width=shown.width;cv.height=shown.height;
  ctx.clearRect(0,0,cv.width,cv.height);ctx.drawImage(shown,0,0);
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

/* ---------- 뉴스자막 ---------- */
function drawNews(target,forSave){
  const cv=target||$("cvNews"),x=cv.getContext("2d"),W=1920,H=1080;
  // v1.6.1 뉴스자막 탭의 '스크롤 띠자막' 모드: 하단 스크롤 템플릿을 미리보기 캔버스에 흘려 그린다
  if(!target && typeof state!=="undefined" && state.newsEdit==="scroll" && typeof drawScrollScene==="function"){
    drawScrollScene(cv,performance.now(),{fields:prodScrollPreview()});
    return;
  }
  cv.width=W;cv.height=H;x.clearRect(0,0,W,H);
  FONT=fontFamily($("nFont").value);
  const tpl=$("nShape").value,accent=$("nAccent").value;
  const logo=$("nLogo").value.trim(),label=$("nLabel").value.trim();
  const title=$("nTitle").value.trim(),sub=$("nSub").value.trim();
  const name=$("nName").value.trim(),role=$("nRole").value.trim();
  const size=+$("nSize").value;
  const transparent=$("nTrans").checked;
  if($("nPhoto").checked&&state.img)coverDraw(x,state.img,W,H,0,0,1);
  else if(!transparent||!forSave&&!transparent){x.fillStyle="#1b2a44";x.fillRect(0,0,W,H);}
  else if(!forSave&&transparent&&!$("nPhoto").checked){/* 체커 미리보기 */}
  const nBgSrc=$("nBg")?$("nBg").value.trim():"";
  if(nBgSrc)drawBgImage(x,nBgSrc,W,H);
  x.textBaseline="middle";
  const logoBadge=(lx,ly)=>{
    if(!logo||!$("nBug").checked)return;
    x.font=`900 44px ${FONT}`;const w=x.measureText(logo).width+44;
    x.fillStyle=accent;rr(x,lx,ly,w,68,10);x.fill();
    x.fillStyle="#fff";x.textAlign="center";x.fillText(logo,lx+w/2,ly+36);
  };
  if(tpl==="lower"){
    // UBC 방송자막: 상단 로고 + 하단 흰 바 + 파란 포인트
    logoBadge(64,48);
    const barY=H-252;
    x.fillStyle="rgba(255,255,255,.96)";rr(x,64,barY,W-128,168,14);x.fill();
    x.fillStyle=accent;x.fillRect(64,barY,18,168);
    if(label){
      x.font=`900 36px ${FONT}`;const w=x.measureText(label).width+40;
      x.fillStyle="#d92d20";rr(x,104,barY-30,w,58,9);x.fill();
      x.fillStyle="#fff";x.textAlign="center";x.fillText(label,104+w/2,barY);
    }
    x.fillStyle="#101c30";x.textAlign="left";
    fitText(x,title,W-300,size,900);x.fillText(title,118,barY+(sub?62:84));
    if(sub){x.font=`700 38px ${FONT}`;x.fillStyle="#43536b";x.fillText(sub,120,barY+126);}
    if(name){x.font=`800 34px ${FONT}`;x.fillStyle=accent;x.textAlign="right";
      x.fillText(name+(role?" "+role:""),W-104,barY+126);}
  }else if(tpl==="breaking"){
    logoBadge(64,48);
    x.fillStyle="#d92d20";x.fillRect(0,H-230,W,230);
    x.fillStyle="#fff";x.fillRect(0,H-230,W,10);
    x.textAlign="left";x.fillStyle="#ffe600";x.font=`900 52px ${FONT}`;
    x.fillText(label||"속보",72,H-168);
    x.fillStyle="#fff";fitText(x,title,W-160,size+8,900);x.fillText(title,72,H-82);
  }else if(tpl==="name"||tpl==="interview"){
    const y=H-300;
    x.fillStyle=accent;rr(x,110,y,560,150,12);x.fill();
    x.fillStyle="#fff";x.textAlign="left";
    fitText(x,name||"이름",480,72,900);x.fillText(name||"이름",150,y+52);
    x.font=`700 38px ${FONT}`;x.fillStyle="rgba(255,255,255,.88)";x.fillText(role,152,y+112);
    if(tpl==="interview"&&title){
      x.fillStyle="rgba(10,18,34,.82)";rr(x,110,y-118,Math.min(W-220,120+x.measureText(title).width),92,12);x.fill();
      x.fillStyle="#fff";fitText(x,title,W-360,46,800);x.fillText(title,150,y-70);
    }
    logoBadge(W-300,48);
  }else if(tpl==="info"){
    const bx=W-760,by=210,bw=640,bh=520;
    x.fillStyle="rgba(255,255,255,.97)";rr(x,bx,by,bw,bh,18);x.fill();
    x.fillStyle=accent;rr(x,bx,by,bw,96,18);x.fill();x.fillRect(bx,by+60,bw,36);
    x.fillStyle="#fff";x.textAlign="left";fitText(x,label||"정보",bw-80,48,900);
    x.fillText(label||"정보",bx+40,by+50);
    x.fillStyle="#101c30";
    const lines=title.split("\n");
    lines.forEach((ln,i)=>{fitText(x,ln,bw-80,size-6,900);x.fillText(ln,bx+40,by+180+i*(size+14));});
    if(sub){x.font=`700 36px ${FONT}`;x.fillStyle="#43536b";x.fillText(sub,bx+40,by+bh-58);}
    logoBadge(64,48);
  }else if(tpl==="ticker"){
    logoBadge(64,48);
    const barY=H-118;
    x.fillStyle=accent;x.fillRect(0,barY,300,118);
    x.fillStyle="#fff";x.textAlign="center";x.font=`900 46px ${FONT}`;
    x.fillText(label||"뉴스",150,barY+61);
    x.fillStyle="rgba(255,255,255,.97)";x.fillRect(300,barY,W-300,118);
    x.fillStyle="#101c30";x.textAlign="left";fitText(x,title,W-420,size,900);
    x.fillText(title,340,barY+61);
  }else if(tpl==="converted"){
    // 파이널컷·다빈치·프리미어·자막틀 이미지에서 변환한 템플릿: 배경틀 + 글자
    const cx=W*(+(($("nPosX")||{}).value||50))/100;
    const cy=H*(+(($("nPosY")||{}).value||80))/100;
    x.textAlign="center";x.textBaseline="middle";
    const lines=title.split("\n").filter(l=>l.trim()!=="");
    const fs=Math.max(20,size);
    x.font=`900 ${fs}px ${FONT}`;x.lineJoin="round";
    x.strokeStyle="rgba(0,0,0,.62)";x.lineWidth=Math.max(4,fs*.07);
    x.fillStyle=accent||"#ffffff";
    lines.forEach((ln,i)=>{const y=cy+(i-(lines.length-1)/2)*fs*1.18;
      x.strokeText(ln,cx,y);x.fillText(ln,cx,y);});
    let yy=cy+(lines.length/2)*fs*1.18+fs*.25;
    if(sub){x.font=`800 ${Math.round(fs*.55)}px ${FONT}`;x.lineWidth=Math.max(3,fs*.04);
      x.strokeText(sub,cx,yy+fs*.28);x.fillText(sub,cx,yy+fs*.28);yy+=fs*.72;}
    else if(name){x.font=`800 ${Math.round(fs*.48)}px ${FONT}`;
      x.strokeText(name+(role?" "+role:""),cx,yy+fs*.25);x.fillText(name+(role?" "+role:""),cx,yy+fs*.25);}
  }else{ // 이름/기타 기본 하단바
    const barY=H-216;
    x.fillStyle="rgba(10,18,34,.88)";x.fillRect(0,barY,W,216);
    x.fillStyle=accent;x.fillRect(0,barY,W,8);
    if(label){x.fillStyle=accent;rr(x,64,barY+34,150,52,8);x.fill();
      x.fillStyle="#fff";x.font=`900 32px ${FONT}`;x.textAlign="center";x.fillText(label,139,barY+61);}
    x.fillStyle="#fff";x.textAlign="left";fitText(x,title,W-180,size,900);
    x.fillText(title,64,barY+(sub?118:112));
    if(sub){x.font=`700 36px ${FONT}`;x.fillStyle="#c9d6ea";x.fillText(sub,66,barY+172);}
    logoBadge(W-300,48);
  }
}
$("nSwatches").addEventListener("click",e=>{
  const b=e.target.closest("button[data-c]");if(!b)return;$("nAccent").value=b.dataset.c;
  if(typeof setNewsMode==="function" && state.newsEdit==="scroll")setNewsMode("news");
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
  FONT=fontFamily($("fFont").value);
  const cv=target||$("cvFun"),x=cv.getContext("2d"),W=1920,H=1080;
  cv.width=W;cv.height=H;x.clearRect(0,0,W,H);
  if(!forSave){
    if($("fPhoto").checked&&state.img)coverDraw(x,state.img,W,H,0,0,1);
    else{x.fillStyle="#26324a";x.fillRect(0,0,W,H);}
  }else if($("fPhoto").checked&&state.img)coverDraw(x,state.img,W,H,0,0,1);
  const fBgSrc=$("fBg")?$("fBg").value.trim():"";
  if(fBgSrc)drawBgImage(x,fBgSrc,W,H);
  const lines=$("fText").value.split("\n").filter(s=>s.trim()!=="");
  if(!lines.length)return;
  const size=+$("fSize").value,stroke=+$("fStroke").value;
  const cx=W*+$("fX").value/100,cy=H*+$("fY").value/100;
  x.save();x.translate(cx,cy);x.rotate(+$("fRot").value*Math.PI/180);
  x.font=`900 ${size}px ${FONT}`;x.textAlign="center";x.textBaseline="middle";
  const lh=size*1.16,totalH=lh*lines.length;
  const maxW=Math.max(...lines.map(l=>x.measureText(l).width));
  if(FUN_STYLES[state.funTpl].bubble){
    x.fillStyle="rgba(255,255,255,.97)";
    rr(x,-maxW/2-56,-totalH/2-40,maxW+112,totalH+80,44);x.fill();
    x.beginPath();x.moveTo(-40,totalH/2+36);x.lineTo(30,totalH/2+36);x.lineTo(-6,totalH/2+104);x.closePath();x.fill();
  }
  lines.forEach((ln,i)=>{
    const y=-totalH/2+lh*(i+.5);
    x.lineJoin="round";
    if(!FUN_STYLES[state.funTpl].bubble){
      x.shadowColor="rgba(0,0,0,.45)";x.shadowBlur=0;x.shadowOffsetY=Math.max(4,size*.045);
    }
    if(stroke>0){x.strokeStyle=$("fLine").value;x.lineWidth=stroke*2;x.strokeText(ln,0,y);}
    x.shadowOffsetY=0;x.fillStyle=$("fFill").value;x.fillText(ln,0,y);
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
  FONT=fontFamily($("tFont").value);
  const cv=target||$("cvThumb"),x=cv.getContext("2d"),W=1280,H=720;
  cv.width=W;cv.height=H;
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
  if(pos==="bottom"){ty=H-70-totalH+lh/2;}
  x.textAlign=align;
  lines.forEach((ln,i)=>{
    const y=ty+i*lh;
    fitText(x,ln,W-128,size,900);
    x.lineJoin="round";x.strokeStyle="rgba(10,16,30,.92)";x.lineWidth=Math.max(8,size*.11);
    x.strokeText(ln,tx,y);
    x.fillStyle=$("tFill").value;x.fillText(ln,tx,y);
  });
}
dragMove($("cvThumb"),()=>({x0:state.thumb.x,y0:state.thumb.y}),(x,y)=>{state.thumb.x=x;state.thumb.y=y;},()=>drawThumb());
$("tPos").addEventListener("click",e=>{
  const b=e.target.closest("button[data-pos]");if(!b)return;
  state.thumb.pos=b.dataset.pos;
  document.querySelectorAll("#tPos button").forEach(x=>x.classList.toggle("on",x===b));
  drawThumb();
});
$("btnThumb").addEventListener("click",async()=>{
  const c=mkCanvas(1280,720);drawThumb(c);await saveCanvas(c,"jpeg","썸네일");
});
$("btnThumbPng").addEventListener("click",async()=>{
  const c=mkCanvas(1280,720);drawThumb(c);await saveCanvas(c,"png","썸네일");
});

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
["nLogo","nLabel","nTitle","nSub","nName","nRole","nAccent","nSize","nTrans","nPhoto","nShape","nFont","nBug"]
  .forEach(id=>$(id).addEventListener("input",()=>drawNews()));
["fText","fSize","fStroke","fFill","fLine","fX","fY","fRot","fPhoto","fFont"]
  .forEach(id=>$(id).addEventListener("input",()=>drawFun()));
["tTitle","tBadge","tSize","tFill","tAccent","tZoom","tDim","tFont"]
  .forEach(id=>$(id).addEventListener("input",()=>drawThumb()));


/* ---------- 폰트 · 템플릿 (비주얼리서치 토네이도 CG 방식 참고) ----------
   토네이도처럼 템플릿(프리셋)을 골라 글자만 바꾸고, 장면(페이지)을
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
  const keep={};
  ["nFont","fFont","tFont","attrFont"].forEach(id=>{const el=$(id);if(el)keep[id]=el.value;});
  fillFontSelect("nFont",keep.nFont||"Pretendard");
  fillFontSelect("fFont",keep.fFont||"Black Han Sans");
  fillFontSelect("tFont",keep.tFont||"Black Han Sans");
  fillFontSelect("attrFont",keep.attrFont||"Pretendard");
  ["nFont","fFont","tFont"].forEach(id=>{if(keep[id]&&$(id))$(id).value=keep[id];});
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
    refreshFontSelects();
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
    refreshFontSelects();await document.fonts.ready;
    const target=window.__fontSelectTarget&&$(window.__fontSelectTarget);
    if(target){target.value=lastFam;target.dispatchEvent(new Event("input"));}
    drawAll();if(typeof renderScenes==="function")renderScenes();if(typeof drawCgPvw==="function")drawCgPvw(true);
    toast("폰트 "+added+"개를 추가했습니다 — 글꼴 목록 '내가 추가한 폰트'에서 고르세요");
  }
}
window.addUserFontFiles=addUserFontFiles;
refreshFontSelects();
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>drawAll());

const NEWS_TEMPLATES=[
 {id:"ubc",name:"UBC 울산방송",logo:"UBC",accent:"#0b4ea2",shape:"lower",font:"Pretendard",label:"단독"},
 {id:"kbs",name:"KBS",logo:"KBS",accent:"#0057a8",shape:"lower",font:"Noto Sans KR",label:"현장"},
 {id:"mbc",name:"MBC",logo:"MBC",accent:"#003da5",shape:"lower",font:"Pretendard",label:"단독"},
 {id:"sbs",name:"SBS",logo:"SBS",accent:"#0094d9",shape:"lower",font:"Pretendard",label:"현장"},
 {id:"jtbc",name:"JTBC",logo:"JTBC",accent:"#101820",shape:"lower",font:"Noto Sans KR",label:"단독"},
 {id:"ytn",name:"YTN",logo:"YTN",accent:"#e60012",shape:"ticker",font:"Pretendard",label:"속보"},
 {id:"yonhap",name:"연합뉴스TV",logo:"연합뉴스TV",accent:"#005baa",shape:"ticker",font:"Noto Sans KR",label:"뉴스"},
 {id:"channela",name:"채널A",logo:"채널A",accent:"#f26522",shape:"lower",font:"Pretendard",label:"현장"},
 {id:"tvchosun",name:"TV조선",logo:"TV CHOSUN",accent:"#c8102e",shape:"lower",font:"Noto Sans KR",label:"단독"},
 {id:"mbn",name:"MBN",logo:"MBN",accent:"#0072bc",shape:"lower",font:"Pretendard",label:"현장"},
 {id:"ebs",name:"EBS",logo:"EBS",accent:"#00a651",shape:"info",font:"Nanum Gothic",label:"정보"},
 {id:"tornado",name:"토네이도 CG",logo:"UBC",accent:"#123a7d",shape:"lower",font:"Black Han Sans",label:"CG"},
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
 {id:"tornado3d",name:"토네이도 3D 자막",fill:"#ffe600",line:"#123a7d",font:"Black Han Sans",size:180,stroke:22,rot:-3,bubble:false},
 {id:"pop",name:"노랑 팝",fill:"#ffe600",line:"#111111",font:"Black Han Sans",size:150,stroke:18,rot:-3,bubble:false},
];
for(const t of FUN_TEMPLATES)FUN_STYLES[t.id]={fill:t.fill,line:t.line,bubble:t.bubble};

/* v1.6.0 스크롤(하단 띠자막) 템플릿 — 클릭 한 번으로 흐르는 스크롤 페이지로 추가 */
const SCROLL_TEMPLATES=[
 {id:"scroll_lower",name:"하단 스크롤",label:"UBC",accent:"#0b4ea2",bg:"#0a1a33",color:"#ffffff",speed:5,dir:"left",size:56,
  text:"UBC 울산방송입니다. 시청해 주셔서 감사합니다."},
 {id:"scroll_breaking",name:"속보 스크롤",label:"속보",accent:"#7a0f09",bg:"#c81e1e",color:"#fff3b0",speed:8,dir:"left",size:60,
  text:"속보 — 긴급 뉴스가 도착하는 대로 전해 드립니다."},
];
const SCROLL_FIELDS=["scLabel","scAccent","ovTickerText","scSpeed","scDir","scBg","scColor","scSize"];
function scrollTemplate(id){return SCROLL_TEMPLATES.find(t=>t.id===id)||SCROLL_TEMPLATES[0];}
function scrollFieldsFromTemplate(t){
  t=t||SCROLL_TEMPLATES[0];
  return {scLabel:t.label,scAccent:t.accent,ovTickerText:t.text,scSpeed:String(t.speed),scDir:t.dir,scBg:t.bg,scColor:t.color,scSize:String(t.size)};
}
function scrollSceneFromTemplate(t){
  t=t||SCROLL_TEMPLATES[0];
  return {type:"scroll",tpl:t.id,fields:scrollFieldsFromTemplate(t)};
}

function renderTplButtons(boxId,templates,current){
  const box=$(boxId);if(!box)return;
  if(box.dataset.tpl===current&&box.children.length===templates.length){
    [...box.children].forEach(b=>b.classList.toggle("on",b.dataset.tpl===current));
    return;
  }
  box.dataset.tpl=current;box.innerHTML="";
  for(const t of templates){
    const b=document.createElement("button");b.dataset.tpl=t.id;b.textContent=t.name;
    b.classList.toggle("on",t.id===current);box.appendChild(b);
  }
}
function resetNewsExtras(){
  if($("nBg"))$("nBg").value="";
  if($("nPosX"))$("nPosX").value="50";
  if($("nPosY"))$("nPosY").value="80";
}
function applyNewsTemplate(t){
  state.newsTpl=t.id;$("nLogo").value=t.logo;$("nAccent").value=t.accent;
  $("nShape").value=t.shape;$("nFont").value=t.font;$("nLabel").value=t.label;$("nBug").checked=true;
  resetNewsExtras();
  renderTplButtons("newsTpl",NEWS_TEMPLATES,t.id);
  if(typeof setNewsMode==="function" && state.newsEdit==="scroll")setNewsMode("news");
  if(typeof markShapePreset==="function")markShapePreset();
  drawNews();
}
function applyFunTemplate(t){
  state.funTpl=t.id;$("fFill").value=t.fill;$("fLine").value=t.line;$("fFont").value=t.font;
  $("fSize").value=t.size;$("fStroke").value=t.stroke;$("fRot").value=t.rot;
  if($("fBg"))$("fBg").value="";
  ["fSize","fStroke","fRot"].forEach(id=>$(id).dispatchEvent(new Event("input")));
  renderTplButtons("funTpl",FUN_TEMPLATES,t.id);drawFun();
}
renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
renderTplButtons("funTpl",FUN_TEMPLATES,state.funTpl);
$("newsTpl").addEventListener("click",e=>{
  const b=e.target.closest("button[data-tpl]");if(!b)return;
  const t=NEWS_TEMPLATES.find(x=>x.id===b.dataset.tpl);if(t)applyNewsTemplate(t);
});
$("funTpl").addEventListener("click",e=>{
  const b=e.target.closest("button[data-tpl]");if(!b)return;
  const t=FUN_TEMPLATES.find(x=>x.id===b.dataset.tpl);if(t)applyFunTemplate(t);
});

/* ---------- 설정 스냅샷 · 내 템플릿 저장 ---------- */
const NEWS_FIELDS=["nLogo","nLabel","nTitle","nSub","nName","nRole","nAccent","nSize","nShape","nFont","nTrans","nPhoto","nBug","nBg","nPosX","nPosY"];
const FUN_FIELDS=["fText","fSize","fStroke","fFill","fLine","fX","fY","fRot","fPhoto","fFont","fBg"];
const THUMB_FIELDS=["tTitle","tBadge","tSize","tFill","tAccent","tZoom","tDim","tFont"];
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
function saveStore(key,v){try{localStorage.setItem(key,JSON.stringify(v));}catch(e){}}
function refreshMyTpl(kind){
  const sel=$(kind==="news"?"nMyTpl":"fMyTpl");
  const list=loadStore("photoshop-"+kind+"-templates",[]);
  sel.innerHTML='<option value="">저장한 내 템플릿…</option>';
  list.forEach((t,i)=>{const o=document.createElement("option");o.value=i;o.textContent=(t.converted?"⟳ ":"")+t.name;sel.appendChild(o);});
  if(typeof renderProdMyTemplates==="function")renderProdMyTemplates();
}
function wireMyTpl(kind){
  const pre=kind==="news"?"n":"f";
  refreshMyTpl(kind);
  $("btnSave"+(kind==="news"?"News":"Fun")+"Tpl").addEventListener("click",()=>{
    const name=$(pre+"TplName").value.trim();if(!name){toast("템플릿 이름을 입력하세요");return;}
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    const snap={name,tpl:kind==="news"?state.newsTpl:state.funTpl,
      fields:collectFields(kind==="news"?NEWS_FIELDS:FUN_FIELDS)};
    const i=list.findIndex(t=>t.name===name);
    if(i>=0)list[i]=snap;else list.push(snap);
    saveStore("photoshop-"+kind+"-templates",list);refreshMyTpl(kind);
    toast("내 템플릿으로 저장했습니다: "+name);
  });
  $("btnLoad"+(kind==="news"?"News":"Fun")+"Tpl").addEventListener("click",()=>{
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    const t=list[+$(pre+"MyTpl").value];if(!t){toast("불러올 템플릿을 고르세요");return;}
    if(kind==="news"){state.newsTpl=t.tpl;renderTplButtons("newsTpl",NEWS_TEMPLATES,t.tpl);}
    else{state.funTpl=t.tpl;renderTplButtons("funTpl",FUN_TEMPLATES,t.tpl);}
    applyFields(t.fields);drawAll();toast("템플릿을 불러왔습니다: "+t.name);
  });
  $("btnDel"+(kind==="news"?"News":"Fun")+"Tpl").addEventListener("click",()=>{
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
  const files=[...(e.clipboardData?e.clipboardData.files:[])].filter(f=>f.type.startsWith("image/"));
  if(!files.length)return;
  e.preventDefault();
  const named=files.map((f,i)=>new File([f],"캡처"+(files.length>1?"-"+(i+1):"")+".png",{type:f.type}));
  processCutFiles(named);
});

/* ---------- 장면 플레이리스트 (썸네일 목록, Play-Recoder 방식) ---------- */
const SCENE_MAX=500;
const SCENE_DEFS={
  news:{label:"뉴스자막",fields:NEWS_FIELDS,tab:"news",w:1920,h:1080},
  fun:{label:"예능자막",fields:FUN_FIELDS,tab:"fun",w:1920,h:1080},
  scroll:{label:"스크롤",fields:SCROLL_FIELDS,tab:"broadcast",w:1920,h:1080},
  thumb:{label:"썸네일",fields:THUMB_FIELDS,tab:"thumb",w:1280,h:720},
};
var ATTR_TYPES={
  news:{font:"nFont", size:"nSize",  color:"nAccent"},
  fun: {font:"fFont", size:"fSize",  color:"fFill",  stroke:"fStroke"},
  thumb:{font:"tFont",size:"tSize",  color:"tFill"},
};
function sceneTitle(scene){
  const f=scene.fields||{};
  const raw=f.nTitle||f.fText||f.tTitle||f.ovTickerText||"";
  return raw.split("\n")[0].trim()||SCENE_DEFS[scene.type].label;
}
function snapshotScene(type){
  const tpl=type==="news"?state.newsTpl:type==="fun"?state.funTpl:type==="scroll"?state.scrollTpl:state.thumb.pos;
  return {type,tpl,fields:collectFields(SCENE_DEFS[type].fields)};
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

/* v1.6.0 스크롤(하단 띠자막) 장면 그리기 — now를 주면 시간에 따라 흐른다 */
function drawScrollScene(cv,now,opts){
  const x=cv.getContext("2d"),W=1920,H=1080;
  x.clearRect(0,0,W,H);
  const f=(opts&&opts.fields)||{
    label:$("scLabel")?$("scLabel").value.trim():"",
    text:$("ovTickerText")?$("ovTickerText").value:"",
    speed:+($("scSpeed")?$("scSpeed").value:5)||5,
    dir:($("scDir")?$("scDir").value:"left")||"left",
    bg:($("scBg")?$("scBg").value:"#0a1a33")||"#0a1a33",
    color:($("scColor")?$("scColor").value:"#ffffff")||"#ffffff",
    accent:($("scAccent")?$("scAccent").value:"#0b4ea2")||"#0b4ea2",
    size:+($("scSize")?$("scSize").value:56)||56,
  };
  const bandH=Math.max(92,Math.min(170,Math.round(f.size*2.05)));
  const y=H-bandH;
  x.fillStyle=f.bg||"#0a1a33";x.fillRect(0,y,W,bandH);
  x.fillStyle="rgba(255,255,255,.18)";x.fillRect(0,y,W,4);
  x.fillStyle="rgba(0,0,0,.25)";x.fillRect(0,y+bandH-4,W,4);
  const label=(f.label||"").trim()||"뉴스";
  x.font=`900 ${Math.round(bandH*0.46)}px ${fontFamily("Pretendard")}`;
  const labW=Math.max(170,x.measureText(label).width+84);
  x.fillStyle=f.accent||"#0b4ea2";x.fillRect(0,y,labW,bandH);
  x.fillStyle="rgba(255,255,255,.22)";x.fillRect(labW-4,y,4,bandH);
  x.fillStyle="#ffffff";x.textAlign="center";x.textBaseline="middle";
  x.fillText(label,labW/2,y+bandH/2+2);
  x.save();x.beginPath();x.rect(labW,y,W-labW,bandH);x.clip();
  const size=Math.max(24,+f.size||56);
  x.font=`800 ${size}px ${fontFamily("Pretendard")}`;x.textAlign="left";x.textBaseline="middle";
  const text=(f.text||"")+(f.text?"":" ");
  const tw=x.measureText(text).width;
  const areaW=W-labW;const gap=200;const span=areaW+tw+gap;
  const speedPx=(+f.speed||5)*38;
  const elapsed=now!=null?(now-(state.overlay&&state.overlay.tickerStart?state.overlay.tickerStart:Date.now())):1500;
  const t=((elapsed/1000*speedPx)%span+span)%span;
  let tx;
  if(f.dir==="right")tx=labW-tw+t;      // 왼쪽 밖에서 오른쪽으로 들어온다
  else tx=W-t;                           // 오른쪽 밖에서 왼쪽으로 들어온다
  x.fillStyle=f.color||"#ffffff";
  x.fillText(text,tx,y+bandH/2+2);
  x.restore();
  x.textAlign="left";x.textBaseline="alphabetic";
}

/* 장면 썸네일: 실제 자막을 작게 그려 캐시한다 (내용이 바뀐 장면만 다시 그림) */
const sceneThumbCache=new Map();
function sceneThumb(scene){
  const key=JSON.stringify(scene);
  const hit=sceneThumbCache.get(key);
  if(hit)return hit;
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
  if(sceneThumbCache.size>600)sceneThumbCache.delete(sceneThumbCache.keys().next().value);
  sceneThumbCache.set(key,url);
  return url;
}
if(document.fonts&&document.fonts.ready){
  document.fonts.ready.then(()=>{sceneThumbCache.clear();renderScenes();});
}
/* 목록 20~30줄: 목록 높이에 맞춰 한 줄 높이를 조절한다 (23~36px, 24줄 기준) */
function fitSceneRows(){
  const box=$("sceneList");
  if(!box||!box.clientHeight||box.classList.contains("thumbview"))return;
  const h=Math.max(23,Math.min(36,Math.floor((box.clientHeight-2*23)/24)));
  box.style.setProperty("--scene-row-h",h+"px");
  box.classList.toggle("compact",h<30);
  const lh=$("lhThumb");
  if(lh)lh.style.width=((h-8)*16/9)+"px";
}
if(window.ResizeObserver)new ResizeObserver(()=>fitSceneRows()).observe($("sceneList"));
window.addEventListener("resize",fitSceneRows);

/* ---------- 급한 수정: 방송송출 화면에서 선택 장면을 바로 고친다 ---------- */
const QUICK_FIELDS={
  news:[["nLabel","라벨",0.55],["nTitle","제목",2.2],["nSub","부제",1.5],
        ["nName","이름",0.8],["nRole","직함",0.8]],
  fun:[["fText","자막 글자",1]],
  scroll:[["scLabel","라벨",0.65],["ovTickerText","스크롤 문구",3]],
  thumb:[["tTitle","큰 제목",2.4],["tBadge","배지",0.8]],
};
let quickBuiltFor="";
function ensureQuickLoaded(i){
  if(state.quickLoaded===i||!state.scenes[i])return;
  const prev=state.editingScene;
  state.editingScene=-1;              // 불러오는 동안 자동저장 리스너가 끼지 않게
  applyScene(state.scenes[i]);
  state.editingScene=i;state.quickLoaded=i;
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
    if(state.cgRunning&&state.cgPgm===i&&state.scenes[i])
      sendCgFrame(composeBroadcast(state.scenes[i]),0).then(cgStatusText).catch(()=>{});
  },180);
}
function renderQuickEdit(){
  const box=$("quickFields");if(!box)return;
  const i=state.cgCursor||0,scene=state.scenes[i];
  $("quickName").textContent=scene?(i+1)+"번 · "+sceneTitle(scene):"선택 장면 없음";
  const key=scene?i+":"+scene.type:"";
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
  box.style.gridTemplateColumns=defs.map(d=>d[2]+"fr").join(" ");
  for(const [field,label] of defs){
    const wrap=document.createElement("div");wrap.className="qfield";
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
function standbyScene(i,announce){
  if(!state.scenes[i])return;
  state.cgCursor=i;state.cgPreview=i;
  if(state.sel!=="clock"&&state.sel!=="logo")state.sel="cg";
  renderScenes();drawCgPvw();
  if(announce)toast("스탠바이 — "+(i+1)+"번 장면 PVW (스페이스바를 누르면 TAKE 송출)");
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
  state.scenes.forEach((scene,i)=>{
    const isPvw=i===state.cgPreview,isPgm=i===state.cgPgm,isCursor=i===(state.cgCursor||0);
    const row=document.createElement("div");
    row.className="scene"+(isPvw?" on":"")+(isPgm?" pgmrow":"")+(isCursor?" cursor":"");
    row.title="누르면 PVW 스탠바이, 두 번 누르면 바로 송출 (↑↓ 선택 · 엔터 스탠바이 · 스페이스바 TAKE)";
    const srow=document.createElement("div");srow.className="srow";
    const num=document.createElement("b");num.textContent=String(i+1).padStart(3,"0");
    const img=document.createElement("img");img.className="thumb";img.alt="";
    const thumbUrl=sceneThumb(scene);if(thumbUrl)img.src=thumbUrl;
    const info=document.createElement("div");info.className="sinfo";
    const title=document.createElement("div");title.className="stitle";
    title.textContent=sceneTitle(scene);
    const kind=document.createElement("div");kind.className="skind";
    const kindLabel=document.createElement("span");kindLabel.className="kindlabel";
    kindLabel.textContent=SCENE_DEFS[scene.type].label+
      (scene.cue?" · "+scene.cue:"");kind.appendChild(kindLabel);
    if(isPgm){const b=document.createElement("span");b.className="badge pgm";b.textContent="● PGM 송출 중";kind.appendChild(b);}
    if(isPvw){const b=document.createElement("span");b.className="badge pvw";b.textContent="PVW 스탠바이";kind.appendChild(b);}
    info.append(title,kind);
    srow.append(num,img,info);
    const btns=document.createElement("div");btns.className="sbtns";
    for(const [label,cls,fn,tip] of [["▶ 송출","play",()=>takeScene(i),"이 장면 바로 송출"],
        ["✎","",()=>editScene(i),"편집 탭에서 자세히 편집"]]){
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
}
function takeScene(i){
  state.cgCursor=i;state.cgPreview=i;renderScenes();drawCgPvw();cgTake();
}
function moveScene(i,dir){
  const j=i+dir;if(j<0||j>=state.scenes.length)return;
  [state.scenes[i],state.scenes[j]]=[state.scenes[j],state.scenes[i]];
  for(const k of ["editingScene","cgPreview","cgPgm","cgCursor"]){
    if(state[k]===i)state[k]=j;else if(state[k]===j)state[k]=i;
  }
  state.quickLoaded=-1;
  persistScenes();renderScenes();drawCgPvw();
}
function dupScene(i){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  state.scenes.splice(i+1,0,JSON.parse(JSON.stringify(state.scenes[i])));
  for(const k of ["cgPreview","cgPgm","cgCursor"])if(state[k]>i)state[k]++;
  persistScenes();renderScenes();drawCgPvw();
}
function delScene(i){
  state.scenes.splice(i,1);
  if(state.editingScene===i)state.editingScene=-1;
  else if(state.editingScene>i)state.editingScene--;
  if(state.cgPgm===i)state.cgPgm=-1;else if(state.cgPgm>i)state.cgPgm--;
  if(state.cgPreview>i)state.cgPreview--;
  if(state.cgCursor>i)state.cgCursor--;
  state.cgPreview=Math.max(0,Math.min(state.cgPreview,state.scenes.length-1));
  state.cgCursor=Math.max(0,Math.min(state.cgCursor||0,state.scenes.length-1));
  state.quickLoaded=-1;
  persistScenes();renderScenes();drawCgPvw();
}
function applyScene(scene){
  if(!scene)return;
  const prevApplying=state.applyingScene;
  state.applyingScene=true;
  try{
    if(scene.type==="news"){
      state.newsTpl=scene.tpl;
      renderTplButtons("newsTpl",NEWS_TEMPLATES,scene.tpl);
      const fields=Object.assign({nBg:"",nPosX:"50",nPosY:"80"},scene.fields||{});
      applyFields(fields,true);
    }else if(scene.type==="fun"){
      state.funTpl=scene.tpl;
      renderTplButtons("funTpl",FUN_TEMPLATES,scene.tpl);
      const fields=Object.assign({fBg:""},scene.fields||{});
      applyFields(fields,true);
    }else if(scene.type==="scroll"){
      state.scrollTpl=scene.tpl||"scroll_lower";
      const fields=Object.assign({},scrollFieldsFromTemplate(scrollTemplate(scene.tpl)),scene.fields||{});
      applyFields(fields,true);
    }else if(scene.type==="thumb"){
      state.thumb.pos=scene.tpl;
      document.querySelectorAll("#tPos button").forEach(x=>x.classList.toggle("on",x.dataset.pos===scene.tpl));
      applyFields(scene.fields||{},true);
    }
  }finally{state.applyingScene=prevApplying;}
}
function editScene(i){
  const scene=state.scenes[i];if(!scene)return;
  state.cgCursor=i;state.editingScene=-1;applyScene(scene);
  state.editingScene=i;state.quickLoaded=i;
  state.prodEditing={index:i,type:scene.type};
  if(scene.type==="news"&&typeof setNewsMode==="function")setNewsMode("news");
  const tab=SCENE_DEFS[scene.type].tab;
  if(tab!=="broadcast"){
    const tb=document.querySelector('#tabs button[data-page="'+tab+'"]');if(tb)tb.click();
  }else{
    renderScenes();drawCgPvw();
  }
  toast((i+1)+"번 장면 편집 중 — 고치면 자동 저장됩니다");
}
function addScene(type){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  state.scenes.push(snapshotScene(type));
  const i=state.scenes.length-1;
  state.editingScene=i;
  state.prodEditing={index:i,type};
  state.cgCursor=i;state.cgPreview=i;state.quickLoaded=i;
  persistScenes();renderScenes();drawCgPvw(true);
  toast("📡 방송송출 "+(i+1)+"번 페이지로 추가했습니다 — 계속 다음 자막을 만들어 넘기세요");
}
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
  state.scenes=[];state.editingScene=-1;state.cgPreview=0;state.cgPgm=-1;state.cgCursor=0;state.quickLoaded=-1;persistScenes();renderScenes();drawCgPvw();
});
/* 편집 중인 장면은 입력할 때마다 자동 저장 */
document.addEventListener("input",e=>{
  if(state.applyingScene)return;
  const i=state.editingScene;if(i<0||!state.scenes[i])return;
  const type=state.scenes[i].type;
  if(e.target&&SCENE_DEFS[type].fields.includes(e.target.id)){
    const prev=state.scenes[i];
    const snap=snapshotScene(type);
    if(prev.layout)snap.layout=prev.layout;
    if(prev.cue)snap.cue=prev.cue;
    state.scenes[i]=snap;persistScenes();renderScenes();
  }
});
function renderSceneCanvas(scene,now){
  const def=SCENE_DEFS[scene.type],c=mkCanvas(def.w,def.h);
  applyScene(scene);
  if(scene.type==="news")drawNews(c,true);
  else if(scene.type==="fun")drawFun(c,true);
  else if(scene.type==="scroll")drawScrollScene(c,now,null);
  else drawThumb(c);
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
  try{
    const data=JSON.parse(await f.text());
    const scenes=(data.scenes||data).filter(s=>s&&SCENE_DEFS[s.type]).slice(0,SCENE_MAX);
    if(!scenes.length)throw new Error("장면이 없습니다");
    state.scenes=scenes;state.editingScene=-1;state.cgPreview=0;state.cgPgm=-1;state.cgCursor=0;state.quickLoaded=-1;persistScenes();renderScenes();drawCgPvw();
    toast("장면 "+scenes.length+"장을 불러왔습니다");
  }catch(err){toast("불러오기 실패: "+err.message);}
});
state.scenes=loadStore("photoshop-scenes",[]).filter(s=>s&&SCENE_DEFS[s.type]).slice(0,SCENE_MAX);
/* 첫 실행(저장된 목록 없음): 예시 페이지 3장(뉴스 UBC · 하단 스크롤 · 예능)을 넣어 둔다 */
try{
  if(localStorage.getItem("photoshop-scenes")===null&&!state.scenes.length){
    const t=NEWS_TEMPLATES.find(x=>x.id==="ubc")||NEWS_TEMPLATES[0];
    state.newsTpl=t.id;$("nLogo").value=t.logo;$("nAccent").value=t.accent;$("nShape").value=t.shape;
    $("nFont").value=t.font;$("nLabel").value=t.label;$("nBug").checked=true;
    if($("nBg")){$("nBg").value="";$("nPosX").value="50";$("nPosY").value="80";}
    $("nTitle").value="울산 태화강 국가정원 봄꽃 축제 개막";$("nSub").value="시민·관광객 발길 이어져";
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
$("sceneList").tabIndex=-1;
function renderCgScenes(){
  const pv=state.scenes[state.cgPreview];
  const pvw=$("cgPvwName"),pgm=$("cgPgmName");
  if(pvw)pvw.textContent=pv?(state.cgPreview+1)+"번 · "+sceneTitle(pv):"장면 없음";
  if(pgm)pgm.textContent=state.cgPgm>=0&&state.scenes[state.cgPgm]
    ?(state.cgPgm+1)+"번 · "+sceneTitle(state.scenes[state.cgPgm]):"없음";
}
/* ---------- v1.6.0 방송 오버레이: [F7] 시계 · [F8] 로고 상시 레이어 (페이지가 바뀌어도 유지) ---------- */
state.overlay={logoImg:null,clockOffset:0,clockSource:"",tickerStart:Date.now(),rects:{clock:null,logo:null}};
function overlaySettings(){
  return {logoOn:$("ovLogoOn").checked,logoPos:$("ovLogoPos").value,logoSize:+$("ovLogoSize").value,
    clockOn:$("ovClockOn").checked,clockPos:$("ovClockPos").value};
}
function overlayRectsKey(){return "photoshop-overlay-rects";}
function saveOverlayRects(){saveStore(overlayRectsKey(),state.overlay.rects||{clock:null,logo:null});}
function clearOverlayRect(kind){
  if(!state.overlay.rects)state.overlay.rects={clock:null,logo:null};
  state.overlay.rects[kind]=null;saveOverlayRects();
}
function setOverlayRect(kind,r){
  if(!state.overlay.rects)state.overlay.rects={clock:null,logo:null};
  state.overlay.rects[kind]={x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.w),h:Math.round(r.h)};
  const sel=kind==="clock"?$("ovClockPos"):$("ovLogoPos");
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
  const img=state.overlay.logoImg;
  const w=Math.max(40,+$("ovLogoSize").value||180);
  const h=img?Math.max(1,Math.round(w*img.height/Math.max(1,img.width))):Math.round(w*0.5);
  let pos=$("ovLogoPos").value;if(pos==="custom")pos="tl";
  return {x:pos.endsWith("l")?m:W-m-w,y:pos.startsWith("t")?40:H-m-h,w,h};
}
function saveOverlay(){
  saveStore("photoshop-overlay",overlaySettings());
  drawCgPvw(true);
}
function loadOverlay(){
  const s=loadStore("photoshop-overlay",null);
  if(s){
    $("ovLogoOn").checked=s.logoOn===true;
    $("ovLogoPos").value=s.logoPos||"tl";
    $("ovLogoSize").value=s.logoSize||180;
    $("ovClockOn").checked=!!s.clockOn;
    $("ovClockPos").value=s.clockPos||"tr";
  }else{
    $("ovLogoOn").checked=false;$("ovClockOn").checked=false;$("ovLogoPos").value="tl";
  }
  const r=loadStore(overlayRectsKey(),null);
  if(r&&typeof r==="object"){
    state.overlay.rects={clock:r.clock||null,logo:r.logo||null};
    if(state.overlay.rects.clock)$("ovClockPos").value="custom";
    if(state.overlay.rects.logo)$("ovLogoPos").value="custom";
  }
  $("ovLogoSizeVal").textContent=$("ovLogoSize").value;
  try{const data=localStorage.getItem("photoshop-overlay-logo");if(data)setLogoImage(data,false);}catch(e){}
  syncLayerButtons();
}
function setLogoImage(src,announce){
  const img=new Image();
  img.onload=()=>{state.overlay.logoImg=img;
    $("ovLogoStatus").textContent="로고 준비 완료 ("+img.width+"×"+img.height+")"+(/\.gif|data:image\/gif/i.test(src.slice(0,60))?" · GIF 움짤":"");
    drawCgPvw(true);};
  img.onerror=()=>{$("ovLogoStatus").textContent="로고를 열지 못했습니다";};
  img.src=src;
  if(announce)toast("로고를 넣었습니다");
}
$("ovLogoFile").addEventListener("change",e=>{
  const f=e.target.files[0];e.target.value="";if(!f)return;
  const reader=new FileReader();
  reader.onload=()=>{
    setLogoImage(reader.result,true);
    clearOverlayRect("logo");
    try{
      if(reader.result.length<2500000)localStorage.setItem("photoshop-overlay-logo",reader.result);
      else $("ovLogoStatus").textContent="로고가 커서 이번 실행에서만 씁니다 (다음 실행 때 다시 넣어 주세요)";
    }catch(err){}
  };
  reader.readAsDataURL(f);
});
async function syncNaverClock(announce){
  try{
    const t0=Date.now();
    const r=await fetch("/api/clock");
    const d=await r.json();
    if(!d.ok)throw new Error(d.error||"실패");
    const t1=Date.now();
    state.overlay.clockOffset=d.epoch_ms+(t1-t0)/2-t1;
    state.overlay.clockSource=d.source||"naver";
    $("clockStatus").textContent="네이버 시계 연동 완료 · 차이 "+Math.round(state.overlay.clockOffset)+"ms";
    if(announce)toast("네이버 시계와 맞췄습니다");
  }catch(err){
    state.overlay.clockOffset=0;state.overlay.clockSource="pc";
    $("clockStatus").textContent="네이버 연동 실패 — 이 컴퓨터 시간으로 표시합니다";
    if(announce)toast("네이버 시계 연동 실패, 컴퓨터 시간으로 표시합니다");
  }
  drawCgPvw(true);
}
$("btnClockSync").addEventListener("click",()=>syncNaverClock(true));
["ovLogoOn","ovLogoPos","ovLogoSize","ovClockOn","ovClockPos"]
  .forEach(id=>$(id).addEventListener("input",()=>{
    $("ovLogoSizeVal").textContent=$("ovLogoSize").value;
    if(id==="ovClockPos"&&$("ovClockPos").value!=="custom")clearOverlayRect("clock");
    if(id==="ovLogoPos"&&$("ovLogoPos").value!=="custom")clearOverlayRect("logo");
    if(id==="ovLogoSize"&&$("ovLogoPos").value!=="custom")clearOverlayRect("logo");
    if(id==="ovClockOn"&&$("ovClockOn").checked&&!state.overlay.clockSource)syncNaverClock(false);
    syncLayerButtons();saveOverlay();
    if(typeof updateAttrPanel==="function")updateAttrPanel();
  }));
function syncLayerButtons(){
  const ck=$("btnLayerClock"),lg=$("btnLayerLogo");
  if(ck){const on=$("ovClockOn").checked;ck.classList.toggle("on",on);ck.setAttribute("aria-pressed",on?"true":"false");}
  if(lg){const on=$("ovLogoOn").checked;lg.classList.toggle("on",on);lg.setAttribute("aria-pressed",on?"true":"false");}
}
function toggleLayer(kind){
  const box=kind==="clock"?$("ovClockOn"):$("ovLogoOn");
  if(!box)return;
  const on=!box.checked;box.checked=on;
  if(kind==="clock"){
    if(on&&!state.overlay.clockSource)syncNaverClock(false);
    toast(on?"[F7] 시계 레이어 ON AIR — 페이지가 바뀌어도 유지됩니다":"[F7] 시계 레이어 꺼짐");
  }else{
    if(on&&!state.overlay.logoImg){$("ovLogoFile").click();toast("[F8] 로고 레이어 ON — GIF/PNG 로고 파일을 고르세요");}
    else toast(on?"[F8] 로고 레이어 ON AIR — 페이지가 바뀌어도 유지됩니다":"[F8] 로고 레이어 꺼짐");
  }
  syncLayerButtons();saveOverlay();
  if(typeof updateAttrPanel==="function")updateAttrPanel();
}
$("btnLayerClock").addEventListener("click",()=>toggleLayer("clock"));
$("btnLayerLogo").addEventListener("click",()=>toggleLayer("logo"));
/* F7·F8은 텍스트 입력칸에 포커스가 있어도 상시 레이어 토글로 동작 (캡처 단계에서 preventDefault) */
window.addEventListener("keydown",e=>{
  if(!$("page-broadcast")||!$("page-broadcast").classList.contains("on"))return;
  if(e.key==="F7"){e.preventDefault();e.stopPropagation();if(!e.repeat)toggleLayer("clock");}
  else if(e.key==="F8"){e.preventDefault();e.stopPropagation();if(!e.repeat)toggleLayer("logo");}
},true);
function drawClockBox(x,r,now){
  const d=new Date((now||Date.now())+state.overlay.clockOffset);
  const pad=n=>String(n).padStart(2,"0");
  const time=pad(d.getHours())+":"+pad(d.getMinutes())+":"+pad(d.getSeconds());
  const date=(d.getMonth()+1)+"월 "+d.getDate()+"일";
  const bw=300,bh=120;
  x.save();x.translate(r.x,r.y);x.scale(r.w/bw,r.h/bh);
  x.fillStyle="rgba(8,20,40,.90)";rr(x,0,0,bw,bh,16);x.fill();
  x.strokeStyle="rgba(111,208,255,.55)";x.lineWidth=2;rr(x,1,1,bw-2,bh-2,15);x.stroke();
  x.textAlign="center";x.textBaseline="middle";
  x.fillStyle="#7fd0ff";x.font='700 24px '+fontFamily("Pretendard");x.fillText(date,bw/2,27);
  x.fillStyle="#ffffff";x.font='900 54px '+fontFamily("Pretendard");x.fillText(time,bw/2,76);
  x.restore();
}
function drawBroadcastOverlay(x,W,H,now){
  const s=overlaySettings();
  now=now||Date.now();
  x.save();
  if(s.logoOn&&state.overlay.logoImg){
    const img=state.overlay.logoImg;
    const r=getOverlayRect("logo",W,H);
    x.drawImage(img,r.x,r.y,r.w,r.h);
  }
  if(s.clockOn)drawClockBox(x,getOverlayRect("clock",W,H),now);
  x.restore();
}
function composeBroadcast(scene,now){
  const c=mkCanvas(1920,1080),x=c.getContext("2d");
  const t=now==null?Date.now():now;   // 라이브 스크롤·시계는 지금 시각으로 그린다
  if(scene)x.drawImage(renderSceneFinal(scene,t),0,0);
  drawBroadcastOverlay(x,1920,1080,t);
  return c;
}
loadOverlay();
setInterval(()=>{
  if(!$("page-broadcast").classList.contains("on"))return;
  const s=overlaySettings();
  const pv=state.scenes[state.cgPreview],pg=state.cgPgm>=0?state.scenes[state.cgPgm]:null;
  const animated=(s.logoOn&&state.overlay.logoImg)||s.clockOn||(pv&&pv.type==="scroll")||(pg&&pg.type==="scroll");
  if(!animated)return;
  drawCgPvw(true);
  if(state.cgRunning&&state.cgPgm>=0&&pg&&!state.cgSending){
    state.cgSending=true;
    sendCgFrame(composeBroadcast(pg),0).catch(()=>{}).finally(()=>{state.cgSending=false;});
  }
},120);

/* ---------- 가운데 PVW / PGM 모니터 (송출 중심) · 선택·드래그 ---------- */
function getSelName(scene){
  if(state.sel==="clock")return "시계 레이어";
  if(state.sel==="logo")return "로고 레이어";
  if(!scene)return "선택 없음";
  const d=SCENE_DEFS[scene.type];
  return (scene.type==="scroll"?"스크롤 띠자막":d.label+" 자막");
}
function getSelBBox(scene){
  if(state.sel==="clock"){
    if(!$("ovClockOn").checked)return null;
    const r=getOverlayRect("clock",1920,1080);return {x:r.x,y:r.y,w:r.w,h:r.h};
  }
  if(state.sel==="logo"){
    if(!$("ovLogoOn").checked||!state.overlay.logoImg)return null;
    const r=getOverlayRect("logo",1920,1080);return {x:r.x,y:r.y,w:r.w,h:r.h};
  }
  if(!scene)return null;
  const L=sceneLayout(scene);
  return {x:L.dx-960*(L.scale-1),y:L.dy-540*(L.scale-1),w:1920*L.scale,h:1080*L.scale};
}
function drawStudioBg(x){
  x.clearRect(0,0,1920,1080);
  const g=x.createLinearGradient(0,0,0,1080);
  g.addColorStop(0,"#111823");g.addColorStop(1,"#0a0f16");
  x.fillStyle=g;x.fillRect(0,0,1920,1080);
  x.strokeStyle="rgba(120,160,210,.07)";x.lineWidth=2;
  for(let gx=240;gx<1920;gx+=240){x.beginPath();x.moveTo(gx,0);x.lineTo(gx,1080);x.stroke();}
  for(let gy=270;gy<1080;gy+=270){x.beginPath();x.moveTo(0,gy);x.lineTo(1920,gy);x.stroke();}
}
function drawPvwSelection(x,scene){
  const bb=getSelBBox(scene);if(!bb)return;
  x.save();
  x.strokeStyle="rgba(0,0,0,.55)";x.lineWidth=10;x.setLineDash([]);x.strokeRect(bb.x,bb.y,bb.w,bb.h);
  x.strokeStyle="#3ec6ff";x.lineWidth=5;x.setLineDash([18,10]);x.strokeRect(bb.x,bb.y,bb.w,bb.h);
  x.setLineDash([]);
  const hs=34,hx=bb.x+bb.w-hs/2,hy=bb.y+bb.h-hs/2;
  x.fillStyle="#3ec6ff";x.fillRect(hx,hy,hs,hs);
  x.strokeStyle="#06121f";x.lineWidth=3;x.strokeRect(hx,hy,hs,hs);
  const label=getSelName(scene)+" · 끌어 이동 / 모서리 크기";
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
  const scene=state.cgPgm>=0?state.scenes[state.cgPgm]:null;
  const x=cv.getContext("2d");
  cv.width=1920;cv.height=1080;
  drawStudioBg(x);
  if(!scene){
    x.fillStyle="#6d7f95";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";x.textBaseline="middle";
    x.fillText("PGM 없음 — TAKE를 누르면 여기로 나갑니다",960,540);
    drawBroadcastOverlay(x,1920,1080);
    return;
  }
  x.drawImage(composeBroadcast(scene),0,0);
}
function drawCgPvw(light){
  const scene=state.scenes[state.cgPreview],cv=$("cvCgPvw");if(!cv)return;
  const x=cv.getContext("2d");
  cv.width=1920;cv.height=1080;
  drawStudioBg(x);
  if(!scene){
    x.fillStyle="#6d7f95";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";x.textBaseline="middle";
    x.fillText("뉴스자막·예능자막 탭에서 템플릿을 고르고 [방송송출 목록에 추가]하세요",960,540);
  }else{
    x.drawImage(composeBroadcast(scene),0,0);
  }
  drawPvwSelection(x,scene);
  drawCgPgm();
  if(!light)drawAll();
  renderCgScenes();
  updateCenterSel();
}
/* PVW 모니터에서 직접 드래그: 자막·시계·로고 위치 이동 / 모서리 드래그로 크기 조절 */
(function pvwPointer(){
  const cv=$("cvCgPvw");if(!cv)return;
  let drag=null;
  const MIN={clock:{w:140,h:56},logo:{w:48,h:24}};
  function pt(e){const r=cv.getBoundingClientRect();return {x:(e.clientX-r.left)*1920/r.width,y:(e.clientY-r.top)*1080/r.height};}
  cv.addEventListener("pointerdown",e=>{
    if(!$("page-broadcast").classList.contains("on"))return;
    const scene=state.scenes[state.cgPreview];
    const p=pt(e);
    const bb=getSelBBox(scene);
    if(bb&&Math.abs(p.x-(bb.x+bb.w))<52&&Math.abs(p.y-(bb.y+bb.h))<52){
      drag={mode:"resize",sel:state.sel,start:p,orig:Object.assign({},bb)};
    }else{
      let sel="cg";
      const ck=$("ovClockOn").checked?getOverlayRect("clock",1920,1080):null;
      const lg=($("ovLogoOn").checked&&state.overlay.logoImg)?getOverlayRect("logo",1920,1080):null;
      if(ck&&p.x>=ck.x&&p.x<=ck.x+ck.w&&p.y>=ck.y&&p.y<=ck.y+ck.h)sel="clock";
      else if(lg&&p.x>=lg.x&&p.x<=lg.x+lg.w&&p.y>=lg.y&&p.y<=lg.y+lg.h)sel="logo";
      state.sel=sel;
      const L=sceneLayout(scene);
      const cur=sel==="clock"?getOverlayRect("clock",1920,1080):sel==="logo"?getOverlayRect("logo",1920,1080):{dx:L.dx,dy:L.dy};
      drag={mode:"move",sel,start:p,orig:Object.assign({},cur)};
    }
    try{cv.setPointerCapture(e.pointerId);}catch(err){}
    cv.style.cursor="grabbing";
    if(typeof updateAttrPanel==="function")updateAttrPanel();
    drawCgPvw(true);
    e.preventDefault();
  });
  cv.addEventListener("pointermove",e=>{
    if(!drag)return;
    const p=pt(e);
    const scene=state.scenes[state.cgPreview];
    if(drag.sel==="cg"){
      if(!scene)return;
      if(drag.mode==="move"){
        setSceneLayout(scene,{dx:Math.max(-1600,Math.min(1600,drag.orig.dx+(p.x-drag.start.x))),
          dy:Math.max(-900,Math.min(900,drag.orig.dy+(p.y-drag.start.y)))});
      }else{
        const newW=Math.max(240,p.x-drag.orig.x);
        const ns=Math.max(0.3,Math.min(2.5,newW/1920));
        setSceneLayout(scene,{dx:drag.orig.x+960*(ns-1),scale:ns});
      }
      persistScenes();
    }else{
      const cur=getOverlayRect(drag.sel,1920,1080);
      const mm=MIN[drag.sel];
      if(drag.mode==="move"){
        setOverlayRect(drag.sel,{x:Math.max(-cur.w+80,Math.min(1920-80,drag.orig.x+(p.x-drag.start.x))),
          y:Math.max(0,Math.min(1080-30,drag.orig.y+(p.y-drag.start.y))),w:cur.w,h:cur.h});
      }else{
        setOverlayRect(drag.sel,{x:drag.orig.x,y:drag.orig.y,
          w:Math.max(mm.w,Math.min(1920-drag.orig.x,p.x-drag.orig.x)),
          h:Math.max(mm.h,Math.min(1080-drag.orig.y,p.y-drag.orig.y))});
      }
    }
    if(typeof updateAttrPanel==="function")updateAttrPanel();
    drawCgPvw(true);
    e.preventDefault();
  });
  function endDrag(){
    if(!drag)return;
    drag=null;cv.style.cursor="grab";
    const scene=state.scenes[state.cgPreview];
    if(scene){
      persistScenes();
      if(state.cgRunning&&state.cgPgm===state.cgPreview&&state.scenes[state.cgPgm])
        sendCgFrame(composeBroadcast(state.scenes[state.cgPgm]),0).then(cgStatusText).catch(()=>{});
    }
    drawCgPvw(true);
    if(typeof renderScenes==="function")renderScenes();
  }
  cv.addEventListener("pointerup",endDrag);
  cv.addEventListener("pointercancel",endDrag);
})();
async function cgPost(path,body){
  const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(body||{})});
  return r.json();
}
function cgStatusText(d){
  state.cgRunning=!!d.running;
  const lamp=$("cgOnAir");
  if(lamp){lamp.textContent=d.running?"● ON AIR 송출 중":"송출 꺼짐";
    lamp.classList.toggle("live",!!d.running);}
  const pill=$("dlPill");
  if(pill){
    pill.classList.toggle("live",!!d.running);
    pill.innerHTML=d.running?"DeckLink <b>ON AIR</b>":"DeckLink <b>OFF</b>";
    pill.title=d.running?("Fill="+(d.fill||"")+" / Key="+(d.key||"")+" / "+(d.format||"")):"DeckLink Fill/Key 출력 꺼짐";
  }
  const st=$("cgStatus");
  if(st)st.textContent=d.running
    ?"● 송출 중 · Fill="+d.fill+" / Key="+d.key+" / "+d.format+" · "+d.frames+"프레임"
    :"송출 꺼짐"+(d.error?" · "+d.error:"");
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
    headers:{"Content-Type":"application/octet-stream"},body:img.data.buffer});
  return r.json();
}
async function cgTake(keepPgm){
  const target=keepPgm&&state.cgPgm>=0?state.cgPgm:state.cgPreview;
  const scene=state.scenes[target];
  if(!scene){toast("송출할 장면이 없습니다");return;}
  if(state.cgRunning){
    const c=composeBroadcast(scene);drawAll();
    const d=await sendCgFrame(c,+$("cgFade").value);
    cgStatusText(d);
    if(!d.ok){toast("TAKE 실패: "+(d.message||""));return;}
  }
  state.cgPgm=target;
  if(!keepPgm&&target+1<state.scenes.length)state.cgPreview=target+1;
  state.cgCursor=state.cgPreview;   // 다음 스탠바이 장면으로 선택도 따라간다
  state.lastTakeAt=Date.now();
  renderScenes();drawCgPvw();
  toast("TAKE — "+(target+1)+"번 장면 PGM"+
    (state.cgRunning?" 송출 중":"에 올렸습니다 (송출 꺼짐)"));
}
$("btnCgTake").addEventListener("click",()=>cgTake());
$("btnCgNext").addEventListener("click",()=>{
  if(!state.scenes.length)return;
  if(state.cgPgm>=0&&state.cgPreview<=state.cgPgm)
    state.cgPreview=(state.cgPgm+1)%state.scenes.length;
  renderScenes();drawCgPvw();cgTake();
});
$("btnCgClear").addEventListener("click",async()=>{
  const d=await cgPost("/api/cg/clear",{fade:+$("cgFade").value});
  state.cgPgm=-1;renderScenes();drawCgPvw();cgStatusText(d);toast("화면을 비웠습니다 (투명)");
});
/* 자막송출 키: ↑↓ 선택 · 엔터 = 스탠바이만 · 스페이스바 = TAKE 송출
   급한 수정 칸에서 글자 입력 중 스페이스바는 띄어쓰기, 엔터는 스탠바이 후
   칸에서 빠져나와 스페이스바로 바로 TAKE할 수 있게 한다. */
document.addEventListener("keydown",e=>{
  if(!$("page-broadcast").classList.contains("on"))return;
  if(e.isComposing)return;
  const tag=(e.target.tagName||"").toLowerCase();
  const editable=["input","textarea","select"].includes(tag)||e.target.isContentEditable;
  if(editable){
    if(e.key==="Enter"&&!e.shiftKey&&e.target.closest&&e.target.closest("#quickEdit")){
      e.preventDefault();
      standbyScene(state.cgCursor||0,true);   // 스탠바이만, 송출은 안 한다
      e.target.blur();$("sceneList").focus();
    }
    return;
  }
  if(e.key==="ArrowDown"||e.key==="ArrowUp"||e.key==="PageDown"||e.key==="PageUp"
     ||e.key==="Home"||e.key==="End"){
    if(!state.scenes.length)return;
    e.preventDefault();
    const step=e.key==="ArrowDown"?1:e.key==="ArrowUp"?-1
      :e.key==="PageDown"?10:e.key==="PageUp"?-10:0;
    state.cgCursor=e.key==="Home"?0:e.key==="End"?state.scenes.length-1
      :Math.max(0,Math.min(state.scenes.length-1,(state.cgCursor||0)+step));
    renderScenes();               // 선택만 이동, PVW 스탠바이는 엔터로
    return;
  }
  if(e.key==="Enter"){
    e.preventDefault();
    standbyScene(state.cgCursor||0,true);     // 엔터는 스탠바이만
    return;
  }
  if(e.code==="Space"){
    e.preventDefault();                        // 버튼 눌림/스크롤 대신 TAKE
    if(!e.repeat)cgTake();
  }
});
setInterval(()=>{if($("page-broadcast").classList.contains("on"))refreshCgStatus();},3000);
state.lastTakeAt=Date.now();
function autoTakeTick(){
  const sec=+$("autoTakeSec").value;
  if(!sec||!state.cgRunning||state.scenes.length<2)return false;
  if(Date.now()-state.lastTakeAt<sec*1000)return false;
  if(state.cgPreview===state.cgPgm)state.cgPreview=(state.cgPgm+1)%state.scenes.length;
  state.lastTakeAt=Date.now();
  cgTake();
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
   v1.6.1 제작 탭(뉴스자막·예능자막)으로 템플릿 이동 · 왼쪽 방송송출 목록에서 클릭해 불러오기
   ===================================================================== */
function attrMode(){
  if(state.sel==="clock")return "clock";
  if(state.sel==="logo")return "logo";
  const scene=state.scenes[state.cgCursor||0];
  return scene?scene.type:"none";
}
function setAttrVal(id,v){
  const el=$(id);if(!el||el===document.activeElement)return;
  if(el.tagName==="SELECT"){
    if([...el.options].some(o=>o.value===String(v)))el.value=String(v);
  }else el.value=v;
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
  if(state.sel==="cg"&&!scene){
    ["attrX","attrY","attrScale"].forEach(id=>{const el=$(id);if(el){el.value="";el.disabled=true;}});
    if(hint)hint.textContent="페이지가 없습니다. 뉴스자막·예능자막 탭에서 [방송송출 목록에 추가]하거나 왼쪽 [템플릿으로 페이지 추가]를 쓰세요.";
    if(reset)reset.disabled=true;return;
  }
  ["attrX","attrY","attrScale","attrW","attrH","attrSize","attrStroke"].forEach(id=>{const el=$(id);if(el)el.disabled=false;});
  if(reset)reset.disabled=false;
  if(mode==="clock"||mode==="logo"){
    const r=getOverlayRect(state.sel,1920,1080);
    setAttrVal("attrX",Math.round(r.x));setAttrVal("attrY",Math.round(r.y));
    setAttrVal("attrW",Math.round(r.w));setAttrVal("attrH",Math.round(r.h));
    if(hint)hint.textContent=(mode==="clock"?"[F7] 시계":"[F8] 로고")+" — PVW에서 끌어 이동, 모서리를 끌어 크기 조절";
    return;
  }
  const L=sceneLayout(scene);
  setAttrVal("attrX",Math.round(L.dx));setAttrVal("attrY",Math.round(L.dy));setAttrVal("attrScale",Math.round(L.scale*100));
  const f=scene.fields||{};
  if(mode==="news"||mode==="fun"||mode==="thumb"){
    const m=ATTR_TYPES[mode];
    setAttrVal("attrFont",f[m.font]||"Pretendard");
    setAttrVal("attrSize",+f[m.size]|| (mode==="fun"?150:mode==="thumb"?150:64));
    const col=f[m.color]||"";
    setAttrVal("attrColor",/^#[0-9a-fA-F]{6}$/.test(col)?col:(mode==="news"?"#0b4ea2":"#ffffff"));
    if(mode==="fun")setAttrVal("attrStroke",+f.fStroke||0);
    if(hint)hint.textContent="글자·폰트·크기·위치가 바로 반영됩니다 · PVW를 끌어 이동, 모서리를 끌어 크기 조절";
  }else if(mode==="scroll"){
    setAttrVal("scSpeed",+f.scSpeed||5);
    setAttrVal("scDir",f.scDir||"left");
    setAttrVal("scSize",+f.scSize||56);
    setAttrVal("scBg",/^#[0-9a-fA-F]{6}$/.test(f.scBg||"")?f.scBg:"#0a1a33");
    setAttrVal("scColor",/^#[0-9a-fA-F]{6}$/.test(f.scColor||"")?f.scColor:"#ffffff");
    if(hint)hint.textContent="스크롤 페이지 — 문구·라벨은 급한 수정, 속도·방향·색·크기는 여기서 즉시 반영";
  }
}
let attrPersistTimer=null;
function updateSceneField(i,field,value,opts){
  const scene=state.scenes[i];if(!scene)return;
  scene.fields=scene.fields||{};scene.fields[field]=value;
  const main=$(field);if(main&&main.value!==String(value))main.value=value;
  const q=$("q-"+field);if(q&&document.activeElement!==q)q.value=value;
  persistScenes();
  if(opts&&opts.noRedraw)return;
  drawCgPvw(true);
  if(opts&&opts.render)renderScenes();
  clearTimeout(attrPersistTimer);
  attrPersistTimer=setTimeout(()=>{
    if(state.cgRunning&&state.cgPgm===i&&state.scenes[i]&&state.scenes[i].type!=="scroll")
      sendCgFrame(composeBroadcast(state.scenes[i]),0).then(cgStatusText).catch(()=>{});
    if(typeof renderScenes==="function")renderScenes();
  },200);
}
function bindAttrInputs(){
  const idx=()=>state.cgCursor||0;
  ["attrX","attrY","attrW","attrH","attrScale"].forEach(id=>{
    const el=$(id);if(!el)return;
    el.addEventListener("input",()=>{
      const i=idx(),scene=state.scenes[i];
      const v=parseFloat(el.value);if(!isFinite(v))return;
      if(state.sel==="clock"||state.sel==="logo"){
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
  ["attrFont","attrSize","attrColor","attrStroke"].forEach(id=>{
    const el=$(id);if(!el)return;
    el.addEventListener("input",()=>{
      const i=idx(),scene=state.scenes[i];if(!scene)return;
      const m=ATTR_TYPES[scene.type];if(!m)return;
      if(id==="attrFont")updateSceneField(i,m.font,el.value);
      else if(id==="attrSize")updateSceneField(i,m.size,el.value);
      else if(id==="attrColor")updateSceneField(i,m.color,el.value);
      else if(id==="attrStroke"&&m.stroke)updateSceneField(i,m.stroke,el.value);
    });
  });
  [["scSpeed","scSpeed"],["scDir","scDir"],["scSize","scSize"],["scBg","scBg"],["scColor","scColor"]].forEach(([id,field])=>{
    const el=$(id);if(!el)return;
    el.addEventListener("input",()=>{
      const i=idx(),scene=state.scenes[i];if(!scene||scene.type!=="scroll")return;
      updateSceneField(i,field,el.value);
    });
  });
  const resetBtn=$("btnAttrReset");
  if(resetBtn)resetBtn.addEventListener("click",()=>{
    if(state.sel==="clock"||state.sel==="logo"){
      clearOverlayRect(state.sel);
      if(state.sel==="clock")$("ovClockPos").value="tr";else $("ovLogoPos").value="tr";
      saveOverlay();updateAttrPanel();toast("기본 위치로 되돌렸습니다");
    }else{
      const i=idx(),scene=state.scenes[i];if(!scene)return;
      setSceneLayout(scene,{dx:0,dy:0,scale:1});persistScenes();updateAttrPanel();drawCgPvw(true);renderScenes();
      toast("위치·크기를 초기화했습니다");
    }
  });
  const tabs=$("bcastSettingTabs");
  if(tabs)tabs.addEventListener("click",e=>{
    const b=e.target.closest("button[data-stab]");if(!b)return;
    tabs.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));
    ["layers","deck","export"].forEach(k=>{const st=$("stab-"+k);if(st)st.classList.toggle("on",k===b.dataset.stab);});
  });
}

/* ---------- v1.6.1 제작 탭(뉴스자막·예능자막): 템플릿 · 모양 · 컬러 · 내 템플릿(변환) ---------- */
const PALETTE=[["#0b4ea2","UBC 파랑"],["#d92d20","빨강"],["#12805c","초록"],["#f5b301","노랑"],["#14213d","남색"],["#101820","검정"],["#ffffff","흰색"],["#f26522","주황"]];
const SHAPE_PRESETS=[["lower","하단 제목바"],["breaking","속보 바"],["name","이름자막"],["interview","인터뷰"],["info","정보 박스"],["ticker","하단 티커"]];
const PROD_SCROLL_MAP={nsLabel:"scLabel",nsAccent:"scAccent",nsText:"ovTickerText",nsSpeed:"scSpeed",nsDir:"scDir",nsBg:"scBg",nsColor:"scColor",nsSize:"scSize"};
function selectQuickField(id){const q=$(id);if(q){q.focus();if(q.select)q.select();}}
function prodScrollPreview(){
  const g=id=>{const e=$(id);return e?e.value:"";};
  return {label:g("nsLabel"),accent:g("nsAccent"),text:g("nsText"),speed:+g("nsSpeed")||5,dir:g("nsDir")||"left",
    bg:g("nsBg")||"#0a1a33",color:g("nsColor")||"#ffffff",size:+g("nsSize")||56};
}
function collectProdScrollFields(){
  const g=id=>{const e=$(id);return e?e.value:"";};
  return {scLabel:g("nsLabel"),scAccent:g("nsAccent"),ovTickerText:g("nsText"),scSpeed:g("nsSpeed"),
    scDir:g("nsDir"),scBg:g("nsBg"),scColor:g("nsColor"),scSize:g("nsSize")};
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
/* 뉴스자막 탭 제작 종류 전환: 뉴스자막 | 스크롤 띠자막 */
function setNewsMode(mode){
  state.newsEdit=mode==="scroll"?"scroll":"news";
  const scroll=state.newsEdit==="scroll";
  const tabs=$("newsModeTabs");
  if(tabs)tabs.querySelectorAll("button[data-mode]").forEach(b=>b.classList.toggle("on",b.dataset.mode===state.newsEdit));
  const np=$("newsNewsPane"),sp=$("newsScrollPane");
  if(np)np.hidden=scroll;
  if(sp)sp.hidden=!scroll;
  const bn=$("bottomNews");
  if(bn){const cols=bn.querySelector(".cols:not(#bottomNewsScroll)");if(cols)cols.hidden=scroll;}
  const scols=$("bottomNewsScroll");if(scols)scols.hidden=!scroll;
  const title=$("bottomNewsTitle");
  if(title)title.textContent=scroll?"기본 설정 — 스크롤 속도 · 방향 · 글자 크기 · 색상":"기본 설정 — 폰트 · 색상 · 글자 크기";
  const lb=$("newsPreviewLabel");
  if(lb)lb.textContent=scroll?"스크롤 띠자막 미리보기 · 1920×1080":"뉴스자막 미리보기 · 1920×1080";
  const ht=$("newsPreviewHint");
  if(ht)ht.textContent=scroll?"실제 송출처럼 흘러갑니다":"체커무늬 = 투명 (영상 위에 얹는 CG)";
  markScrollTplButtons(scroll?state.scrollTpl:null);
  if(typeof markShapePreset==="function")markShapePreset();
}
function selectScrollTemplate(t){
  t=t||SCROLL_TEMPLATES[0];
  state.scrollTpl=t.id;
  setNewsMode("scroll");
  prodScrollFill(scrollFieldsFromTemplate(t));
  syncProdValLabels();
  markScrollTplButtons(t.id);
  drawNews();
  toast("스크롤 템플릿 '"+t.name+"' — 문구·속도·색상을 고치고 [새 페이지로 목록 추가]를 누르세요");
}
function markShapePreset(){
  const cur=$("nShape")?$("nShape").value:"";
  document.querySelectorAll("#newsShapePresets button").forEach(b=>b.classList.toggle("on",b.dataset.shape===cur));
}
function applyShapePreset(shape){
  if(!$("nShape"))return;
  if(state.newsEdit==="scroll")setNewsMode("news");
  $("nShape").value=shape;$("nShape").dispatchEvent(new Event("input"));
  markShapePreset();
  const nm=(SHAPE_PRESETS.find(s=>s[0]===shape)||[,""])[1];
  toast("자막 모양 프리셋 — "+nm);
}
function applyPaletteColor(hex){
  if(!$("nAccent"))return;
  if(state.newsEdit==="scroll")setNewsMode("news");
  $("nAccent").value=hex;$("nAccent").dispatchEvent(new Event("input"));
  toast("컬러 팔레트 적용 — "+hex);
}
function renderProdTemplates(){
  const sb=$("newsScrollTpl");
  if(sb){sb.innerHTML="";SCROLL_TEMPLATES.forEach(t=>{
    const b=document.createElement("button");b.type="button";b.dataset.tpl=t.id;b.className="scroll";
    b.textContent="↔ "+t.name;b.title=t.name+" — 누르면 스크롤 띠자막 편집기로 불러옵니다";
    b.addEventListener("click",()=>selectScrollTemplate(t));sb.appendChild(b);});}
  const sp=$("newsShapePresets");
  if(sp){sp.innerHTML="";SHAPE_PRESETS.forEach(([v,n])=>{
    const b=document.createElement("button");b.type="button";b.dataset.shape=v;b.textContent=n;b.title="뉴스 자막 모양을 '"+n+"'(으)로";
    b.addEventListener("click",()=>applyShapePreset(v));sp.appendChild(b);});}
  const pal=$("newsPalette");
  if(pal){pal.innerHTML="";PALETTE.forEach(([hex,name])=>{
    const b=document.createElement("button");b.type="button";b.style.background=hex;b.title=name+" "+hex;
    b.addEventListener("click",()=>applyPaletteColor(hex));pal.appendChild(b);});}
  renderProdMyTemplates();
}
function renderProdMyTemplates(){
  for(const kind of ["news","fun"]){
    const box=$(kind==="news"?"newsMyTplBtns":"funMyTplBtns");if(!box)continue;
    box.innerHTML="";
    const list=loadStore("photoshop-"+kind+"-templates",[]);
    const sub=box.previousElementSibling;
    if(sub&&sub.classList&&sub.classList.contains("ts-sub2"))sub.style.display=list.length?"":"none";
    box.style.display=list.length?"":"none";
    if(!list.length){continue;}
    list.slice(-18).forEach(t=>{
      const b=document.createElement("button");b.type="button";
      b.textContent=(t.converted?"⟳ ":"")+(t.name||"내 템플릿");
      if(t.converted)b.classList.add("conv");
      b.title=(t.converted?"변환 템플릿 · ":"내 템플릿 · ")+(t.name||"")+" — 누르면 편집기로 불러옵니다";
      b.addEventListener("click",()=>loadMyTemplateToEditor(kind,t));box.appendChild(b);
    });
  }
}
function loadMyTemplateToEditor(kind,t){
  if(!t)return;
  state.editingScene=-1;state.quickLoaded=-1;
  if(kind==="news"){
    setNewsMode("news");
    state.newsTpl=t.tpl||"ubc";renderTplButtons("newsTpl",NEWS_TEMPLATES,state.newsTpl);
    const base={nLogo:"UBC",nLabel:"",nTitle:t.name||"제목을 입력하세요",nSub:"",nName:"",nRole:"",
      nAccent:"#0b4ea2",nSize:"64",nShape:"lower",nFont:"Pretendard",nTrans:true,nPhoto:false,nBug:true,nBg:"",nPosX:"50",nPosY:"80"};
    const fields=Object.assign(base,t.fields||{});
    applyFields(fields);
    if(fields.nBg)loadBgImage(fields.nBg);
  }else{
    state.funTpl=t.tpl||"runningman";renderTplButtons("funTpl",FUN_TEMPLATES,state.funTpl);
    const base={fText:t.name||"자막",fSize:"150",fStroke:"18",fFill:"#ffe600",fLine:"#111111",fX:"50",fY:"78",fRot:"-3",fPhoto:false,fFont:"Black Han Sans",fBg:""};
    const fields=Object.assign(base,t.fields||{});
    applyFields(fields);
    if(fields.fBg)loadBgImage(fields.fBg);
  }
  syncProdValLabels();markShapePreset();drawAll();renderProdLists();
  toast("템플릿 '"+((t.name||"").trim())+"'을 편집기로 불러왔습니다 — 고치고 [새 페이지로 목록 추가]를 누르세요");
}

/* ---------- v1.6.1 제작 탭 왼쪽: 방송송출 목록(페이지 목록) — 누르면 편집기로 불러오기 ---------- */
function renderProdLists(){
  for(const [id,cid] of [["newsSceneList","newsListCount"],["funSceneList","funListCount"]]){
    const box=$(id);if(!box)continue;
    box.innerHTML="";
    const cnt=$(cid);if(cnt)cnt.textContent=state.scenes.length+"장";
    if(!state.scenes.length){
      const e=document.createElement("p");e.className="hint";
      e.style.cssText="display:block;margin:4px 0;font-size:11.5px";
      e.textContent="아직 페이지가 없습니다. 템플릿을 고르고 [새 페이지로 목록 추가]를 누르세요.";
      box.appendChild(e);continue;
    }
    state.scenes.forEach((scene,i)=>{
      const row=document.createElement("div");
      const on=state.prodEditing&&state.prodEditing.index===i;
      row.className="prow"+(on?" on":"");
      row.dataset.i=i;row.title=(i+1)+"번 · "+sceneTitle(scene)+" — 누르면 이 편집기로 불러옵니다";
      const num=document.createElement("b");num.textContent=String(i+1).padStart(3,"0");
      const title=document.createElement("span");title.className="ptitle";title.textContent=sceneTitle(scene);
      const kind=document.createElement("span");kind.className="pkind";kind.textContent=SCENE_DEFS[scene.type].label;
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
  for(const [st,btn] of [["newsProdStatus","btnNewsUpdate"],["funProdStatus","btnFunUpdate"]]){
    const s=$(st),b=$(btn);
    if(s)s.textContent=label;
    if(b)b.disabled=!scene;
  }
}
function loadSceneIntoProd(i){
  const scene=state.scenes[i];if(!scene){toast("불러올 페이지가 없습니다");return;}
  state.editingScene=-1;state.quickLoaded=-1;
  const tab=scene.type==="fun"?"fun":scene.type==="thumb"?"thumb":"news";
  if(scene.type==="news")setNewsMode("news");
  applyScene(scene);
  if(scene.type==="scroll"){
    state.scrollTpl=scene.tpl||"scroll_lower";
    setNewsMode("scroll");
    prodScrollFill(Object.assign(scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl)),scene.fields||{}));
    markScrollTplButtons(state.scrollTpl);
  }
  state.prodEditing={index:i,type:scene.type};
  if(!$("page-"+tab).classList.contains("on"))openPage(tab);
  syncProdValLabels();markShapePreset();drawAll();renderProdLists();
  toast((i+1)+"번 페이지를 편집기로 불러왔습니다 — 고친 뒤 [목록 항목 수정 저장]");
}
function updateProdScene(){
  const pe=state.prodEditing;
  if(!pe||!state.scenes[pe.index]){toast("먼저 왼쪽 목록에서 편집할 페이지를 누르세요");return;}
  const i=pe.index,prev=state.scenes[i],type=pe.type;
  let snap;
  if(type==="scroll")snap={type:"scroll",tpl:state.scrollTpl||"scroll_lower",fields:collectProdScrollFields()};
  else snap=snapshotScene(type);
  if(prev.layout)snap.layout=prev.layout;
  if(prev.cue)snap.cue=prev.cue;
  state.scenes[i]=snap;persistScenes();renderScenes();drawCgPvw(true);
  toast((i+1)+"번 목록 항목을 수정 저장했습니다 — "+sceneTitle(snap));
}
function addProdScrollScene(){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  const scene={type:"scroll",tpl:state.scrollTpl||"scroll_lower",fields:collectProdScrollFields()};
  state.scenes.push(scene);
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
    const snap={name:nm,tpl:tpl.tpl||(kind==="news"?"ubc":"runningman"),fields:tpl.fields||{},converted:true,source:tpl.source||""};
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
  if(target==="fun"){
    $("fPhoto").checked=true;openPage("fun");drawFun();
    toast("🎉 누끼 이미지를 예능자막 인물/배경으로 보냈습니다 — 자막을 고치고 [방송송출 목록에 추가]를 누르세요");
  }else{
    $("nPhoto").checked=true;openPage("news");drawNews();
    toast("📰 누끼 이미지를 뉴스자막 배경으로 보냈습니다 — 자막을 고치고 [방송송출 목록에 추가]를 누르세요");
  }
}

function initTornadoUI(){
  refreshFontSelects();
  bindAttrInputs();
  renderProdTemplates();
  if($("btnNewsUpdate"))$("btnNewsUpdate").addEventListener("click",updateProdScene);
  if($("btnFunUpdate"))$("btnFunUpdate").addEventListener("click",updateProdScene);
  if($("btnNewsScrollScene"))$("btnNewsScrollScene").addEventListener("click",addProdScrollScene);
  if($("newsModeTabs"))$("newsModeTabs").addEventListener("click",e=>{
    const b=e.target.closest("button[data-mode]");if(!b)return;
    if(b.dataset.mode==="scroll"){setNewsMode("scroll");markScrollTplButtons(state.scrollTpl);}
    else setNewsMode("news");
    drawAll();
  });
  ["nsLabel","nsText","nsSpeed","nsDir","nsSize","nsAccent","nsBg","nsColor"].forEach(id=>{
    const el=$(id);if(el)el.addEventListener("input",()=>{syncProdValLabels();drawNews();});
  });
  if($("nShape"))$("nShape").addEventListener("input",markShapePreset);
  prodScrollFill(scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]));
  setNewsMode("news");
  syncProdValLabels();
  renderProdLists();
  (function scrollProdAnim(){
    let last=0;
    function tick(t){
      if(t-last>33){
        last=t;
        if(state.newsEdit==="scroll"&&$("page-news").classList.contains("on")&&$("cvNews"))
          drawScrollScene($("cvNews"),performance.now(),{fields:prodScrollPreview()});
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
  ["nFont","fFont","tFont"].forEach(id=>{const el=$(id);if(el)el.addEventListener("input",updateFontPrev);});
  document.querySelectorAll(".btnFontAdd").forEach(b=>b.addEventListener("click",()=>{
    window.__fontSelectTarget=b.closest("#attrBlock")?"attrFont":b.closest("#page-news")?"nFont":b.closest("#page-fun")?"fFont":b.closest("#page-thumb")?"tFont":null;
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
    const el=$("aiGpuStatus");if(!el)return;
    const dev=d.device||"CPU";const prov=(d.providers||["CPUExecutionProvider"]).join(", ");
    el.textContent=d.gpu?("⚡ AI 자동 누끼 가속: "+dev+" ("+prov+") 자동 감지 — GPU 우선 사용")
      :("AI 자동 누끼 가속: CPU 모드 ("+prov+") · 브라우저 WebGPU는 자동 사용");
  }).catch(()=>{});
  updateAttrPanel();
  drawCgPvw();
  if(typeof refreshCgStatus==="function")refreshCgStatus();
}

function drawAll(){drawCut();drawPass();drawNews();drawFun();drawThumb();}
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

/* ---------- 업데이트 확인 · 종료 ----------
   실행하면 자동으로 새 버전을 확인하고, 위쪽 [업데이트 확인] 버튼으로
   언제든 다시 확인할 수 있다. 새 버전이 있으면 받아 두고 재시작 때
   exe가 교체된다. [종료]는 서버까지 완전히 끈다 (창만 닫으면 서버가
   살아 있어 다음 실행 때 옛 화면이 뜰 수 있었다). */
(function updateAndQuit(){
  const bar=$("updateBar"),title=$("updateTitle"),msg=$("updateMsg"),
        prog=$("updateProg"),progBar=prog.querySelector("i"),
        btnCheck=$("btnUpdateCheck"),btnApply=$("btnUpdateApply"),
        btnRestart=$("btnUpdateRestart"),btnLater=$("btnUpdateLater");
  let timer=null,dismissed=false;
  async function api(path,post){
    const r=await fetch(path,post?{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}:undefined);
    return r.json();
  }
  function render(d){
    if(!d)return;
    if(d.current)$("verNow").textContent="v"+d.current;
    const busy=["checking","downloading"].includes(d.state);
    btnCheck.disabled=busy;
    btnCheck.textContent=d.state==="checking"?"확인 중…":"업데이트 확인";
    const show=!dismissed&&(d.update_available||["downloading","ready","restarting"].includes(d.state));
    bar.classList.toggle("on",!!show);
    if(show){
      title.textContent=d.state==="ready"||d.state==="restarting"
        ?"업데이트 준비 완료":"새 버전 v"+(d.latest||"")+"가 나왔어요";
      msg.textContent=d.message||"";
      prog.style.display=d.state==="downloading"?"block":"none";
      progBar.style.width=(d.progress||0)+"%";
      btnApply.style.display=d.state==="ready"||d.state==="restarting"?"none":"";
      btnApply.disabled=d.state==="downloading";
      btnApply.textContent=d.state==="downloading"?"받는 중… "+(d.progress||0)+"%":"⬇ 지금 업데이트";
      btnRestart.style.display=d.state==="ready"?"":"none";
    }
    clearInterval(timer);
    if(busy||d.state==="restarting")timer=setInterval(poll,1000);
  }
  async function poll(){try{render(await api("/api/update/status"));}catch(e){}}
  btnCheck.addEventListener("click",async()=>{
    dismissed=false;
    try{
      const d=await api("/api/update/check",true);render(d);
      // 확인이 끝나면 결과를 알려 준다 (최신이면 토스트, 새 버전이면 바)
      const wait=setInterval(async()=>{
        try{
          const s=await api("/api/update/status");render(s);
          if(s.state!=="checking"){
            clearInterval(wait);
            if(!s.update_available)toast(s.message||"최신 버전입니다.");
          }
        }catch(e){clearInterval(wait);}
      },800);
    }catch(e){toast("업데이트를 확인하지 못했습니다.");}
  });
  btnApply.addEventListener("click",async()=>{
    try{const d=await api("/api/update/apply",true);render(d);
      if(!d.ok)toast(d.message||"업데이트를 시작하지 못했습니다.");}
    catch(e){toast("업데이트를 시작하지 못했습니다.");}
  });
  btnRestart.addEventListener("click",async()=>{
    if(!confirm("지금 재시작해서 새 버전으로 교체할까요?\n작업 중인 내용은 저장해 두세요."))return;
    try{const d=await api("/api/update/restart",true);render(d);
      if(d.ok)toast("재시작하면서 교체합니다. 새 창이 열릴 때까지 기다려 주세요.");
      else toast(d.message||"재시작하지 못했습니다.");}
    catch(e){toast("재시작하면서 교체합니다. 새 창이 열릴 때까지 기다려 주세요.");}
  });
  btnLater.addEventListener("click",()=>{dismissed=true;bar.classList.remove("on");});
  $("btnQuit").addEventListener("click",async()=>{
    if(!confirm("PhotoShop을 종료할까요?\n작업 중인 내용은 저장해 두세요."))return;
    try{await api("/api/shutdown",true);}catch(e){}
    document.body.innerHTML="<div style='padding:60px 20px;text-align:center;font-size:22px;font-weight:800'>PhotoShop을 종료했습니다.<br><span style='font-size:16px;color:#5b6b82'>이 창을 닫으세요. 다시 쓰려면 PhotoShop.exe를 실행하세요.</span></div>";
  });
  $("btnShortcut").addEventListener("click",async()=>{
    const btn=$("btnShortcut");btn.disabled=true;btn.textContent="만드는 중…";
    try{
      const d=await api("/api/shortcut",true);
      toast(d.message||(d.ok?"바탕화면에 바로가기를 만들었습니다":"바로가기를 만들지 못했습니다"));
    }catch(e){toast("바로가기를 만들지 못했습니다");}
    finally{btn.disabled=false;btn.textContent="바로가기 만들기";}
  });
  poll();
})();
