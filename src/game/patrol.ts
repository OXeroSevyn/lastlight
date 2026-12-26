import {Vector3,Quaternion,Group,Object3D} from 'three/webgpu';
import {height,waterHeight,trailDistance,streamDistance} from '../world/layout';
import {relays,type RelayKey} from './checkpoint';
import type {World} from './game';

/** Dev's walk, in metres a second. */
const PACE=1.45;

type Goal=RelayKey|'porch'|'wander';
export type Journal={talks:number,checks:Partial<Record<RelayKey,number>>,last?:RelayKey};
type Node={p:Vector3,g:number,f:number,prev?:Node};

// Static clearance is shared across trips. The bridge is narrower than the grid.
export class Trails {
 private cache=new Map<number,Vector3|null>();
 constructor(private w:World){}
 cell(x:number,z:number){
  const id=x*1000+z;
  if(!this.cache.has(id)){
   const y=height(x,z);
   const safe=Math.abs(x)<105&&Math.abs(z)<110&&streamDistance(x,z)>2&&y>waterHeight(x,z)+.08&&
    this.w.physics.rangerClear(x,y,z);
   this.cache.set(id,safe?new Vector3(x,y,z):null);
  }
  return this.cache.get(id);
 }
 *route(from:Vector3,to:Vector3,range:number,avoid?:Vector3):Generator<void,Vector3[]>{
  const start={p:new Vector3(Math.round(from.x),from.y,Math.round(from.z)),g:0,f:0};
  const queue:Node[]=[start],best=new Map<number,number>();
  let count=0;
  while(queue.length&&count<26000){
   if(++count%180===0)yield;
   const n=queue.pop()!,{x,z,y}=n.p;
   if(n.g>(best.get(x*1000+z)??0))continue;
   if(Math.hypot(x-to.x,z-to.z)<=range){
    const path:Vector3[]=[];
    for(let a:Node|undefined=n;a?.prev;a=a.prev)path.push(a.p);
    return path.reverse();
   }
   const visit=(p:Vector3,bridge=false)=>{
    if(avoid&&Math.hypot(p.x-avoid.x,p.z-avoid.z)<1.22)return;
    if(!bridge&&Math.abs(p.y-y)>.65)return;
    const id=p.x*1000+p.z;
    const g=n.g+n.p.distanceTo(p)*(bridge?1:1+Math.min(2,.42*trailDistance(p.x,p.z)));
    if(g>=(best.get(id)??Infinity))return;
    best.set(id,g);
    const f=g+1.22*p.distanceTo(to);
    let lo=0,hi=queue.length;
    while(lo<hi){const m=(lo+hi)>>1;if(queue[m].f>f)lo=m+1;else hi=m}
    queue.splice(lo,0,{p,g,f,prev:n});
   };
   if((x===-39&&z===-6)||(x===-51&&z===-12)){
    const b=this.cell(-90-x,-18-z);if(b)visit(b,true);
   }
   for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
    if(!i&&!j)continue;
    const p=this.cell(x+i,z+j);
    if(p&&(!i||!j||this.cell(x+i,z)&&this.cell(x,z+j)))visit(p);
   }
  }
  return [];
 }
}

