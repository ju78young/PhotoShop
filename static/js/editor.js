"use strict";
/* LiveCG Studio v1.7.0 — editor.js (자막·누끼·썸네일 제작 편집)
   누끼·여권사진, 뉴스자막·예능자막·썸네일 그리기와 저장, 디자인 요소 편집, 템플릿·폰트,
   AI 자동 누끼·AI 도우미·송출 전 검수, 제작 목록(뉴스/예능), 인라인 편집, 커스텀 모양을 담는다. */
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
async function saveNews(fmt){
  const c=mkCanvas(1920,1080);drawNews(c,true);
  await saveCanvas(c,fmt,"뉴스자막_"+state.newsTpl);
}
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
async function saveFun(fmt){
  const c=mkCanvas(1920,1080);drawFun(c,true);
  await saveCanvas(c,fmt,"예능자막");
}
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
function cloneElsWithIds(els){
  return JSON.parse(JSON.stringify(els||[])).map(e=>Object.assign(e,{id:newElementId()}));
}
function defaultsFor(type){return type==="news"?NEWS_DEFAULTS:type==="fun"?FUN_DEFAULTS:type==="scroll"?SCROLL_DEFAULTS:THUMB_DEFAULTS;}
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
      try{sendCgFrame(composeBroadcast(sc),0,sc.type).then(cgStatusText).catch(()=>{});}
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
function selectQuickField(id){const q=$(id);if(q){q.focus();if(q.select)q.select();}}
function syncProdValLabels(){
  const p=[["nSize","nSizeVal",""],["fSize","fSizeVal",""],["fStroke","fStrokeVal",""],["fX","fXVal","%"],
    ["fY","fYVal","%"],["fRot","fRotVal","°"],["nsSpeed","nsSpeedVal",""],["nsSize","nsSizeVal",""]];
  for(const [id,lid,suf] of p){const el=$(id),lb=$(lid);if(el&&lb)lb.textContent=el.value+(suf||"");}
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
function loadSceneIntoProd(i){
  const scene=state.scenes[i];if(!scene){toast("불러올 페이지가 없습니다");return;}
  state.editingScene=-1;state.quickLoaded=-1;
  /* v1.8.5: 제작 목록의 다른 항목(workEditing)이 남아 있으면 [수정 저장]이 그리로 새므로 방송송출 목록을 불러올 땐 해제한다 */
  state.workEditing=null;
  const tab=scene.type==="scroll"?"scroll":scene.type==="fun"?"fun":scene.type==="thumb"?"thumb":"news";
  applyScene(scene);
  if(scene.type==="scroll"){
    state.scrollTpl=scene.tpl||"scroll_lower";
    prodScrollFill(Object.assign(scrollFieldsFromTemplate(scrollTemplate(state.scrollTpl)),scene.fields||{}));
    markScrollTplButtons(state.scrollTpl);
    /* v1.8.5: 불러온 스크롤은 정지 미리보기로 — [확인]을 눌러야 재생 */
    state.scrollPreviewPlay=null;state.scrollPreviewDirty=true;
  }
  state.prodEditing={index:i,type:scene.type};
  if(!(Array.isArray(scene.elements)&&scene.elements.some(e=>e&&e.id===state.selEl)))state.selEl=null;
  if(!$("page-"+tab).classList.contains("on"))openPage(tab);
  syncProdValLabels();markShapePreset();syncProdStyleButtons();updateNewsLogoPreview();
  if(typeof syncElementInspector==="function"&&(scene.type==="news"||scene.type==="fun"))syncElementInspector(scene.type);
  if(typeof updateScrollEditUI==="function")updateScrollEditUI();
  drawAll();drawCgPvw(true);renderProdLists();
  toast((i+1)+"번 페이지를 편집기로 불러왔습니다 — 고친 뒤 [목록 항목 수정 저장] 또는 [✔ 확인]");
}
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
  const payload={app:"PhotoShop",appName:"LiveCG Studio",kind:"scene-list",backupVersion:1,version:"1.8.6",savedAt:new Date().toISOString(),
    scenes:state.scenes,customShapes:shapes,customShapesVersion:(typeof CUSTOM_SHAPES_BACKUP_VERSION==="number"?CUSTOM_SHAPES_BACKUP_VERSION:1)};
  download(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),sceneListFileName());
  toast("💾 페이지 목록 "+state.scenes.length+"장을 저장했습니다 (뉴스·예능·스크롤·변환 · 프리셋 "+shapes.length+"개 · backupVersion 1)");
}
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
  const keep={editing:state.editingScene};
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
  if(FUN_STYLES[renderTplOr(state.funTpl)]&&FUN_STYLES[renderTplOr(state.funTpl)].bubble&&size>0){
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
function _fcpEl(kind,o){
  return Object.assign({id:"",kind,x:0,y:0,w:100,h:100,text:"",font:"Pretendard",size:64,bold:false,italic:false,
    color:"#ffffff",bg:"#000000",bgAlpha:0,radius:0,borderColor:"#ffffff",borderW:0,shadow:false,align:"left",
    opacity:1,spacing:0,rotate:0,outlineColor:"#ffffff",outlineW:0,doubleShadow:false,highlight:"",sticker:"",spans:[],imgSrc:""},o||{});
}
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
function customShapesList(){const l=loadStore(CUSTOM_SHAPES_KEY,[]);return Array.isArray(l)?l:[];}
function saveCustomShapes(list){saveStore(CUSTOM_SHAPES_KEY,list);}
function newCustomShapeId(){return "cs"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function snapshotCurrentShape(kind){
  const fields=collectFields(kind==="news"?NEWS_FIELDS:FUN_FIELDS);
  const elements=JSON.parse(JSON.stringify(currentElements(kind)||[]));
  return {fields,elements,baseTpl:kind==="news"?(state.newsTpl||"lower"):(state.funTpl||"runningman")};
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
  const pos=renderTplOr(state.thumb.pos||"left")||"left";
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
function scheduleThumbRefresh(){
  clearTimeout(thumbRefreshTimer);
  thumbRefreshTimer=setTimeout(()=>{
    try{if(typeof renderScenes==="function")renderScenes();}catch(e){}
    try{if(typeof renderProdLists==="function")renderProdLists();}catch(e){}
  },260);
}
function selectedDesignElement(type){
  const els=currentElements(type);
  if(!state.selEl)return null;
  return els.find(e=>e&&e.id===state.selEl)||null;
}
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
/* ---------- 누끼 이미지 → 이미지 요소 / 클립보드 ---------- */
function canvasToDataUrl(src){
  if(!src)return "";
  const c=mkCanvas(Math.max(1,src.width),Math.max(1,src.height));
  c.getContext("2d").drawImage(src,0,0);
  return c.toDataURL("image/png");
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
function workListOf(kind){return kind==="fun"?(state.funWorkList||[]):(state.newsWorkList||[]);}
function workScene(kind,index){return workListOf(kind)[index]||null;}
function saveWorkList(kind){return saveStore(V168_WORK_KEYS[kind],workListOf(kind));}
function kindLabelV168(kind){return kind==="fun"?"🎉 예능":"📰 뉴스";}
/* 편집기 대상 장면: 제작 항목(workEditing) → 방송송출 장면(prodEditing/editingScene) 순 */
/* 지금 편집 중인 장면(제작 탭 목록에서 불러온 장면 → 없으면 방송송출 선택 장면) */
function designScene(type){
  const we=state.workEditing;
  if(we&&we.kind===type){const item=workScene(type,we.index);if(item)return item;}
  const pe=state.prodEditing;
  if(pe&&state.scenes[pe.index]&&state.scenes[pe.index].type===type)return state.scenes[pe.index];
  const ei=state.editingScene;
  if(ei>=0&&state.scenes[ei]&&state.scenes[ei].type===type)return state.scenes[ei];
  return null;
}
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
  if(s)s.textContent=scene?((pe.index+1)+"번 항목 편집 중 · "+sceneTitle(scene)):"새 스크롤 작성 중 — 라벨·문구를 입력하고 [✔ 확인]";
  if(b)b.disabled=!scene;
  if(typeof updateScrollEditUI==="function")updateScrollEditUI();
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
    if(typeof state!=="undefined"){state.scrollPreviewPlay=null;state.scrollPreviewDirty=true;}
    if(typeof updateScrollEditUI==="function")updateScrollEditUI();
    if(typeof drawScrollPreview==="function")drawScrollPreview(true);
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
  /* v1.8.5: ↔ 스크롤 탭에서 편집 중이면(다른 탭 제작 초안 workEditing 이 남아 있어도) 지금 스크롤을 먼저 저장한다 */
  if(typeof isPageOn==="function"&&isPageOn("scroll")&&typeof scrollEditingTarget==="function"){
    const scTgt=scrollEditingTarget();
    if(scTgt){scrollSaveTarget(false);return;}
  }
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
  const payload={app:"PhotoShop",appName:"LiveCG Studio",kind:"scene-list",workKind:kind,backupVersion:1,version:"1.8.6",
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
  const keep={editing:state.editingScene,prod:state.prodEditing,work:state.workEditing,sel:state.selEl};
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
    state.editingScene=keep.editing;state.prodEditing=keep.prod;state.workEditing=keep.work;state.selEl=keep.sel;
    drawAll();renderScenes();renderProdLists();drawCgPvw(true);
  }
}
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
/* ---------- B5: 설정 템플릿 변환 · 폰트 · 바로가기 자동 유지 ---------- */
function rebindBtnV168(id,fn){
  const b=$(id);if(!b)return null;
  const nb=b.cloneNode(true);
  b.parentNode.replaceChild(nb,b);
  nb.addEventListener("click",fn);
  return nb;
}
function bindClickV168(id,fn){const b=$(id);if(b)b.addEventListener("click",fn);}
