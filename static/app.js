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
  newsTpl:"ubc", funTpl:"runningman", cutQueue:[], scenes:[], editingScene:-1,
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
$("tabs").addEventListener("click",e=>{
  const b=e.target.closest("button[data-page]");if(!b)return;
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x===b));
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("on",p.id==="page-"+b.dataset.page));
  drawAll();
  if(b.dataset.page==="broadcast"&&typeof drawCgPvw==="function"){renderScenes();drawCgPvw();refreshCgStatus();}
});

function showPage(name){
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x.dataset.page===name));
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("on",p.id==="page-"+name));
  drawAll();
  if(name==="broadcast"&&typeof drawCgPvw==="function"){renderScenes();drawCgPvw();refreshCgStatus();}
}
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
  document.querySelectorAll(".layout").forEach(layout=>{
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
  group("bottomNews",$("nTplName").closest(".row"));group("bottomNews",$("nMyTpl").closest(".row"));
  group("bottomNews",$("btnNewsPng").closest(".row"));group("bottomNews",$("btnNewsScene"));
  // 예능: 폰트·크기·테두리·색상·위치·기울기
  group("bottomFun",$("fFont"));group("bottomFun",$("fSize"));group("bottomFun",$("fStroke"));
  group("bottomFun",$("fFill").closest(".row"));group("bottomFun",$("fX"));group("bottomFun",$("fY"));group("bottomFun",$("fRot"));
  group("bottomFun",$("fTplName").closest(".row"));group("bottomFun",$("fMyTpl").closest(".row"));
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

/* ---------- 뉴스자막 ---------- */
function drawNews(target,forSave){
  const cv=target||$("cvNews"),x=cv.getContext("2d"),W=1920,H=1080;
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
  const b=e.target.closest("button[data-c]");if(!b)return;$("nAccent").value=b.dataset.c;drawNews();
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
const FONTS=["Pretendard","Black Han Sans","Jua","Do Hyeon","Noto Sans KR","Nanum Gothic"];
function fillFontSelect(id,def){
  const sel=$(id);sel.innerHTML="";
  for(const f of FONTS){const o=document.createElement("option");o.value=f;o.textContent=f+" (무료)";sel.appendChild(o);}
  sel.value=def;
}
fillFontSelect("nFont","Pretendard");fillFontSelect("fFont","Black Han Sans");fillFontSelect("tFont","Black Han Sans");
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

function renderTplButtons(boxId,templates,current){
  const box=$(boxId);box.innerHTML="";
  for(const t of templates){
    const b=document.createElement("button");b.dataset.tpl=t.id;b.textContent=t.name;
    b.classList.toggle("on",t.id===current);box.appendChild(b);
  }
}
function applyNewsTemplate(t){
  state.newsTpl=t.id;$("nLogo").value=t.logo;$("nAccent").value=t.accent;
  $("nShape").value=t.shape;$("nFont").value=t.font;$("nLabel").value=t.label;$("nBug").checked=true;
  renderTplButtons("newsTpl",NEWS_TEMPLATES,t.id);drawNews();
}
function applyFunTemplate(t){
  state.funTpl=t.id;$("fFill").value=t.fill;$("fLine").value=t.line;$("fFont").value=t.font;
  $("fSize").value=t.size;$("fStroke").value=t.stroke;$("fRot").value=t.rot;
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
const NEWS_FIELDS=["nLogo","nLabel","nTitle","nSub","nName","nRole","nAccent","nSize","nShape","nFont","nTrans","nPhoto","nBug"];
const FUN_FIELDS=["fText","fSize","fStroke","fFill","fLine","fX","fY","fRot","fPhoto","fFont"];
const THUMB_FIELDS=["tTitle","tBadge","tSize","tFill","tAccent","tZoom","tDim","tFont"];
function collectFields(ids){
  const o={};for(const id of ids){const el=$(id);o[id]=el.type==="checkbox"?el.checked:el.value;}return o;
}
function applyFields(o){
  if(!o)return;
  for(const [id,v] of Object.entries(o)){const el=$(id);if(!el)continue;
    if(el.type==="checkbox")el.checked=!!v;else el.value=v;
    el.dispatchEvent(new Event("input"));}
}
function loadStore(key,def){try{return JSON.parse(localStorage.getItem(key))||def;}catch(e){return def;}}
function saveStore(key,v){try{localStorage.setItem(key,JSON.stringify(v));}catch(e){}}
function refreshMyTpl(kind){
  const sel=$(kind==="news"?"nMyTpl":"fMyTpl");
  const list=loadStore("photoshop-"+kind+"-templates",[]);
  sel.innerHTML='<option value="">저장한 내 템플릿…</option>';
  list.forEach((t,i)=>{const o=document.createElement("option");o.value=i;o.textContent=t.name;sel.appendChild(o);});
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
  thumb:{label:"썸네일",fields:THUMB_FIELDS,tab:"thumb",w:1280,h:720},
};
function sceneTitle(scene){
  const f=scene.fields||{};
  const raw=f.nTitle||f.fText||f.tTitle||"";
  return raw.split("\n")[0].trim()||SCENE_DEFS[scene.type].label;
}
function snapshotScene(type){
  return {type,tpl:type==="news"?state.newsTpl:type==="fun"?state.funTpl:state.thumb.pos,
    fields:collectFields(SCENE_DEFS[type].fields)};
}
function persistScenes(){saveStore("photoshop-scenes",state.scenes);}
/* 장면 썸네일: 실제 자막을 작게 그려 캐시한다 (내용이 바뀐 장면만 다시 그림) */
const sceneThumbCache=new Map();
function sceneThumb(scene){
  const key=JSON.stringify(scene);
  const hit=sceneThumbCache.get(key);
  if(hit)return hit;
  if(!$("page-broadcast").classList.contains("on"))return "";
  const keep={news:snapshotScene("news"),fun:snapshotScene("fun"),thumb:snapshotScene("thumb")};
  let url="";
  try{
    const base=renderSceneCanvas(scene);
    const c=mkCanvas(320,180),x=c.getContext("2d");
    x.fillStyle="#1b2740";x.fillRect(0,0,320,180);
    x.drawImage(base,0,0,320,180);
    url=c.toDataURL("image/jpeg",0.75);
  }catch(e){url="";}
  applyScene(keep.news);applyScene(keep.fun);applyScene(keep.thumb);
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
  if(!box||!box.clientHeight)return;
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
  thumb:[["tTitle","큰 제목",2.4],["tBadge","배지",0.8]],
};
let quickBuiltFor="";
function ensureQuickLoaded(i){
  if(state.quickLoaded===i||!state.scenes[i])return;
  state.editingScene=-1;              // 불러오는 동안 자동저장 리스너가 끼지 않게
  applyScene(state.scenes[i]);
  state.editingScene=i;state.quickLoaded=i;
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
  drawCgPvw();                        // PVW/PGM에 입력 즉시 반영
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
    box.innerHTML='<p class="hint" style="display:block;margin:4px 0">장면을 추가하면 여기서 바로 고칠 수 있습니다.</p>';
    return;
  }
  const defs=QUICK_FIELDS[scene.type];
  box.style.gridTemplateColumns=defs.map(d=>d[2]+"fr").join(" ");
  for(const [field,label] of defs){
    const wrap=document.createElement("div");wrap.className="qfield";
    const lab=document.createElement("label");lab.textContent=label;
    const el=document.createElement(
      ["nTitle","fText","tTitle"].includes(field)?"textarea":"input");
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
  renderScenes();drawCgPvw();
  if(announce)toast("스탠바이 — "+(i+1)+"번 장면 PVW (스페이스바를 누르면 TAKE 송출)");
}
function renderScenes(){
  fitSceneRows();
  $("sceneCount").textContent=state.scenes.length+"장";
  if(typeof renderQuickEdit==="function")renderQuickEdit();
  if(typeof refreshTplPick==="function")refreshTplPick();
  if(typeof renderCgScenes==="function")renderCgScenes();
  const box=$("sceneList");box.innerHTML="";
  if(!state.scenes.length){
    box.innerHTML='<p class="hint" style="display:block">아직 장면이 없습니다. 뉴스자막·예능자막·썸네일 탭에서 [장면에 추가]를 눌러 플레이리스트를 만드세요.</p>';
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
  if(scene.type==="news"){state.newsTpl=scene.tpl;renderTplButtons("newsTpl",NEWS_TEMPLATES,scene.tpl);}
  if(scene.type==="fun"){state.funTpl=scene.tpl;renderTplButtons("funTpl",FUN_TEMPLATES,scene.tpl);}
  if(scene.type==="thumb"){state.thumb.pos=scene.tpl;
    document.querySelectorAll("#tPos button").forEach(x=>x.classList.toggle("on",x.dataset.pos===scene.tpl));}
  applyFields(scene.fields);
}
function editScene(i){
  const scene=state.scenes[i];if(!scene)return;
  state.cgCursor=i;state.editingScene=-1;applyScene(scene);
  state.editingScene=i;state.quickLoaded=i;
  document.querySelector('#tabs button[data-page="'+SCENE_DEFS[scene.type].tab+'"]').click();
  renderScenes();
  toast((i+1)+"번 장면 편집 중 — 고치면 자동 저장됩니다");
}
function addScene(type){
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  state.scenes.push(snapshotScene(type));
  state.editingScene=state.scenes.length-1;
  state.cgCursor=state.scenes.length-1;state.quickLoaded=state.cgCursor;
  persistScenes();renderScenes();
  toast("장면 "+state.scenes.length+"장째 추가했습니다");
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
  const i=state.editingScene;if(i<0||!state.scenes[i])return;
  const type=state.scenes[i].type;
  if(SCENE_DEFS[type].fields.includes(e.target.id)){
    state.scenes[i]=snapshotScene(type);persistScenes();renderScenes();
  }
});
function renderSceneCanvas(scene){
  const def=SCENE_DEFS[scene.type],c=mkCanvas(def.w,def.h);
  applyScene(scene);
  if(scene.type==="news")drawNews(c,true);
  else if(scene.type==="fun")drawFun(c,true);
  else drawThumb(c);
  return c;
}
async function exportScenes(each){
  if(!state.scenes.length){toast("내보낼 장면이 없습니다");return;}
  const fmt=$("sceneFmt").value,ext=fmt==="jpeg"?"jpg":fmt;
  const keep={news:snapshotScene("news"),fun:snapshotScene("fun"),thumb:snapshotScene("thumb"),
    editing:state.editingScene};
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
    applyScene(keep.news);applyScene(keep.fun);applyScene(keep.thumb);
    state.editingScene=keep.editing;drawAll();renderScenes();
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
    state.editingScene=-1;applyFields(t.fields);
  }
  if(state.scenes.length>=SCENE_MAX){toast("장면을 더 추가할 수 없습니다");return;}
  state.scenes.push(snapshotScene(type));
  const i=state.scenes.length-1;
  state.editingScene=i;state.quickLoaded=i;persistScenes();
  standbyScene(i,false);
  toast((i+1)+"번 페이지 추가 — 글자를 고치고 엔터 스탠바이, 스페이스바 TAKE");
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
/* ---------- 방송 오버레이: GIF 로고 · 네이버 시계 · 스크롤 ---------- */
state.overlay={logoImg:null,clockOffset:0,clockSource:"",tickerStart:Date.now()};
function overlaySettings(){
  return {logoOn:$("ovLogoOn").checked,logoPos:$("ovLogoPos").value,logoSize:+$("ovLogoSize").value,
    clockOn:$("ovClockOn").checked,clockPos:$("ovClockPos").value,
    tickerOn:$("ovTickerOn").checked,tickerText:$("ovTickerText").value,
    tickerSpeed:+$("ovTickerSpeed").value};
}
function saveOverlay(){
  const s=overlaySettings();
  saveStore("photoshop-overlay",s);
  drawCgPvw();
}
function loadOverlay(){
  const s=loadStore("photoshop-overlay",null);
  if(s){
    $("ovLogoOn").checked=s.logoOn!==false;$("ovLogoPos").value=s.logoPos||"tr";
    $("ovLogoSize").value=s.logoSize||180;$("ovClockOn").checked=!!s.clockOn;
    $("ovClockPos").value=s.clockPos||"tr";$("ovTickerOn").checked=!!s.tickerOn;
    if(s.tickerText)$("ovTickerText").value=s.tickerText;
    $("ovTickerSpeed").value=s.tickerSpeed||5;
  }
  $("ovLogoSizeVal").textContent=$("ovLogoSize").value;
  $("ovTickerSpeedVal").textContent=$("ovTickerSpeed").value;
  try{
    const data=localStorage.getItem("photoshop-overlay-logo");
    if(data)setLogoImage(data,false);
  }catch(e){}
}
function setLogoImage(src,announce){
  const img=new Image();
  img.onload=()=>{state.overlay.logoImg=img;
    $("ovLogoStatus").textContent="로고 준비 완료"+(/\.gif|data:image\/gif/i.test(src.slice(0,60))?" (GIF 움짤)":"");
    drawCgPvw();};
  img.onerror=()=>{$("ovLogoStatus").textContent="로고를 열지 못했습니다";};
  img.src=src;
  if(announce)toast("로고를 넣었습니다");
}
$("ovLogoFile").addEventListener("change",e=>{
  const f=e.target.files[0];e.target.value="";if(!f)return;
  const reader=new FileReader();
  reader.onload=()=>{
    setLogoImage(reader.result,true);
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
    $("clockStatus").textContent="네이버 시계 연동 완료 · 차이 "+
      Math.round(state.overlay.clockOffset)+"ms";
    if(announce)toast("네이버 시계와 맞췄습니다");
  }catch(err){
    state.overlay.clockOffset=0;state.overlay.clockSource="pc";
    $("clockStatus").textContent="네이버 연동 실패 — 이 컴퓨터 시간으로 표시합니다";
    if(announce)toast("네이버 시계 연동 실패, 컴퓨터 시간으로 표시합니다");
  }
  drawCgPvw();
}
$("btnClockSync").addEventListener("click",()=>syncNaverClock(true));
["ovLogoOn","ovLogoPos","ovLogoSize","ovClockOn","ovClockPos","ovTickerOn","ovTickerText","ovTickerSpeed"]
  .forEach(id=>$(id).addEventListener("input",()=>{
    $("ovLogoSizeVal").textContent=$("ovLogoSize").value;
    $("ovTickerSpeedVal").textContent=$("ovTickerSpeed").value;
    if(id==="ovClockOn"&&$("ovClockOn").checked&&!state.overlay.clockSource)syncNaverClock(false);
    saveOverlay();
  }));
function drawBroadcastOverlay(x,W,H,now){
  const s=overlaySettings();
  now=now||Date.now();
  x.save();x.textBaseline="middle";
  if(s.logoOn&&state.overlay.logoImg){
    const img=state.overlay.logoImg;
    const w=s.logoSize,h=w*img.height/Math.max(1,img.width);
    const m=48;
    const lx=s.logoPos.endsWith("l")?m:W-m-w;
    const ly=s.logoPos.startsWith("t")?40:H-40-h-(s.tickerOn?86:0);
    x.drawImage(img,lx,ly,w,h); // GIF는 현재 프레임이 그려져 로고만 돈다
  }
  if(s.clockOn){
    const d=new Date(now+state.overlay.clockOffset);
    const pad=n=>String(n).padStart(2,"0");
    const time=pad(d.getHours())+":"+pad(d.getMinutes())+":"+pad(d.getSeconds());
    const date=(d.getMonth()+1)+"월 "+d.getDate()+"일";
    x.font='900 52px '+fontFamily("Pretendard");
    const w=Math.max(x.measureText(time).width,150)+56;
    const m=48,lx=s.clockPos.endsWith("l")?m:W-m-w;
    const ly=s.clockPos.startsWith("t")?40:H-150-(s.tickerOn?86:0);
    x.fillStyle="rgba(10,24,48,.88)";rr(x,lx,ly,w,104,14);x.fill();
    x.fillStyle="#7fd0ff";x.font='700 27px '+fontFamily("Pretendard");
    x.textAlign="center";x.fillText(date,lx+w/2,ly+28);
    x.fillStyle="#fff";x.font='900 52px '+fontFamily("Pretendard");
    x.fillText(time,lx+w/2,ly+70);
  }
  if(s.tickerOn&&s.tickerText.trim()){
    const barH=78,barY=H-barH;
    x.fillStyle="rgba(8,20,42,.94)";x.fillRect(0,barY,W,barH);
    x.fillStyle="#d92d20";x.fillRect(0,barY,190,barH);
    x.fillStyle="#fff";x.font='900 38px '+fontFamily("Pretendard");
    x.textAlign="center";x.fillText("UBC",95,barY+barH/2+1);
    x.save();x.beginPath();x.rect(190,barY,W-190,barH);x.clip();
    x.font='800 42px '+fontFamily("Pretendard");x.textAlign="left";
    const text=s.tickerText.trim();
    const tw=x.measureText(text).width,span=(W-190)+tw+160;
    const speed=s.tickerSpeed*38; // px/초
    const travelled=((now-state.overlay.tickerStart)/1000*speed)%span;
    x.fillText(text,190+(W-190)-travelled,barY+barH/2+1);
    x.restore();
  }
  x.restore();
}
function composeBroadcast(scene,now){
  const c=mkCanvas(1920,1080),x=c.getContext("2d");
  if(scene){
    const keep={news:snapshotScene("news"),fun:snapshotScene("fun"),thumb:snapshotScene("thumb")};
    const base=renderSceneCanvas(scene);
    x.drawImage(base,0,0,1920,1080);
    applyScene(keep.news);applyScene(keep.fun);applyScene(keep.thumb);
  }
  drawBroadcastOverlay(x,1920,1080,now);
  return c;
}
loadOverlay();
setInterval(()=>{
  const s=overlaySettings();
  const animated=(s.logoOn&&state.overlay.logoImg)||s.clockOn||s.tickerOn;
  if(!animated)return;
  if($("page-broadcast").classList.contains("on"))drawCgPvw();
  if(state.cgRunning&&state.cgPgm>=0&&state.scenes[state.cgPgm]&&!state.cgSending){
    state.cgSending=true;
    sendCgFrame(composeBroadcast(state.scenes[state.cgPgm]),0)
      .catch(()=>{}).finally(()=>{state.cgSending=false;});
  }
},250);

function drawCgPgm(){
  const cv=$("cvCgPgm");if(!cv)return;
  const scene=state.cgPgm>=0?state.scenes[state.cgPgm]:null;
  const x=cv.getContext("2d");
  cv.width=1920;cv.height=1080;x.clearRect(0,0,1920,1080);
  if(!scene){
    x.fillStyle="#8aa0bd";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";
    x.fillText("PGM 없음 — TAKE를 누르면 여기로 나갑니다",960,545);
    drawBroadcastOverlay(x,1920,1080);
    return;
  }
  x.drawImage(composeBroadcast(scene),0,0,1920,1080);
}
function drawCgPvw(){
  const scene=state.scenes[state.cgPreview],cv=$("cvCgPvw"),x=cv.getContext("2d");
  cv.width=1920;cv.height=1080;x.clearRect(0,0,1920,1080);
  if(!scene){
    x.fillStyle="#8aa0bd";x.font="700 44px "+fontFamily("Pretendard");x.textAlign="center";
    x.fillText("장면을 추가해 주세요",960,545);
    drawBroadcastOverlay(x,1920,1080);
    drawCgPgm();
    renderCgScenes();return;
  }
  const c=composeBroadcast(scene);
  x.drawImage(c,0,0,1920,1080);
  drawCgPgm();
  drawAll();
  renderCgScenes();
}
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
  $("cgStatus").textContent=d.running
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


function drawAll(){drawCut();drawPass();drawNews();drawFun();drawThumb();}
drawAll();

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
