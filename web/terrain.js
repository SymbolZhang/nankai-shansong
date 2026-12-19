// 将 OSM 几何预绘成一张离线底图。图面细节只用于装饰，寻路仅使用路网边。
function terrain(campus) {
  const density = 2, pad = 270;
  const canvas = document.createElement("canvas");
  canvas.width = (campus.width + 2 * pad) * density;
  canvas.height = (campus.height + 2 * pad) * density;
  const c = canvas.getContext("2d", {alpha:false});
  c.scale(density, density); c.translate(pad,pad);
  c.lineJoin="round"; c.lineCap="round";
  let seed = 403;
  const random = () => ((seed = Math.imul(1664525,seed)+1013904223 >>> 0) / 4294967296);
  const line = (pts,close=false) => {
    c.beginPath();
    pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
    if(close) c.closePath();
  };
  function paint(fill,stroke,w=.75) {
    if(fill) { c.fillStyle=fill; c.fill(); }
    if(stroke) { c.strokeStyle=stroke; c.lineWidth=w; c.stroke(); }
  }
  function circle(x,y,r,fill,stroke,w) {
    c.beginPath(); c.arc(x,y,r,0,2*Math.PI); paint(fill,stroke,w);
  }
  function roadWidth(kind) {
    if(/^(primary|secondary|trunk)/.test(kind)) return 22;
    if(/^(residential|living_street|unclassified|tertiary)/.test(kind)) return 12;
    return /^service|pedestrian/.test(kind)?8:4;
  }
  function lawn(data,far) {
    data.green.forEach(ring=>{line(ring,true);paint(far?"#d4e6c3":"#b8dfa1","#a8cd8a");});
    data.water.forEach(points=>{
      line(points,true); paint("#92dceb","#74bbcb",1.5);
      c.save(); c.clip();
      paint(null,"#c7f0f0",6);
      for(let i=0;i<points.length;i+=2) {
        const [x,y]=points[i];
        line([[x-32,y-13],[x-22,y-13],[x-17,y-15],[x-10,y-15]]);
        paint(null,"#e0faf8",.92);
      }
      c.restore();
    });
    data.pitches.forEach((ring,i)=>{
      const type=data.pitchKinds[i], track=type==="track",ball=type==="basketball";
      c.save();
      line(ring,true); paint(track?"#ea9076":ball?"#70bdb6":"#93c865","#fff9ee",2);
      c.clip();
      if(track){
        for(let k=1;k<=4;k++) paint(null,k%2?"#e38571":"#ffe8cf",20-k*4);
      } else {
        let xx=ring.map(p=>p[0]), yy=ring.map(p=>p[1]);
        const left=Math.min(...xx), top=Math.min(...yy), w=Math.max(...xx)-left,h=Math.max(...yy)-top;
        c.translate(left+w/2,top+h/2);
        c.strokeStyle="#fffef2"; c.lineWidth=1;
        c.strokeRect(-w*.44,-h*.45,w*.88,h*.90);
        c.strokeRect(-w*.44,-h*.45,w*.88,h*.45);
        circle(0,0,w*.13,null,"#fffef2",1);
        for(let d of [1,-1]) {
          c.strokeRect(-w*.25,d*h*.45,w*.5,-d*h*.15);
          c.strokeRect(-w*.11,d*h*.45,w*.22,-d*h*.055);
        }
      }
      c.restore();
    });
  }
  function roads(data,far) {
    for(let pass=0;pass<2;pass++) for(const road of data.roads) {
      line(road.points);
      const w=roadWidth(road.kind);
      paint(null,pass?"#fffefa":far?"#d6d4c9":"#c3c6af",w+(pass?0:1.65));
    }
  }
  function tree(x,y,size) {
    c.save(); c.translate(x,y); c.scale(size,size);
    c.fillStyle="#5b7a462b"; c.beginPath(); c.ellipse(1,0,5.5,2.3,0,0,7); c.fill();
    c.fillStyle="#8b7244"; c.fillRect(-.65,-4,1.3,4.2);
    const bright=random()>.48;
    circle(0,-5.8,4.1,bright?"#85bf4d":"#66ab64","#518852",.55);
    circle(-1.05,-7,3.1,bright?"#b9d95a":"#90cf65");
    circle(-1.8,-8,1.25,bright?"#d3e87f":"#bae68c");
    c.restore();
  }
  function avenue(data){
    for(const road of data.roads){
      const width=roadWidth(road.kind);
      if(width<7) continue;
      for(let i=1;i<road.points.length;i++){
        const [x,y]=road.points[i-1], [x1,y1]=road.points[i];
        const size=Math.hypot(x1-x,y1-y)||1, u=(x1-x)/size,v=(y1-y)/size;
        for(let t=10;t<size-6;t+=10+random()*7){
          for(let side of [-1,1]){
            if(random()>.71) continue;
            const off=(width*.5+5+random()*2)*side;
            tree(x+t*u-off*v,y+t*v+off*u,.7+random()*.55);
          }
        }
      }
    }
  }
  function block({name,points},far) {
    if(points.length<3) return;
    if(far){line(points,true); paint("#eee8dd","#dad4c8"); return;}
    const height= name==="主楼"?17:9+Math.round(random()*6);
    const roof=points.map(([x,y])=>[x-1.5,y-height]);
    const tone=random();
    line(points.map(([x,y])=>[x+4,y+3]),true);paint("#73503b26");
    for(let i=1;i<points.length;i++) {
      const [x,y]=points[i-1], [u,v]=points[i];
      line([points[i-1],points[i],roof[i],roof[i-1]],true);
      const side=Math.abs(u-x)<Math.abs(v-y);
      paint(side?"#d1b596":"#efd2ab","#ac957d",.7);
      if(!side) {
        const n=Math.floor(Math.hypot(u-x,v-y)/5);
        for(let k=0;k<n;k++) for(let j=3;j<height-1;j+=4) {
          const t=(k+.5)/n;
          c.fillStyle="#788799";
          c.fillRect(x+(u-x)*t-1-j/height*1.5,y+(v-y)*t-j-1.2,2.25,2.5);
        }
      }
    }
    line(roof,true);
    paint(tone>.75?"#ffe4c2":tone>.5?"#fae7ce":"#f7eede","#ad9d8b",1);
    c.save();c.clip();
    paint(null,"#fff9ef",4);
    paint(null,"#b7a695",1);
    c.restore();
  }
  c.fillStyle="#f2f0e6"; c.fillRect(-pad,-pad,canvas.width,canvas.height);
  if(campus.nearby){
    lawn(campus.nearby,true); roads(campus.nearby,true);
    campus.nearby.buildings.forEach(b=>block(b,true));
  }
  line(campus.boundary,true); paint("#e2edc9","#a4bf99",3);
  c.save();c.clip();
  for(let i=0;i<750;i++) {
    const x=random()*campus.width,y=random()*campus.height;
    circle(x,y,6+random()*22,"#bcd79022");
    if(random()>.76) for(let j=0;j<4;j++)tree(x+random()*28,y+random()*24,.7+random()*.5);
  }
  c.restore();
  lawn(campus,false); avenue(campus); roads(campus,false);
  const bottom = b=>Math.max(...b.points.map(p=>p[1]));
  campus.buildings.slice().sort((a,b)=>bottom(a)-bottom(b)).forEach(b=>block(b,false));
  return {canvas,pad,density};
}
