/* LiveCG Studio v1.6.8 — 기본 내장 방송용 누끼 보관함 (투명 스티커 106종)
   5개 카테고리 × 21종 이상. 파일 용량을 줄이려고 미리 만든 PNG 대신
   필요할 때 브라우저 캔버스로 투명 PNG(dataURL)를 그려서 캐시한다.
   외부 라이브러리 없음. */
"use strict";
(function(){
  const CATS = ["감정·리액션","예능 도장·배지","뉴스·방송","화살표·말풍선","소품·날씨"];
  const EMOJI_FONT = '"Apple Color Emoji","Noto Color Emoji","Segoe UI Emoji","Segoe UI Symbol",sans-serif';
  const KR_FONT = '"Pretendard","Noto Sans KR","Noto Sans CJK KR","Malgun Gothic",sans-serif';

  function E(cat, name, glyph, opt){
    return Object.assign({kind:"emoji", cat:cat, name:name, glyph:glyph, size:176}, opt||{});
  }
  function B(cat, name, text, bg, fg, opt){
    return Object.assign({kind:"badge", cat:cat, name:name, text:text, bg:bg, fg:fg, shape:"pill", border:"#ffffff"}, opt||{});
  }
  function V(cat, name, shape, opt){
    return Object.assign({kind:"vector", cat:cat, name:name, shape:shape, color:"#ff3b30", color2:"#ffffff"}, opt||{});
  }

  const list = [];
  function add(def){
    def.id = "bs" + String(list.length + 1).padStart(3, "0");
    list.push(def);
  }

  /* 1) 감정·리액션 21종 */
  [
    ["충격","😱"],["빡침","💢"],["땀방울","💦"],["하트","💖"],["반짝","✨"],["물음표","❓"],["느낌표","❗"],
    ["전구","💡"],["폭탄","💣"],["불꽃","🔥"],["눈물","😭"],["박수","👏"],["엄지척","👍"],["빵터짐","😂"],
    ["멘붕","🤯"],["두근","💓"],["얼음","🧊"],["소근소근","🤫"],["삐질","😤"],["어이없음","😑"],["최고","🥳"]
  ].forEach(([n,g])=>add(E(CATS[0], n, g, {size:182})));

  /* 2) 예능 도장·배지 21종 */
  [
    ["미션성공","미션 성공","#1db954","#ffffff","pill"],
    ["미션실패","미션 실패","#d92d20","#ffffff","pill"],
    ["탈락","탈락","#4b5563","#ffffff","stamp"],
    ["우승","우승","#f5b301","#111111","stamp"],
    ["1등","1등","#ff3b30","#ffffff","ellipse"],
    ["역전","역전","#00b7c3","#ffffff","pill"],
    ["벌칙","벌칙","#7a3fd0","#ffffff","pill"],
    ["찬스","찬스!","#f26522","#ffffff","pill"],
    ["힌트","힌트","#0b4ea2","#ffe600","pill"],
    ["비밀","비밀","#14213d","#ffffff","pill"],
    ["주의","주의","#ffb300","#111111","stamp"],
    ["인정","인정","#12805c","#ffffff","ellipse"],
    ["거절","거절","#b42318","#ffffff","stamp"],
    ["핵심","핵심","#d92d20","#ffffff","pill"],
    ["꿀팁","꿀팁","#0b4ea2","#ffffff","pill"],
    ["강추","강추","#f5b301","#111111","pill"],
    ["레전드","레전드","#111111","#ffe600","pill"],
    ["실화?","실화?","#ff5da2","#ffffff","ellipse"],
    ["돌발","돌발","#ff3b30","#ffffff","stamp"],
    ["팩트체크","팩트체크","#00b7c3","#ffffff","pill"],
    ["대박","대박!","#ffe600","#111111","stamp"]
  ].forEach(([n,t,bg,fg,shape])=>add(B(CATS[1], n, t, bg, fg, {shape:shape})));

  /* 3) 뉴스·방송 21종 */
  [
    ["속보","속보","#d92d20","#ffffff","rect"],
    ["단독","단독","#0d2658","#ffe600","rect"],
    ["긴급","긴급","#b42318","#ffffff","rect"],
    ["현장","현장","#0b4ea2","#ffffff","pill"],
    ["LIVE","LIVE","#d92d20","#ffffff","pill"],
    ["제보","제보","#12805c","#ffffff","pill"],
    ["특집","특집","#7a3fd0","#ffffff","pill"],
    ["인터뷰","인터뷰","#14213d","#ffffff","pill"],
    ["전화연결","전화연결","#0b4ea2","#ffffff","pill"],
    ["자료화면","자료화면","#43536b","#ffffff","pill"],
    ["음성변조","음성변조","#43536b","#ffe600","pill"],
    ["화면해설","화면해설","#12805c","#ffffff","pill"],
    ["수어통역","수어통역","#0b4ea2","#ffffff","pill"],
    ["ON AIR","ON AIR","#d92d20","#ffffff","pill"],
    ["REC","● REC","#b42318","#ffffff","pill"],
    ["앵커","앵커","#0d2658","#ffffff","pill"],
    ["기자","기자","#0b4ea2","#ffffff","pill"],
    ["날씨특보","날씨 특보","#00b7c3","#ffffff","pill"],
    ["교통","교통","#f26522","#ffffff","pill"],
    ["속보배너","⚡ 속보","#d92d20","#ffffff","wide"],
    ["자막주의","자막 주의","#ffb300","#111111","pill"]
  ].forEach(([n,t,bg,fg,shape])=>add(B(CATS[2], n, t, bg, fg, {shape:shape})));

  /* 4) 화살표·말풍선 22종 */
  [
    ["화살표 위","arrow_up"],["화살표 아래","arrow_down"],["화살표 왼쪽","arrow_left"],["화살표 오른쪽","arrow_right"],
    ["화살표 곡선","arrow_curve"],["둥근 말풍선","bubble_round"],["뾰족 말풍선","bubble_point"],["생각 구름","thought_cloud"],
    ["빨간 동그라미","red_circle"],["점선 강조박스","dashed_box"],["별표","star"],["체크","check"],["X표","cross"],
    ["돋보기","magnifier"],["집중선","focus_lines"],["리본 배너","ribbon"],["포스트잇","postit"],["마스킹테이프","tape"],
    ["괄호 강조","bracket"],["번호 1","num_1"],["번호 2","num_2"],["번호 3","num_3"]
  ].forEach(([n,shape])=>add(V(CATS[3], n, shape)));

  /* 5) 소품·날씨 21종 */
  [
    ["맑음","☀️"],["구름","☁️"],["비","🌧️"],["눈","❄️"],["번개","⚡"],["마이크","🎤"],["카메라","📷"],
    ["슬레이트","🎬"],["트로피","🏆"],["왕관","👑"],["금메달","🥇"],["확성기","📢"],["시계","🕐"],
    ["달력","📅"],["선물","🎁"],["케이크","🎂"],["커피","☕"],["음표","🎵"],["태풍","🌀"],
    ["미세먼지","😷"],["폭염","🥵"]
  ].forEach(([n,g])=>add(E(CATS[4], n, g, {size:184})));

  const CAT_DEFAULT_BG = ["#ffb300","#d92d20","#0b4ea2","#ff3b30","#00b7c3"];

  function rr(x, a, b, w, h, r){
    const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    x.beginPath();
    x.moveTo(a + rad, b);
    x.arcTo(a + w, b, a + w, b + h, rad);
    x.arcTo(a + w, b + h, a, b + h, rad);
    x.arcTo(a, b + h, a, b, rad);
    x.arcTo(a, b, a + w, b, rad);
    x.closePath();
  }

  function drawBadgeText(x, text, size, S){
    const maxW = S * 0.74;
    let fs = S * 0.24;
    x.font = `900 ${Math.round(fs)}px ${KR_FONT}`;
    while(fs > 16 && x.measureText(text).width > maxW){ fs -= 2; x.font = `900 ${Math.round(fs)}px ${KR_FONT}`; }
    x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText(text, S / 2, S / 2 + fs * 0.04);
  }

  function drawVector(x, def, S){
    const c = def.color || "#ff3b30", c2 = def.color2 || "#ffffff";
    const cx = S / 2, cy = S / 2;
    x.lineJoin = "round"; x.lineCap = "round";
    const shadow = ()=>{ x.shadowColor = "rgba(0,0,0,.35)"; x.shadowBlur = S * 0.035; x.shadowOffsetY = S * 0.02; };
    const arrow = (rot)=>{
      x.save(); x.translate(cx, cy); x.rotate(rot);
      shadow(); x.fillStyle = c; x.strokeStyle = c2; x.lineWidth = S * 0.035;
      x.beginPath();
      x.moveTo(-S*0.36, -S*0.085); x.lineTo(S*0.04, -S*0.085); x.lineTo(S*0.04, -S*0.25);
      x.lineTo(S*0.40, 0); x.lineTo(S*0.04, S*0.25); x.lineTo(S*0.04, S*0.085); x.lineTo(-S*0.36, S*0.085);
      x.closePath(); x.fill(); x.stroke();
      x.restore();
    };
    switch(def.shape){
      case "arrow_up": arrow(-Math.PI/2); break;
      case "arrow_down": arrow(Math.PI/2); break;
      case "arrow_left": arrow(Math.PI); break;
      case "arrow_right": arrow(0); break;
      case "arrow_curve": {
        shadow(); x.strokeStyle = c; x.lineWidth = S * 0.085;
        x.beginPath(); x.moveTo(S*0.14, S*0.78); x.quadraticCurveTo(S*0.06, S*0.28, S*0.62, S*0.34); x.stroke();
        x.fillStyle = c; x.beginPath();
        x.moveTo(S*0.82, S*0.30); x.lineTo(S*0.58, S*0.18); x.lineTo(S*0.60, S*0.46); x.closePath(); x.fill();
        break;
      }
      case "bubble_round": {
        shadow(); x.fillStyle = c2; x.strokeStyle = "#111111"; x.lineWidth = S * 0.035;
        rr(x, S*0.10, S*0.16, S*0.80, S*0.52, S*0.16); x.fill(); x.stroke();
        x.beginPath(); x.moveTo(S*0.28, S*0.66); x.lineTo(S*0.36, S*0.86); x.lineTo(S*0.48, S*0.66); x.closePath();
        x.fillStyle = c2; x.fill(); x.stroke();
        x.fillStyle = c2; x.fillRect(S*0.30, S*0.62, S*0.15, S*0.08);
        break;
      }
      case "bubble_point": {
        shadow(); x.fillStyle = c2; x.strokeStyle = c; x.lineWidth = S * 0.04;
        x.beginPath(); x.moveTo(S*0.14, S*0.20); x.lineTo(S*0.86, S*0.20); x.lineTo(S*0.86, S*0.64);
        x.lineTo(S*0.50, S*0.64); x.lineTo(S*0.30, S*0.86); x.lineTo(S*0.32, S*0.64); x.lineTo(S*0.14, S*0.64);
        x.closePath(); x.fill(); x.stroke();
        break;
      }
      case "thought_cloud": {
        shadow(); x.fillStyle = c2; x.strokeStyle = "#111111"; x.lineWidth = S * 0.03;
        const puffs = [[0.34,0.44,0.18],[0.50,0.34,0.20],[0.66,0.44,0.18],[0.44,0.56,0.17],[0.60,0.56,0.16]];
        puffs.forEach(([px,py,r])=>{ x.beginPath(); x.arc(S*px,S*py,S*r,0,Math.PI*2); x.fill(); x.stroke(); });
        x.beginPath(); x.arc(S*0.34,S*0.44,S*0.18,0,Math.PI*2); x.fill();
        x.beginPath(); x.arc(S*0.50,S*0.34,S*0.20,0,Math.PI*2); x.fill();
        x.beginPath(); x.arc(S*0.66,S*0.44,S*0.18,0,Math.PI*2); x.fill();
        x.beginPath(); x.arc(S*0.44,S*0.56,S*0.17,0,Math.PI*2); x.fill();
        x.beginPath(); x.arc(S*0.60,S*0.56,S*0.16,0,Math.PI*2); x.fill();
        x.fillStyle = c2; x.strokeStyle = "#111111";
        [[0.26,0.78,0.055],[0.36,0.86,0.04]].forEach(([px,py,r])=>{ x.beginPath(); x.arc(S*px,S*py,S*r,0,Math.PI*2); x.fill(); x.stroke(); });
        break;
      }
      case "red_circle": {
        shadow(); x.strokeStyle = c; x.lineWidth = S * 0.07;
        x.beginPath(); x.ellipse(cx, cy, S*0.37, S*0.28, -0.12, 0, Math.PI*2); x.stroke();
        break;
      }
      case "dashed_box": {
        x.strokeStyle = c; x.lineWidth = S * 0.045; x.setLineDash([S*0.10, S*0.07]);
        rr(x, S*0.10, S*0.16, S*0.80, S*0.68, S*0.10); x.stroke(); x.setLineDash([]);
        break;
      }
      case "star": {
        shadow(); x.fillStyle = "#ffd166"; x.strokeStyle = "#b8860b"; x.lineWidth = S*0.025;
        x.beginPath();
        for(let i=0;i<10;i++){ const r=i%2? S*0.17 : S*0.36, a=-Math.PI/2 + i*Math.PI/5;
          const px=cx+Math.cos(a)*r, py=cy+Math.sin(a)*r; i? x.lineTo(px,py) : x.moveTo(px,py); }
        x.closePath(); x.fill(); x.stroke();
        break;
      }
      case "check": {
        shadow(); x.strokeStyle = "#16a34a"; x.lineWidth = S * 0.13;
        x.beginPath(); x.moveTo(S*0.18, S*0.54); x.lineTo(S*0.42, S*0.78); x.lineTo(S*0.84, S*0.24); x.stroke();
        break;
      }
      case "cross": {
        shadow(); x.strokeStyle = "#dc2626"; x.lineWidth = S * 0.12;
        x.beginPath(); x.moveTo(S*0.22, S*0.22); x.lineTo(S*0.78, S*0.78);
        x.moveTo(S*0.78, S*0.22); x.lineTo(S*0.22, S*0.78); x.stroke();
        break;
      }
      case "magnifier": {
        shadow(); x.strokeStyle = "#1f2937"; x.lineWidth = S * 0.07;
        x.beginPath(); x.arc(S*0.44, S*0.44, S*0.24, 0, Math.PI*2); x.stroke();
        x.strokeStyle = "#f59e0b"; x.lineWidth = S * 0.10;
        x.beginPath(); x.moveTo(S*0.62, S*0.62); x.lineTo(S*0.84, S*0.84); x.stroke();
        break;
      }
      case "focus_lines": {
        x.strokeStyle = c; x.lineWidth = S * 0.035;
        for(let i=0;i<16;i++){
          const a=i/16*Math.PI*2, r0=S*0.18, r1=S*0.44;
          x.beginPath(); x.moveTo(cx+Math.cos(a)*r0, cy+Math.sin(a)*r0); x.lineTo(cx+Math.cos(a)*r1, cy+Math.sin(a)*r1); x.stroke();
        }
        x.fillStyle = "#ffe600"; x.strokeStyle = "#111111"; x.lineWidth = S*0.02;
        x.beginPath(); x.arc(cx, cy, S*0.12, 0, Math.PI*2); x.fill(); x.stroke();
        break;
      }
      case "ribbon": {
        shadow(); x.fillStyle = c;
        x.beginPath(); x.moveTo(S*0.06, S*0.26); x.lineTo(S*0.94, S*0.26); x.lineTo(S*0.94, S*0.62); x.lineTo(S*0.06, S*0.62); x.closePath(); x.fill();
        x.fillStyle = "rgba(0,0,0,.22)";
        x.beginPath(); x.moveTo(S*0.06, S*0.62); x.lineTo(S*0.20, S*0.62); x.lineTo(S*0.20, S*0.84); x.closePath(); x.fill();
        x.beginPath(); x.moveTo(S*0.94, S*0.62); x.lineTo(S*0.80, S*0.62); x.lineTo(S*0.80, S*0.84); x.closePath(); x.fill();
        x.fillStyle = c2; x.font = `900 ${Math.round(S*0.18)}px ${KR_FONT}`; x.textAlign="center"; x.textBaseline="middle";
        x.fillText("RIBBON", cx, S*0.45);
        break;
      }
      case "postit": {
        shadow(); x.fillStyle = "#fff176"; x.strokeStyle = "#e0c200"; x.lineWidth = S*0.02;
        x.beginPath(); x.moveTo(S*0.14,S*0.16); x.lineTo(S*0.86,S*0.16); x.lineTo(S*0.86,S*0.70);
        x.lineTo(S*0.70,S*0.86); x.lineTo(S*0.14,S*0.86); x.closePath(); x.fill(); x.stroke();
        x.fillStyle = "#d9b800"; x.beginPath(); x.moveTo(S*0.86,S*0.70); x.lineTo(S*0.70,S*0.86); x.lineTo(S*0.70,S*0.70); x.closePath(); x.fill();
        x.strokeStyle = "rgba(0,0,0,.25)"; x.lineWidth = S*0.025;
        for(let i=0;i<3;i++){ x.beginPath(); x.moveTo(S*0.24,S*(0.34+i*0.14)); x.lineTo(S*0.74,S*(0.34+i*0.14)); x.stroke(); }
        break;
      }
      case "tape": {
        shadow(); x.save(); x.translate(cx,cy); x.rotate(-0.12);
        x.fillStyle = "rgba(255,230,110,.82)"; x.fillRect(-S*0.42,-S*0.14,S*0.84,S*0.28);
        x.fillStyle = "rgba(255,255,255,.30)";
        for(let i=0;i<7;i++) x.fillRect(-S*0.38+i*S*0.12,-S*0.12,S*0.04,S*0.24);
        x.restore(); break;
      }
      case "bracket": {
        shadow(); x.strokeStyle = c; x.lineWidth = S*0.075;
        x.beginPath(); x.moveTo(S*0.40,S*0.18); x.quadraticCurveTo(S*0.18,S*0.18,S*0.18,S*0.36);
        x.lineTo(S*0.18,S*0.64); x.quadraticCurveTo(S*0.18,S*0.82,S*0.40,S*0.82); x.stroke();
        x.beginPath(); x.moveTo(S*0.60,S*0.18); x.quadraticCurveTo(S*0.82,S*0.18,S*0.82,S*0.36);
        x.lineTo(S*0.82,S*0.64); x.quadraticCurveTo(S*0.82,S*0.82,S*0.60,S*0.82); x.stroke();
        break;
      }
      case "num_1": case "num_2": case "num_3": {
        const n = def.shape.slice(-1);
        shadow(); x.fillStyle = c; x.beginPath(); x.arc(cx, cy, S*0.36, 0, Math.PI*2); x.fill();
        x.strokeStyle = c2; x.lineWidth = S*0.045; x.beginPath(); x.arc(cx, cy, S*0.34, 0, Math.PI*2); x.stroke();
        x.fillStyle = c2; x.font = `900 ${Math.round(S*0.44)}px ${KR_FONT}`; x.textAlign="center"; x.textBaseline="middle";
        x.fillText(n, cx, cy + S*0.02);
        break;
      }
      default: {
        x.fillStyle = c; x.beginPath(); x.arc(cx, cy, S*0.34, 0, Math.PI*2); x.fill();
      }
    }
  }

  function drawSticker(def, S){
    S = S || 256;
    const c = document.createElement("canvas");
    c.width = S; c.height = S;
    const x = c.getContext("2d");
    x.clearRect(0, 0, S, S);
    if(def.kind === "emoji"){
      x.textAlign = "center"; x.textBaseline = "middle";
      x.font = `${def.size || 180}px ${EMOJI_FONT}`;
      // 256 기준 크기 비율 유지
      const scale = S / 256;
      x.save(); x.translate(S/2, S/2); x.scale(scale, scale);
      x.shadowColor = "rgba(0,0,0,.28)"; x.shadowBlur = 8; x.shadowOffsetY = 4;
      x.fillText(def.glyph, 0, 4);
      x.restore();
    } else if(def.kind === "badge"){
      const shape = def.shape || "pill";
      const pad = S * 0.08;
      if(shape === "ellipse"){
        x.save(); x.shadowColor="rgba(0,0,0,.35)"; x.shadowBlur=S*0.04; x.shadowOffsetY=S*0.02;
        x.fillStyle = def.bg; x.beginPath(); x.ellipse(S/2,S/2,S*0.42,S*0.34,0,0,Math.PI*2); x.fill();
        x.restore();
        x.strokeStyle = def.border || "#ffffff"; x.lineWidth = S*0.035; x.beginPath(); x.ellipse(S/2,S/2,S*0.40,S*0.32,0,0,Math.PI*2); x.stroke();
      } else if(shape === "stamp"){
        x.save(); x.translate(S/2,S/2); x.rotate(-0.09);
        x.strokeStyle = def.bg; x.lineWidth = S*0.045;
        rr(x, -S*0.41, -S*0.22, S*0.82, S*0.44, S*0.07); x.stroke();
        x.fillStyle = def.bg; x.globalAlpha = 0.12; rr(x, -S*0.41, -S*0.22, S*0.82, S*0.44, S*0.07); x.fill();
        x.globalAlpha = 1; x.fillStyle = def.bg;
        x.font = `900 ${Math.round(S*0.22)}px ${KR_FONT}`; x.textAlign="center"; x.textBaseline="middle";
        let fs = S*0.22; while(fs>16 && x.measureText(def.text).width > S*0.70){ fs-=2; x.font=`900 ${Math.round(fs)}px ${KR_FONT}`; }
        x.fillText(def.text, 0, S*0.015);
        x.restore();
      } else {
        const wide = shape === "wide";
        const bx = wide ? S*0.04 : S*0.10, bw = wide ? S*0.92 : S*0.80;
        const by = S*0.28, bh = S*0.44;
        x.save(); x.shadowColor="rgba(0,0,0,.35)"; x.shadowBlur=S*0.04; x.shadowOffsetY=S*0.02;
        x.fillStyle = def.bg;
        rr(x, bx, by, bw, bh, shape === "rect" ? S*0.06 : bh/2); x.fill();
        x.restore();
        x.strokeStyle = def.border || "#ffffff"; x.lineWidth = S*0.03;
        rr(x, bx+S*0.015, by+S*0.015, bw-S*0.03, bh-S*0.03, shape === "rect" ? S*0.05 : (bh-S*0.03)/2); x.stroke();
        x.fillStyle = def.fg || "#ffffff";
        x.textAlign="center"; x.textBaseline="middle";
        let fs = S*0.24; x.font=`900 ${Math.round(fs)}px ${KR_FONT}`;
        const maxW = bw - S*0.14;
        while(fs>14 && x.measureText(def.text).width > maxW){ fs-=2; x.font=`900 ${Math.round(fs)}px ${KR_FONT}`; }
        x.fillText(def.text, bx + bw/2, by + bh/2 + fs*0.03);
      }
    } else {
      drawVector(x, def, S);
    }
    return c;
  }

  const _cache = new Map();
  function dataUrl(defOrId, size){
    size = size || 256;
    const def = typeof defOrId === "string" ? list.find(d=>d.id === defOrId) : defOrId;
    if(!def) return "";
    const key = def.id + "@" + size;
    if(_cache.has(key)) return _cache.get(key);
    let url = "";
    try{ url = drawSticker(def, size).toDataURL("image/png"); }catch(e){ url = ""; }
    if(_cache.size > 180) _cache.delete(_cache.keys().next().value);
    if(url) _cache.set(key, url);
    return url;
  }

  window.LIVECG_STICKER_CATEGORIES = CATS;
  window.LIVECG_BUILTIN_STICKERS = list;
  window.livecgStickerById = id => list.find(d=>d.id === id) || null;
  window.livecgStickerDraw = drawSticker;
  window.livecgStickerDataUrl = dataUrl;
})();
