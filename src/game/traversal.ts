import { Vector3, MathUtils } from 'three/webgpu';
import { planAction, type Request, type attachStride } from '../vendor/stride/StrideCore.js';
import type { Physics } from './physics';
import type { Input } from './player';

type Motion=Awaited<ReturnType<typeof attachStride>>;
const clamp=MathUtils.clamp;
const upright=new Vector3(0,1,0);

// The shadow actor moves along local +Z. Transform its trajectory back to the
// validated world-space approach, without changing any rig or bind matrices.
export class Traversal {
  private origin=new Vector3();
  private start=new Vector3();
  private end=new Vector3();
  private heading=0;
  private lift=0;
  private duration=0;
  private elapsed=0;
  private pending=0;
  private turn=0;
  yaw=0;
  kind='';
  take='';
  sampled=false;
  get handsBusy(){return this.kind==='vault'||this.kind==='climb'}
  constructor(private hero:Motion){}
  reset(){
    this.hero.teleport([0,0,0],0);
    this.kind=''; this.pending=0; this.sampled=false;
  }

  private begin(physics:Physics,requests:Request[],rise:number) {
    const hero=this.hero, actor=hero.actor;
    for(const request of requests) {
      const plan=planAction(actor,request);
      if(!plan.ok)continue;
      const delta=new Vector3().copy(plan.landing).sub(actor.position).applyAxisAngle(upright,this.heading+Math.PI);
      const land=this.end.copy(this.start).add(delta);
      const floor=physics.support(land.x,this.start.y+1.85,land.z);
      if(!floor || Math.abs(floor.y-this.start.y-rise)>.155)continue;
      land.y=floor.y;
      if(!physics.room(land.x,land.y,land.z)) continue;
      // Sweep the full width for overhead obstructions, intervening walls,
      // and missing support at the far edge. The planned obstacle is allowed.
      let clear=true;
      const steps=Math.ceil(delta.length()/.15);
      for(let i=1;i<steps;i++){
        const t=i/steps, x=this.start.x+t*delta.x,z=this.start.z+t*delta.z;
        const ceiling=Math.max(this.start.y,land.y,this.start.y+plan.height);
        const under=physics.support(x,this.start.y+1.85,z);
        if(!under || under.y>ceiling+.09 || !physics.room(x,ceiling+.065,z)){
          clear=false; break;
        }
      }
      if(!clear || !hero.perform(request)) continue;
      this.take=request.take??plan.kind;
      this.kind=plan.kind;this.duration=plan.duration;this.elapsed=0;
      this.turn=plan.angle;this.lift=land.y-this.start.y-delta.y;
      this.pending=0;
      return true;
    }
    return false;
  }

