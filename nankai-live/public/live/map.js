// 校园米坐标与屏幕像素转换。地物、路线、骑手分层，时钟推进时不必重画地物。
class CampusMap {
  constructor(element,data,onPoint,onRider) {
    this.el=element; this.data=data; this.onPoint=onPoint; this.onRider=onRider;
    this.tiles=terrain(data);
    this.base=element.querySelector("#ground");
    this.lines=element.querySelector("#lines");
    this.host=element.querySelector("#markers");
    this.focus=[data.width/2,data.height/2]; this.zoom=1;
    this.people=[]; this.plan={}; this.pin=null; this.filter=""; this.showPeers=true;
    this.trail=[]; this.key=""; this.auto=true;
    this.observer=new ResizeObserver(()=>this.size());
    this.observer.observe(element);
    this.gestures(); this.size();
  }
  size(){
    this.w=this.el.clientWidth; this.h=this.el.clientHeight;
    this.small=this.w<570;
    this.minZoom=Math.min((this.w-30)/this.data.width,(this.h-50)/this.data.height);
    this.dpr=Math.min(2,window.devicePixelRatio||1);
    for (const layer of [this.base,this.lines]){
      layer.width=this.w*this.dpr; layer.height=this.h*this.dpr;
      layer.getContext("2d").scale(this.dpr,this.dpr);
    }
    if(this.auto) this.fit(this.bounds);
    else this.paint();
  }
  screen([x,y]){return [this.w/2+(x-this.focus[0])*this.zoom,this.h/2+(y-this.focus[1])*this.zoom];}
  world([x,y]){return [(x-this.w/2)/this.zoom+this.focus[0],(y-this.h/2)/this.zoom+this.focus[1]];}
  setZoom(scale,at=[this.w/2,this.h/2]) {
    const [x,y]=this.world(at);
    this.zoom=Math.min(5,Math.max(this.minZoom,scale));
    this.focus=[x-(at[0]-this.w/2)/this.zoom,y-(at[1]-this.h/2)/this.zoom];
    this.auto=false;this.paint();
  }
  center(x,y,zoom=1.8){
    this.auto=false; this.focus=[x,y]; this.zoom=zoom; this.paint();
  }
  fit(path){
    this.bounds=path; this.auto=true;
    if(!path?.length){
      this.focus=[this.data.width/2,this.data.height/2]; this.zoom=this.minZoom;
    } else {
      const xs=path.map(p=>p[0]), ys=path.map(p=>p[1]);
      const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
      const safeWidth=Math.max(100,this.w-(this.small?112:242));
      const safeHeight=Math.max(66,this.h-(this.small?175:265));
      this.zoom=Math.max(this.minZoom,Math.min(this.small?1.6:1.78,safeWidth/(right-left||1),safeHeight/(bottom-top||1)));
      this.focus=[(left+right)/2,(top+bottom)/2-(this.small?11:20)/this.zoom];
      if(this.plan.follow && this.small && this.zoom<.86){
        this.zoom=.86;
        this.focus=[path[0][0],path[0][1]-18/this.zoom];
      }
    }
    this.paint();
  }
  // 小屏点开同学的长距离配送时，保持周围的街道可读。手动拖动或缩放即解除跟随。
  followRoute(plan){
    this.plan=plan;
    if(this.auto && this.small){
      this.bounds=plan.route;
      const [x,y]=this.screen(plan.route[0]);
      const dx=x-Math.min(this.w*.71,Math.max(this.w*.29,x));
      const dy=y-Math.min(this.h*.73,Math.max(this.h*.32,y));
      if(Math.abs(dx)>2 || Math.abs(dy)>2){
        this.focus[0]+=dx/this.zoom;
        this.focus[1]+=dy/this.zoom;
        this.paint();
        return;
      }
    }
    this.drawPath();
  }
  update(plan,people,key,refocus=false){
    const changed=this.key!==key;
    this.plan=plan||{}; this.people=people; this.key=key;
    if(changed || refocus){
      this.pin=null;
      if(refocus||this.auto) this.fit(this.plan.route);
      else this.paint();
    } else {
      this.drawPath();this.riderPositions();
    }
  }
  paint(){
    const c=this.base.getContext("2d");
    this.focus=this.focus.map((x,i)=>Math.max(0,Math.min(x,i?this.data.height:this.data.width)));
    const {canvas,pad,density}=this.tiles;
    c.imageSmoothingQuality="high";
    c.fillStyle="#f2f0e6";c.fillRect(0,0,this.w,this.h);
    const [a,b]=this.screen([-pad,-pad]);
    c.drawImage(canvas,a,b,canvas.width*this.zoom/density,canvas.height*this.zoom/density);
    this.hits=[];this.occupied=[];
    const stops=this.plan.stops||[];
    for(const s of stops){
      const [x,y]=this.screen(this.data.nodes[this.data.pois[s.poi].node]);
      this.occupied.push([x-49,y-62,x+49,y+7]);
    }
    this.people.forEach((r,i)=>{
      if(r.guest||(i&&!this.showPeers))return;
      const [x,y]=this.screen([r.x,r.y]);
      const radius=i?25:this.small?26:44;
      this.occupied.push([x-radius,y-2*radius-11,x+radius,y+3]);
    });
    const label=(name,x,y,fill,size)=>{
      c.textBaseline="middle";c.textAlign="center";
      c.font="bold "+size+"px 'Microsoft YaHei','PingFang SC',sans-serif";
      c.lineJoin="round";c.lineWidth=3.6;c.strokeStyle="#fffefa";
      c.strokeText(name,x,y);c.fillStyle=fill;c.fillText(name,x,y);
    };
    for(const p of this.data.waterNames){
      const [x,y]=this.screen([p.x,p.y]);
      if(this.zoom>.7)label(p.name,x,y,"#217d99",14);
    }
    const rank=p=>p.kind==="商家"?0:/主楼|新图书馆|体育中心|活动中心|^南门|学院$/.test(p.name)?1:p.kind==="宿舍"?3:2;
    const list=this.data.pois.map((p,id)=>({...p,id})).sort((a,b)=>rank(a)-rank(b));
    const showAll=this.filter!=="";
    for(const p of list){
      if(this.filter && this.filter!=="全部" && this.filter!==p.kind)continue;
      if(stops.some(s=>s.poi===p.id)) continue;
      const [x,y]=this.screen([p.x,p.y]);
      if(x<-10 || x>this.w+10 || y<0 || y>this.h)continue;
      const food=p.kind==="商家", gate=p.kind==="校门";
      const size=this.zoom<.65?11:this.zoom<1.28?13:16;
      let name=p.name.replace(/^南开大学/,"").replace(/（[^东西南北]*）/g,"");
      const icon=food||gate||/图书馆/.test(p.name);
      const tw=name.length*size*.5+7;
      const box=[x-tw,y-(icon?29:11),x+tw,y+14];
      const hide=this.occupied.some(([l,t,r,b])=>l<box[2]&&r>box[0]&&t<box[3]&&b>box[1]);
      if((hide ||(this.zoom<.7&&rank(p)>1)||box[0]<0||box[2]>this.w||box[3]>this.h) && !showAll)continue;
      const color=food?"#ed761d":gate?"#364755":p.kind==="宿舍"?"#4776cb":"#307f68";
      if(showAll||icon){
        c.save();c.translate(x,hide?y:y-15);
        c.beginPath();c.arc(0,0,icon&&!hide?11:5.5,0,Math.PI*2);c.fillStyle=color;c.fill();
        c.lineWidth=1.8;c.strokeStyle="white";c.stroke();
        if(icon&&!hide){
          c.lineCap="round"; c.lineJoin="round"; c.lineWidth=1.55;
          c.stroke(new Path2D(food?"M-3 -6V6 M-5.5 -6V-2Q-3 1 -0.5 -2V-6 M5 6V-6Q1 -4 2 1H5":gate?"M-6 6V-5H6V6 M-6 -2H6 M-3 6V1H3V6":"M0 -3Q-3 -6 -7 -5V4Q-3 3 0 6Q3 3 7 4V-5Q3 -6 0 -3V6"));
        }
        c.restore();
      }
      if(!hide){
        label(name,x,y+3,food?"#8f430b":"#384039",size);
        this.occupied.push(box); this.hits.push({id:p.id,box});
      }else this.hits.push({id:p.id,box:[x-9,y-9,x+9,y+9]});
    }
    this.drawPath();this.riderPositions();
  }
  drawPath(){
    const c=this.lines.getContext("2d");c.clearRect(0,0,this.w,this.h);
    const pts=(this.plan.route||[]).map(p=>this.screen(p));
    const thick=this.small?6:9;
    c.lineJoin="round"; c.lineCap="round";
    function trace(points,color,w){
      if(points.length<2)return;
      c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
      c.lineWidth=w;c.strokeStyle=color;c.stroke();
    }
    const trail=this.plan.trail||this.trail;
    if(trail.length>1){
      const old=trail.map(p=>this.screen(p));
      trace(old,"#fff",6); c.setLineDash([5,6]);trace(old,"#56667c",3.8);c.setLineDash([]);
    }
    if(this.pin===null){
      c.shadowBlur=5;c.shadowColor="#103a6545";c.shadowOffsetY=2;
      trace(pts,"#fff",thick+5); c.shadowColor="transparent";
      trace(pts,"#1268f5",thick);
      let next=38;
      for(let i=1;i<pts.length;i++){
        const [x,y]=pts[i-1],dx=pts[i][0]-x,dy=pts[i][1]-y,len=Math.hypot(dx,dy);
        while(next<len){
          c.save();c.translate(x+dx*next/len,y+dy*next/len);c.rotate(Math.atan2(dy,dx));
          trace([[-2.4,-2.5],[1,0],[-2.4,2.5]],"white",2);c.restore(); next+=64;
        }
        next-=len;
      }
    }
    const stops=this.pin!==null?[{poi:this.pin,type:"pin"}]:(this.plan.stops||[]);
    const boxes=[],placed=[];
    stops.forEach(({poi,type},i)=>{
      if(stops.slice(0,i).some(s=>s.poi===poi))return;
      const p=this.data.pois[poi], isPin=type==="pin",pickup=type==="pickup";
      let [x,y]=this.screen(isPin?[p.x,p.y]:this.data.nodes[p.node]);
      if(x<-50||x>this.w+50||y<-40||y>this.h+50)return;
      const rider=this.people[0], anchor=[x,y];
      if(rider&&!rider.guest){
        const [rx,ry]=this.screen([rider.x,rider.y]);
        const reach=this.small?44:64;
        if(Math.abs(x-rx)<reach && y<ry+38 && y>ry-(this.small?61:100)){
          const offset=rx>this.w/2?-reach:reach;
          x=rx+offset;
        }
      }
      const text=isPin?"点":pickup?"取":"送", rad=this.small?14:17;
      // 多单取餐点密集时错开图钉，保留指向路网节点的细引线。
      const step=rad*2+5;
      for(const delta of [0,1,-1,2,-2,3,-3]){
        const nx=x+delta*step;
        if(nx<rad||nx>this.w-rad)continue;
        if(!placed.some(([a,b])=>Math.abs(nx-a)<step-1&&Math.abs(y-b)<step+6)){
          x=nx;break;
        }
      }
      placed.push([x,y]);
      if(x!==anchor[0]){
        trace([anchor,[x,y]],"#fff",4);
        trace([anchor,[x,y]],"#38444c",1.6);
      }
      const color=isPin?"#1268F5":pickup?"#ffda00":"#161719";
      c.save();c.translate(x,y);
      c.beginPath(); c.arc(0,0,5,0,Math.PI*2);c.fillStyle=color;c.fill(); c.lineWidth=2;c.strokeStyle="white";c.stroke();
      c.beginPath();c.moveTo(0,-2);c.lineTo(-rad*.85,-rad-2);
      c.arc(0,-rad*1.6-2,rad,Math.PI*.83,Math.PI*2.17); c.closePath();
      c.lineWidth=3;c.stroke(); c.fill(); c.strokeStyle="#171717";c.lineWidth=1.5;c.stroke();
      c.fillStyle=pickup?"#111":"white";c.font="900 "+rad+"px 'Microsoft YaHei',sans-serif";
      c.textAlign="center";c.textBaseline="middle";c.fillText(text,0,-rad*1.6-2);
      const name=p.name.replace(/^南开大学/,"").replace(/（[^东西南北]*）/g,"");
      c.font="bold "+(this.small?12:15)+"px 'Microsoft YaHei',sans-serif";
      const w=Math.ceil(c.measureText(name).width)+19;
      const left=Math.max(-x+5,Math.min(this.w-w-x-5,-w/2)); let top=-rad*2.6-39;
      if(y+top<(this.small?60:78)||boxes.some(b=>Math.abs(b.y-y)<65&&Math.abs(b.x-x)<w))
        top=12;
      if(stops.length<=3||i===0){
        c.beginPath();
        if(c.roundRect)c.roundRect(left,top,w,30,8);
        else c.rect(left,top,w,30);
        c.fillStyle="#fff";
        c.shadowColor="#17252a3b";c.shadowOffsetY=3;c.shadowBlur=6;c.fill();c.shadowColor="transparent";
        c.lineWidth=1.3;c.stroke();c.fillStyle="#171717"; c.fillText(name,left+w/2,top+15);
        boxes.push({x,y});
      }
      c.restore();
    });
  }
  riderPositions(){
    while(this.host.children.length>this.people.length)this.host.lastElementChild.remove();
    const taken=[];
    this.people.forEach((r,i)=>{
      let marker=this.host.children[i];
      if(!marker){
        marker=document.createElement("button");marker.className="rider"+(i?"":" me");
        marker.onclick=()=>this.onRider(i);
        this.host.append(marker);
      }
      marker.hidden=!!r.guest||(!!i&&!this.showPeers);
      if(marker.hidden)return;
      const [base,y]=this.screen([r.x,r.y]);
      let x=base;
      // 同站出发时错开头像，地图上的实际行程仍按路网坐标计算。
      const gap=this.small?31:40;
      for(const step of [0,1,-1,2,-2,3,-3,4,-4]){
        const candidate=base+gap*step;
        if(candidate<12||candidate>this.w-12)continue;
        if(!taken.some(([a,b])=>Math.abs(a-candidate)<gap-2&&Math.abs(b-y)<gap)){
          x=candidate;break;
        }
      }
      taken.push([x,y]);
      marker.title=i?r.name:"我的位置 · "+r.name;
      marker.classList.toggle("following",!!this.plan.follow && this.plan.follow===r.id);
      marker.setAttribute("aria-label",marker.title);
      const nearStop=i>0&&(this.plan.stops||[]).some(s=>{
        const [a,b]=this.screen(this.data.nodes[this.data.pois[s.poi].node]);
        return Math.abs(a-x)<39&&Math.abs(b-y)<60;
      });
      marker.style.opacity=nearStop?".63":"1";
      marker.style.transform="translate("+x+"px,"+y+"px) translate(-50%, -100%)";
      if(marker.dataset.pic!==String(r.pic)){
        marker.dataset.pic=r.pic;marker.innerHTML=avatar(r.pic);
      }
    });
  }
  gestures(){
    let down=null,points=new Map(),gap=0;
    const pos=e=>{const b=this.el.getBoundingClientRect();return [e.clientX-b.left,e.clientY-b.top];};
    const gapNow=()=>{const [a,b]=[...points.values()];return Math.hypot(a[0]-b[0],a[1]-b[1]);};
    this.lines.addEventListener("wheel",e=>{
      e.preventDefault();this.setZoom(this.zoom*Math.exp(-.0015*e.deltaY),pos(e));
    },{passive:false});
    this.lines.onpointerdown=e=>{
      this.lines.setPointerCapture(e.pointerId);
      points.set(e.pointerId,pos(e)); down=pos(e);
      if(points.size>1){gap=gapNow();down=null;}
    };
    this.lines.onpointermove=e=>{
      if(!points.has(e.pointerId))return;
      const last=points.get(e.pointerId),now=pos(e);
      points.set(e.pointerId,now);
      if(points.size===2){
        const d=gapNow();const [a,b]=[...points.values()];
        if(gap>1) this.setZoom(this.zoom*d/gap,[(a[0]+b[0])/2,(a[1]+b[1])/2]);gap=d;
      }else{
        if(down&&Math.hypot(down[0]-now[0],down[1]-now[1])<4)return;
        down=null;this.auto=false;
        this.focus=this.focus.map((x,i)=>x+(last[i]-now[i])/this.zoom);
        this.paint();
      }
    };
    this.lines.onpointerup=e=>{
      points.delete(e.pointerId);
      if(down){
        const [x,y]=pos(e);
        const hit=this.hits.find(({box:[l,t,r,b]})=>x>=l&&x<=r&&y>=t&&y<=b);
        this.onPoint(hit?.id);
      }
      down=null;
    };
    this.lines.onpointercancel=e=>{points.delete(e.pointerId);down=null;};
  }
}
