import {Vector3,Quaternion,Group,Object3D} from 'three/webgpu';
import {height,waterHeight,trailDistance,streamDistance} from '../world/layout';
import {relays,type RelayKey} from './checkpoint';
import type {World} from './game';

type Goal=RelayKey|'porch'|'wander';
export type Journal={talks:number,checks:Partial<Record<RelayKey,number>>,last?:RelayKey};
type Node={p:Vector3,g:number,f:number,prev?:Node};

// Static clearance is shared across trips. The bridge is narrower than the grid.
class Trails {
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
 private phase=0;
 private stride=0;
 private gesture=0;
 private joints=new Map<string,{joint:Object3D,rest:Quaternion}>();
 private home:Vector3;
 constructor(private w:World,private root:Group,private states:Record<RelayKey,number>){
  this.trails=new Trails(w);this.home=root.position.clone();
  for(const side of ['L','R'])for(const bone of ['Thigh','Calf','Foot','UpperArm','Forearm']){
   const name=side+'_'+bone,joint=root.getObjectByName('Bip01_'+name);
   if(joint)this.joints.set(name,{joint,rest:joint.quaternion.clone()});
  }
 }
 reset(data?:Journal){
  this.memory=data?.talks&&data.checks?data:{talks:0,checks:{}};
  this.report=undefined;this.goal=this.plan=undefined;this.path=[];this.wait=this.greeting=this.shelter=this.stride=this.gesture=0;
  this.near=true;this.roam=false;this.root.position.copy(this.home);this.root.rotation.y=-1.5;
  this.w.physics.moveRanger(this.home);this.pose();
 }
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
 tick(dt:number,d:number,talking:boolean){
  const p=this.root.position,player=this.w.player.eye;
  let speed=0,yaw=this.root.rotation.y,signal=false;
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
    const look=dist<.45&&this.path.length>1?this.path[1]:next;
    yaw=Math.atan2(look.x-p.x,look.z-p.z);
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
     speed=1.55*Math.max(0,Math.cos(yaw-this.root.rotation.y));
     const step=Math.min(dist,speed*dt);
     p.lerp(next,dist?step/dist:1);this.phase+=step*4.55;
     this.w.physics.moveRanger(p);
     if(dist<=step+.001){
      this.path.shift();
      if(!this.path.length)this.wait=this.goal==='porch'?.25:4.5;
      else if((this.nextBreak-=1)<=0){this.nextBreak=20+Math.random()*24;this.wait=1+Math.random()*2}
     }
    }
   }else this.choose();
  }
  const delta=yaw-this.root.rotation.y;
  this.root.rotation.y+=Math.atan2(Math.sin(delta),Math.cos(delta))*(1-Math.exp(-dt*7));
  this.stride+=(speed/1.55-this.stride)*(1-Math.exp(-dt*10));
  this.gesture+=(Number(signal)-this.gesture)*(1-Math.exp(-dt*5));
  return this.wait>0&&!signal&&!talking;
 }
 pose(){
  const axis=new Vector3(Math.cos(this.root.rotation.y),0,-Math.sin(this.root.rotation.y));
  for(const [name,{joint,rest}] of this.joints){
   const left=name[0]==='L',phase=this.phase+(left?0:Math.PI);
   const swing=Math.sin(phase)*this.stride,bend=Math.max(0,Math.cos(phase))**2*this.stride;
   const angle=({Thigh:-.41*swing-.23*bend,Calf:.62*bend,Foot:-.26*bend+.18*swing,
    UpperArm:.28*swing-(left?0:.65*this.gesture),Forearm:-.14*this.stride-(left?0:1.3*this.gesture)}[name.slice(2)]??0);
   const local=axis.clone().applyQuaternion(joint.parent!.getWorldQuaternion(new Quaternion()).invert());
   joint.quaternion.setFromAxisAngle(local,angle).multiply(rest);
  }
 }
}