  // A tap in the open remains a jump. Near a face, buffer the approach.
  probe(physics:Physics,pos:Vector3,yaw:number,input:Input,forward:boolean,run:boolean,jump:boolean,dt:number){
    this.pending=Math.max(0,this.pending-dt);
    const deliberate=input.has('KeyG');
    const lowWalk=deliberate && input.has('KeyC') && input.took('KeyC');
    const pressed=jump||input.has('Space')||this.pending>0;
    const left=input.took('KeyZ'),right=input.took('KeyX'),reverse=input.took('KeyB');
    if(!lowWalk&&!forward&&!pressed&&!left&&!right&&!reverse)return false;
    this.start.copy(pos);this.heading=this.yaw=yaw;
    this.origin.copy(this.hero.actor.position);
    if(lowWalk)return this.begin(physics,[{take:'crouch'}],0);
    if(left||right||reverse){
      const side=right?'right':'left';
      const shift=input.has('ShiftLeft','ShiftRight');
      if(deliberate){
        const slow=reverse?(shift?'backstep':'reverse'):(shift?'sidestep':'turn');
        return this.begin(physics,[{take:slow,side}],0);
      }
      const take=reverse?(shift?'retreat':'pivot180'):(shift?'shuffle':'pivot');
      return this.begin(physics,[{take,side}],0);
    }
    const dx=-Math.sin(yaw),dz=-Math.cos(yaw);
    const at=(d:number,s=0)=>physics.support(pos.x+dx*d-dz*s,pos.y+1.85,pos.z+dz*d+dx*s);
    const base=at(0);
    if(!base || Math.abs(base.y-pos.y)>.12)return false;
    const threshold=deliberate ? .095 : .225;
    const reach=pressed?1.86:run?1.34:.86;
    let d=.08,top=base;
    for(;d<=reach;d+=.08){
      const h=at(d);
      if(!h)return false;
      top=h;
      if(Math.abs(h.y-base.y)>threshold)break;
    }
    if(d>reach)return false;
    const rise=top.y-base.y,h=Math.abs(rise);
    if(h>1.77 || (rise>0?!top.box:!base.box))return false;
    for(let i=0;i<4;i++){
      const test=d-.04/(1<<i);
      if(Math.abs((at(test)?.y??base.y)-base.y)>threshold)d=test;
    }
    for(const s of [-.25,.25]){
      if(Math.abs((at(d+.08,s)?.y??Infinity)-top.y)>.085)return false;
    }
    const wantsHands=rise>.52;
    if(wantsHands&&!pressed)return false;
    const options:Request[]=[];
    let landing=rise;
    if(deliberate && h<.18 && d<.82){
      options.push({take:rise>0?'curbUp':'curbDown',distance:d});
    }
    if(rise>0){
      let depth=.05;
      while(depth<.66 && Math.abs((at(d+depth)?.y??Infinity)-top.y)<.09)depth+=.04;
      if(depth<.66 && h>.54){
        if(d>1.58){
          if(jump&&forward)this.pending=.5;
          return false;
        }
        if(h>1.08)return false;
        const width=depth-.02;
        landing=0;
        if(deliberate&&d>=1.36)options.push({take:'vault',distance:d});
        if(d>=1.14)options.push({take:run?'speedVault':'frontVault',distance:d,...(run?{depth:width}:{})});
        options.push({kind:'vault',distance:clamp(d,.65,1.22),depth:clamp(width,.11,.51),height:clamp(h,.63,.97)});
      } else if(wantsHands){
        if(d<1.24){
          if(h<.78&&deliberate)options.push({take:'stepUp',distance:d});
          if(h>1.14)options.push({take:'highClimb',distance:d});
          if(h<.84)options.push({take:'climb',distance:d});
          options.push({take:'mantle',distance:d,closeFace:true});
          if(d<.8&&h<1.13) options.push({kind:'climb',distance:clamp(d,.495,.76),height:clamp(h,.54,1.11)});
        }
      } else if(d<=(run?1.3:.73)){
        options.push({take:run?'runUp':'walkUp',distance:d});
        if(d<.72) options.push({kind:'stepUp',distance:clamp(d,.36,.70),height:h});
      }
    } else {
      const step=h<.53;
      if(d<=(run?1.05:.54)){
        if(deliberate && h>=.36 && h<=.69)options.push({take:step?'stepDown':'drop',distance:d});
        options.push({take:step?(run?'runDown':'walkDown'):(run?'runningDrop':'walkOff'),distance:d});
        if(d<.57)options.push({kind:step?'stepDown':'drop',distance:clamp(d,.25,step ? .45 : .58),height:Math.min(h,1.21)});
      }
    }
    if(this.begin(physics,options,landing))return true;
    if(jump&&forward&&wantsHands&&d>1.1)this.pending=.55;
    return false;
  }
  get buffered(){return this.pending>0}
  advance(dt:number,pos:Vector3,physics:Physics){
    this.sampled=true;
    const hero=this.hero;
    const n=Math.ceil(dt*60);
    for(let i=0;i<n && hero.action;i++)hero.update(dt/n,{});
    this.elapsed+=dt;
    const t=clamp(this.elapsed/this.duration,0,1);
    pos.copy(hero.actor.position).sub(this.origin).applyAxisAngle(upright,this.heading+Math.PI).add(this.start);
    pos.y+=this.lift*t*t*(3-2*t);
    this.yaw=this.heading+hero.actor.facing;
    if(!hero.action){
      pos.copy(this.end);this.yaw=this.heading+this.turn;
      if(this.turn)hero.teleport([0,0,0],0);
      this.kind='';this.take='';
    }
    physics.place(pos.x,pos.y,pos.z);
  }
}