export class Patrol {
 memory:Journal={talks:0,checks:{}};
 report?:number;
 get checking(){return this.gesture>.45}
 private trails:Trails;
 private path:Vector3[]=[];
 private plan?:Generator<void,Vector3[]>;
 goal?:Goal|'leave';
 private wait=0;
 private greeting=0;
 private near=true;
 private nextBreak=14;
 private shelter=0;
 private roam=false;
 private gesture=0;
 /** What the legs should do: the way he wants to face, and how fast he goes. */
 readonly wish={yaw:-1.5,pace:0};
 /** How fast the legs are really carrying him. */
 carried=0;
 private closed=false;
 private toward?:Vector3;
 private start=new Vector3();
 private arm:Object3D[]=[];
 private fingers:{joint:Object3D,rest:Quaternion,curl:number,thumb:boolean}[]=[];
 private home:Vector3;
 constructor(private w:World,private root:Group,private states:Record<RelayKey,number>){
  this.trails=new Trails(w);this.home=root.position.clone();
  for(const bone of ['UpperArm','Forearm','Hand'])this.arm.push(root.getObjectByName('Bip01_R_'+bone)!);
  for(const digit of [0,1,2,3,4])['','1','2'].forEach((part,i)=>{
   const joint=root.getObjectByName('Bip01_R_Finger'+digit+part)!;
   this.fingers.push({joint,rest:joint.quaternion.clone(),curl:(digit?[1.15,1.25,.6]:[.1,.35,.3])[i],thumb:!digit&&!i});
  });
 }
 reset(data?:Journal){
  this.memory=data?.talks&&data.checks?data:{talks:0,checks:{}};
  this.report=undefined;this.goal=this.plan=undefined;this.path=[];this.wait=this.greeting=this.shelter=this.wish.pace=this.gesture=0;
  this.near=true;this.roam=false;this.root.position.copy(this.home);this.root.rotation.y=-1.5;
  this.w.physics.moveRanger(this.home);this.wish.yaw=-1.5;
 }
 /** Forgets where he was going, wherever he stands now. */
 release(){this.goal=this.plan=this.toward=undefined;this.path=[];this.wait=this.greeting=this.wish.pace=this.gesture=0;}
 private choose(){
  const p=this.root.position;
  const {checks,last}=this.memory;
  if(p.z<4&&Math.abs(p.x)<.5&&p.z>3){
   this.goal='leave';
   this.path=[new Vector3(1.2,p.y,3.6),new Vector3(1.2,p.y,4.65),new Vector3(1.2,p.y-.28,5.45),new Vector3(1,height(1,6),6)];
  }else if(this.w.atmosphere.storm>.78&&this.shelter<=0){
   this.goal='porch';this.plan=this.trails.route(p,new Vector3(1,this.home.y,6),.1);
  }else if(this.roam){
   this.roam=false;this.goal='wander';
   const spots=[[9,13],[-13,9],[23,44],[-8,-26],[48,-88],[-60,-5],[74,12]];
   const [x,z]=spots[Math.floor(Math.random()*spots.length)];
   this.plan=this.trails.route(p,new Vector3(x,height(x,z),z),2);
  }else{
   const score=(k:RelayKey)=>(checks[k]===undefined?1000:0)+(checks[k]!==this.states[k]?120:0)
    +(this.states[k]===0?25:0)-(last===k?300:0)-p.distanceTo(this.w.sites[k].base)*.45+Math.random()*85;
   const k=relays.map(k=>({k,s:score(k)})).sort((a,b)=>b.s-a.s)[0].k;
   this.goal=k;
   const {work,base}=this.w.sites[k];
   this.plan=this.trails.route(p,work.clone().lerp(base,-1.55),1.06);
  }
 }
 private finish(){
  const k=this.goal;
  if(k==='leave'){this.wait=0}
  else if(k==='porch'){this.shelter=260;this.wait=16}
  else if(k&&k!=='wander'){
   const m=this.memory,v=this.states[k];
   if(m.checks[k]!==v){
    const msg=v===2?'Signal steady. Tune in here.':v===1?'Part fitted. Still offline.':
     {A:'Blown fuse. Spare in the tool shed.',B:'Dry tank. Fuel at the old camp.',C:'Cut cable. Check the north cache.'}[k];
    this.w.ui.caption('Dev · Radio / Relay '+k,msg,5);
    this.report=v===2?7:v===1?6:3+'ABC'.indexOf(k);
   }
   m.last=k;m.checks[k]=v;
   this.roam=relays.every(r=>m.checks[r]!==undefined);
   this.wait=2;
  }else this.wait=4;
  this.goal=undefined;
 }
 /** The stretch he is on: what is left of it, and a point a little ahead on the line to steer by. */
 private leg(){
  const p=this.root.position,next=this.path[0];
  if(next!==this.toward){this.toward=next;this.start.copy(p)}
  const dx=next.x-this.start.x,dz=next.z-this.start.z,length=Math.hypot(dx,dz)||.001;
  const along=((p.x-this.start.x)*dx+(p.z-this.start.z)*dz)/length;
  const t=Math.min(1,Math.max(along,0)/length),a=Math.min(length+.3,along+.8)/length;
  return {left:length-along,y:this.start.y+(next.y-this.start.y)*t,
   yaw:Math.atan2(this.start.x+dx*a-p.x,this.start.z+dz*a-p.z)};
 }
 /** Moves him by the step his legs have just taken. The path only steers. */
 follow(x:number,z:number){
  if(!this.path.length)return;
  const p=this.root.position,e=this.w.player.eye;
  const now=Math.hypot(p.x-e.x,p.z-e.z),then=Math.hypot(p.x+x-e.x,p.z+z-e.z);
  if(then<.75&&then<now&&Math.abs(e.y-p.y)<2.5)return;
  p.x+=x;p.z+=z;p.y=this.leg().y;
  this.w.physics.moveRanger(p);
 }
 tick(dt:number,d:number,talking:boolean){
  const p=this.root.position,player=this.w.player.eye;
  let pace=0,yaw=this.root.rotation.y,signal=false;
  if(d>4)this.near=false;
  if(d<2.7&&!this.near){this.greeting=3;this.near=true}
  if(talking||!this.memory.talks||this.greeting>0){
   if(d<5||talking)yaw=Math.atan2(player.x-p.x,player.z-p.z);
   this.greeting=Math.max(0,this.greeting-dt);
  }else{
   this.shelter-=dt;
   if(this.wait>0){
    this.wait-=dt;
    if(this.goal&&this.goal!=='leave'&&this.goal!=='porch'&&this.goal!=='wander'&&!this.path.length){
     const target=this.w.sites[this.goal].work;
     yaw=Math.atan2(target.x-p.x,target.z-p.z);signal=true;
    }
    if(this.wait<=0&&this.goal&&!this.path.length)this.finish();
   }else if(this.plan){
    const r=this.plan.next();
    if(r.done){
     this.path=r.value;this.plan=undefined;
     if(this.goal==='porch'&&(this.path.length||Math.hypot(p.x-1,p.z-6)<1)){
      const h=this.w.cabin.floor-.032;
      this.path.push(new Vector3(1.2,h-.28,5.45),new Vector3(1.2,h,4.65),new Vector3(1.2,h,3.6),new Vector3(0,h,3.6));
     }
     if(!this.path.length){this.goal=undefined;this.wait=1}
    }
   }else if(this.path.length){
    const next=this.path[0],dist=p.distanceTo(next);
    const {left,yaw:ahead}=this.leg(),last=this.path.length===1;
    yaw=ahead;
    const dx=next.x-p.x,dz=next.z-p.z;
    const along=Math.min(1,((player.x-p.x)*dx+(player.z-p.z)*dz)/(dx*dx+dz*dz||1));
    const blocked=d<1.2&&along>0&&Math.hypot(player.x-p.x-along*dx,player.z-p.z-along*dz)<.68;
    if(blocked&&this.goal!=='leave'&&this.goal!=='porch'){
     const end=this.path.findIndex(q=>Math.hypot(q.x-player.x,q.z-player.z)>3);
     if(end>=0&&end<=7&&dist<2){
      const detour=this.trails.route(p,this.path[end],.1,player);
      const result=detour.next();
      if(result.done&&result.value.length)this.path.splice(0,end+1,...result.value);
      else this.wait=.6;
     }
    }else if(!blocked){
     // Begin to stop a step early, and let that step finish
     pace=last&&left<.4?0:PACE;
     if(last?left<.4&&this.carried<.06:left<.25){
      this.path.shift();
      if(!this.path.length)this.wait=this.goal==='porch'?.25:4.5;
      else if((this.nextBreak-=1)<=0){this.nextBreak=20+Math.random()*24;this.wait=1+Math.random()*2}
     }
    }
   }else this.choose();
  }
  this.wish.yaw=yaw;this.wish.pace=pace;
  this.gesture+=(Number(signal)-this.gesture)*(1-Math.exp(-dt*5));
  return this.wait>0&&!signal&&!talking;
 }
 /** Brings the radio up under his chin and closes the hand round it, on top of however he is standing. */
 pose(){
  const g=this.gesture;
  if(g<.004){
   if(this.closed)for(const {joint,rest} of this.fingers)joint.quaternion.copy(rest);
   this.closed=false;return;
  }
  this.closed=true;
  const [upper,fore,hand]=this.arm,y=this.root.rotation.y;
  const side=new Vector3(Math.cos(y),0,-Math.sin(y)),ahead=new Vector3(Math.sin(y),0,Math.cos(y)),up=new Vector3(0,1,0);
  bend(upper,side,-.6*g);bend(upper,ahead,.15*g);
  bend(fore,side,-1.55*g);bend(fore,up,1.05*g);
  // In the hand X runs down the fingers, Y out of the palm, Z towards the thumb
  const q=hand.getWorldQuaternion(new Quaternion());
  bend(hand,new Vector3(0,1,0).applyQuaternion(q),.55*g);
  hand.getWorldQuaternion(q);
  const x=new Vector3(1,0,0).applyQuaternion(q),z=new Vector3(0,0,1).applyQuaternion(q);
  for(const {joint,rest,curl,thumb} of this.fingers){
   joint.quaternion.copy(rest);
   joint.updateWorldMatrix(false,true);
   bend(joint,thumb?x:z,curl*g);
  }
 }
}
/** Turns a joint about an axis given in the world. */
function bend(joint:Object3D,axis:Vector3,angle:number){
 const local=axis.clone().applyQuaternion(joint.parent!.getWorldQuaternion(new Quaternion()).invert());
 joint.quaternion.premultiply(new Quaternion().setFromAxisAngle(local,angle));
 joint.updateWorldMatrix(false,true);
}
