"use strict";
/* PhotoShop 앱 동작 */
const FONT='"Malgun Gothic","Apple SD Gothic Neo",sans-serif';
const state={
  img:null,          // 원본 HTMLCanvasElement
  work:null,         // 누끼 작업 캔버스
  name:"image",
  undo:[],
  bg:"transparent",
  pass:{x:0,y:0,bg:"#ffffff"},
  thumb:{x:0,y:0,pos:"left"},
  newsTpl:"ubc", funTpl:"pop",
};
function mkCanvas(w,h){const c=document.createElement("canvas");c.width=w;c.height=h;return c;}
function cloneCanvas(src){const c=mkCanvas(src.width,src.height);c.getContext("2d").drawImage(src,0,0);return c;}

/* ---------- 탭 ---------- */
$("tabs").addEventListener("click",e=>{
  const b=e.target.closest("button[data-page]");if(!b)return;
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("on",x===b));
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("on",p.id==="page-"+b.dataset.page));
  drawAll();
});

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
function bindDrop(dropId,inputId){
  const d=$(dropId),inp=$(inputId);
  d.addEventListener("click",()=>inp.click());
  inp.addEventListener("change",()=>{if(inp.files[0])loadImage(inp.files[0]);inp.value="";});
  ["dragover","dragenter"].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.add("over");}));
  ["dragleave","drop"].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.remove("over");}));
  d.addEventListener("drop",e=>{const f=e.dataTransfer.files[0];if(f)loadImage(f);});
}
bindDrop("dropCut","fileCut");bindDrop("dropPass","filePass");bindDrop("dropThumb","fileThumb");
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
  download(await canvasBlob(canvas,fmt),name+"."+ext);
  toast("저장했습니다: "+name+"."+ext);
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
$("cvCut").addEventListener("click",e=>{
  if(!state.work){toast("먼저 사진을 열어 주세요");return;}
  const cv=$("cvCut"),r=cv.getBoundingClientRect();
  const x=Math.floor((e.clientX-r.left)/r.width*cv.width);
  const y=Math.floor((e.clientY-r.top)/r.height*cv.height);
  const ctx=state.work.getContext("2d");
  const img=ctx.getImageData(0,0,state.work.width,state.work.height);
  const i=(y*state.work.width+x)*4;
  const target=[img.data[i],img.data[i+1],img.data[i+2]];
  state.undo.push(cloneCanvas(state.work));if(state.undo.length>10)state.undo.shift();
  const tol=+$("tol").value*2.55,fea=+$("fea").value*2.55;
  removeColor(img.data,state.work.width,state.work.height,target,tol,fea,$("contig").checked,x,y);
  ctx.putImageData(img,0,0);
  drawCut();drawPass();toast("배경을 지웠습니다. 더 지우려면 또 클릭하세요");
});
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
$("fileBatch").addEventListener("change",async e=>{
  const files=[...e.target.files];e.target.value="";
  if(!files.length)return;
  const fmt=$("fmt").value;
  for(const f of files){
    try{
      let c=await fileToCanvas(f);
      if(fmt==="jpeg")c=composite(c,"#ffffff");
      await saveCanvas(c,fmt,baseName(f.name));
      await new Promise(r=>setTimeout(r,350));
    }catch(err){toast(f.name+" 변환 실패");}
  }
  toast(files.length+"장 변환 완료");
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
  const tpl=state.newsTpl,accent=$("nAccent").value;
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
    if(!logo)return;
    x.font=`900 44px ${FONT}`;const w=x.measureText(logo).width+44;
    x.fillStyle=accent;rr(x,lx,ly,w,68,10);x.fill();
    x.fillStyle="#fff";x.textAlign="center";x.fillText(logo,lx+w/2,ly+36);
  };
  if(tpl==="ubc"){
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
  }else{ // lower 기본 하단바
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
$("newsTpl").addEventListener("click",e=>{
  const b=e.target.closest("button[data-tpl]");if(!b)return;
  state.newsTpl=b.dataset.tpl;
  document.querySelectorAll("#newsTpl button").forEach(x=>x.classList.toggle("on",x===b));
  if(b.dataset.tpl==="ubc")$("nAccent").value="#0b4ea2";
  if(b.dataset.tpl==="breaking"){$("nLabel").value="속보";}
  drawNews();
});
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
$("funTpl").addEventListener("click",e=>{
  const b=e.target.closest("button[data-tpl]");if(!b)return;
  state.funTpl=b.dataset.tpl;
  document.querySelectorAll("#funTpl button").forEach(x=>x.classList.toggle("on",x===b));
  const s=FUN_STYLES[state.funTpl];$("fFill").value=s.fill;$("fLine").value=s.line;
  drawFun();
});
async function saveFun(fmt){
  const c=mkCanvas(1920,1080);drawFun(c,true);
  await saveCanvas(c,fmt,"예능자막");
}
$("btnFunPng").addEventListener("click",()=>saveFun("png"));
$("btnFunTga").addEventListener("click",()=>saveFun("tga"));

/* ---------- 썸네일 ---------- */
function drawThumb(target){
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
bindVal("tZoom","tZoomVal","%");bindVal("tDim","tDimVal","%");bindVal("tSize","tSizeVal");
["zoom","rot"].forEach(id=>$(id).addEventListener("input",()=>drawPass()));
["nLogo","nLabel","nTitle","nSub","nName","nRole","nAccent","nSize","nTrans","nPhoto"]
  .forEach(id=>$(id).addEventListener("input",()=>drawNews()));
["fText","fSize","fStroke","fFill","fLine","fX","fY","fRot","fPhoto"]
  .forEach(id=>$(id).addEventListener("input",()=>drawFun()));
["tTitle","tBadge","tSize","tFill","tAccent","tZoom","tDim"]
  .forEach(id=>$(id).addEventListener("input",()=>drawThumb()));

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
