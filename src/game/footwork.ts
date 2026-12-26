import { Bone, Group, MathUtils, Quaternion, Vector3 } from 'three/webgpu';
import { backward, lateral, pivot } from './gaits';
import type { Player } from './player';

const {clamp,damp,smoothstep}=MathUtils;
const up=new Vector3(0,1,0), right=new Vector3(1,0,0), forward=new Vector3(0,0,1);
const a=new Vector3(), b=new Vector3(), c=new Vector3(), q=new Quaternion(), inverse=new Quaternion();
const unit=(x:number)=>clamp(x,0,1);
const wrap=(x:number)=>Math.atan2(Math.sin(x),Math.cos(x));
const wave=(u:number)=>u-smoothstep(u,0,.45)+.275;
const arc=(u:number)=>Math.sin(Math.PI*unit(u/.45))**2;

// Work in character space before the camera or shoulder transform is applied.
// A rotation in character space must be conjugated into the parent's frame.
function rotate(j:Bone,delta:Quaternion){
  j.parent!.getWorldQuaternion(inverse);
  delta.multiply(inverse).premultiply(inverse.invert());
  j.quaternion.premultiply(delta).normalize();
}
function aim(j:Bone,child:Bone,goal:Vector3){
  j.getWorldPosition(a);
  child.getWorldPosition(b).sub(a).normalize();
  c.subVectors(goal,a).normalize();
  rotate(j,q.setFromUnitVectors(b,c));
}

class Leg {
  readonly thigh:Bone;
  readonly shin:Bone;
  readonly boot:Bone;
  readonly neutral=new Quaternion();
  readonly target=new Vector3();
  readonly orientation=new Quaternion();
  readonly plant=new Vector3();
  private locked=false;
  private lockYaw=0;
  private weight=0;
  private floor=0;
  private slope=0;
  private roll=0;
  private pole=new Vector3();
  private axis=new Vector3();
  private knee=new Vector3();
  private joint=new Vector3();
  private ankle=new Vector3();
  constructor(bone:(key:string)=>Bone,readonly sign:number){
    const side=sign>0?'Left':'Right';
    this.thigh=bone(side+'UpLeg');
    this.shin=bone(side+'Leg');
    this.boot=bone(side+'Foot');
    this.boot.getWorldQuaternion(this.neutral);
  }
  release(){this.locked=false;this.floor=this.slope=this.roll=this.weight=0}

  prepare(dt:number,p:Player,pose:number[],amount:number,turn:number){
    const i=this.sign>0?5:10;
    this.weight=amount;
    this.boot.getWorldPosition(this.target);
    this.boot.getWorldQuaternion(this.orientation);
    const pitch=pose[i+3], heading=pose[i+4];
    const lift=Math.max(pose[i+1],pitch*.105,0);
    this.target.lerp(a.set(pose[i],.119+lift,pose[i+2]),amount);
    q.setFromAxisAngle(up,heading).multiply(inverse.setFromAxisAngle(right,pitch)).multiply(this.neutral);
    this.orientation.slerp(q,amount);
    const yaw=p.bodyYaw+Math.PI;
    const point=a.copy(this.target).applyAxisAngle(up,yaw).add(p.feet);
    // Pin the supporting foot through the weight transfer. Release it on
    // toe-off, on a sudden change of direction, or at the reach limit.
    const h=this.target.y-.119;
    const contact=1-smoothstep(h,.005,.043);
    const drift=Math.hypot(point.x-this.plant.x,point.z-this.plant.z);
    const limit=turn>.15?.19:.14;
    if(h>.036 || drift>limit || p.speed>2.8)this.locked=false;
    if(!this.locked && h<.009 && p.speed<=2.8){
      this.plant.copy(point); this.locked=true;
      this.lockYaw=yaw+heading;
    }
    if(this.locked){
      const pin=contact*(1-smoothstep(drift,limit*.62,limit));
      const hold=clamp(wrap(this.lockYaw-yaw-heading),-.42,.42);
      this.orientation.premultiply(q.setFromAxisAngle(up,hold*pin*turn));
      point.x+=(this.plant.x-point.x)*pin;
      point.z+=(this.plant.z-point.z)*pin;
      const y=this.target.y;
      this.target.copy(point).sub(p.feet).applyAxisAngle(up,-yaw);
      this.target.y=y;
    }
    // Sample the toe as well as the heel on uneven terrain, without bridging steps.
    const hit=p.support(point.x,point.z);
    if(hit && !hit.box && contact>.25){
      const toe=p.support(point.x+.16*Math.sin(yaw+heading),point.z+.16*Math.cos(yaw+heading));
      if(toe && !toe.box && Math.abs(toe.y-hit.y)<.085){
        hit.y+=(toe.y-hit.y)*.35;
        hit.normal.x=(hit.normal.x+toe.normal.x)*.5;
        hit.normal.z=(hit.normal.z+toe.normal.z)*.5;
      }
    }
    const ground=hit && Math.abs(hit.y-p.feet.y)<.32 ? hit : null;
    const diff=ground?clamp(ground.y-p.feet.y,-.22,.24):0;
    this.floor=damp(this.floor,diff,30,dt);
    const n=b.set(ground?.normal.x??0,ground?.normal.y??1,ground?.normal.z??0).applyAxisAngle(up,-yaw);
    this.slope=damp(this.slope,clamp(Math.atan2(n.z,n.y),-.36,.36)*contact,19,dt);
    this.roll=damp(this.roll,clamp(-Math.atan2(n.x,n.y),-.27,.27)*contact,19,dt);
    this.orientation.premultiply(q.setFromAxisAngle(right,this.slope))
      .premultiply(q.setFromAxisAngle(forward,this.roll));
    this.target.y+=this.floor;
    // Lower the pelvis slightly when a downhill plant would overextend the knee.
    this.thigh.getWorldPosition(this.joint);
    return Math.min(0,this.shin.position.length()+this.boot.position.length()-.004-this.joint.distanceTo(this.target));
  }

  solve(){
    const hip=this.thigh.getWorldPosition(this.joint);
    const upper=this.shin.position.length(), lower=this.boot.position.length();
    const axis=this.axis.subVectors(this.target,hip);
    const reach=upper+lower;
    const soft=reach-.028;
    const length=axis.length();
    const d=length>soft ? soft+.026*(1-Math.exp(-(length-soft)/.026))
      : Math.max(length,Math.abs(upper-lower)+.002);
    axis.normalize();
    const along=(upper*upper+d*d-lower*lower)/(2*d);
    this.shin.getWorldPosition(this.knee);
    const pole=this.pole.subVectors(this.knee,hip);
    pole.addScaledVector(axis,-pole.dot(axis));
    // Keep the knee facing out when a nearly straight leg has no stable pole.
    const stability=smoothstep(pole.z,.005,.095)*(1-this.weight);
    pole.normalize().lerp(a.set(.14*this.sign,0,1),1-stability);
    pole.addScaledVector(axis,-pole.dot(axis)).normalize();
    this.knee.copy(hip).addScaledVector(axis,along)
      .addScaledVector(pole,Math.sqrt(Math.max(0,upper*upper-along*along)));
    this.ankle.copy(hip).addScaledVector(axis,d);
    aim(this.thigh,this.shin,this.knee);
    aim(this.shin,this.boot,this.ankle);
    this.shin.getWorldQuaternion(q);
    this.boot.quaternion.copy(q.invert()).multiply(this.orientation).normalize();
  }
}

export class Footwork {
  private readonly legs:Leg[];
  private readonly hips:Bone;
  private readonly chest:Bone;
  private readonly spine:Bone;
  private readonly neck:Bone;
  private readonly clavicles:Bone[];
  private readonly elbows:Bone[];
  private readonly travel=[0,0];
  private chestTurn=0;
  private shift=0;
  private settle=0;
  private readonly head:Bone;
  private readonly arms:Bone[];
  private readonly pose=Array<number>(15).fill(0);
  private weights=[0,0,0,0,0];
  private phase=0;
  private pivotPhase=0;
  private time=0;
  private lower=0;
  private look=0;
  private lean=0;
  private lastSpeed=0;
  private last=new Vector3();
  constructor(body:Group){
    const bone=(name:string)=>body.getObjectByName(name) as Bone;
    this.legs=[new Leg(bone,1),new Leg(bone,-1)];
    this.hips=bone('Hips');this.chest=bone('Spine2');this.head=bone('Head');
    this.arms=[bone('LeftArm'),bone('RightArm')];
    this.spine=bone('Spine1');this.neck=bone('Neck');
    this.clavicles=[bone('LeftShoulder'),bone('RightShoulder')];
    this.elbows=[bone('LeftForeArm'),bone('RightForeArm')];
  }
  private add(curve:number[][],phase:number,weight:number,mirror:boolean){
    if(!weight)return;
    const t=phase*curve.length,i=Math.floor(t),f=t-i;
    const x=curve[i],y=curve[(i+1)%curve.length];
    for(let j=0;j<15;j++){
      const k=mirror && j>=5?(j<10?j+5:j-5):j;
      const flip=mirror && (j===0||j===2||j===3||j===4||j===5||j===9||j===10||j===14);
      this.pose[j]+=(x[k]+(y[k]-x[k])*f)*weight*(flip?-1:1);
    }
  }
  update(dt:number,p:Player,busy:boolean){
    dt=Math.min(.08,dt);
    this.time+=dt;
    const dx=this.last.x-p.feet.x,dz=this.last.z-p.feet.z;
    const travel=Math.hypot(dx,dz);
    this.last.copy(p.feet);
    if(busy || !p.grounded || travel>.7){
      this.legs.forEach(l=>l.release());
      this.weights.fill(0);this.phase=this.pivotPhase=this.lower=this.lean=0;
      this.settle=this.shift=this.chestTurn=0;this.travel.fill(0);
      this.lastSpeed=p.speed;return;
    }
    const moving=smoothstep(p.speed,.02,.48);
    const sum=Math.abs(p.forward)+Math.abs(p.strafe)||1;
    const side=-p.strafe/sum*moving, back=Math.max(0,-p.forward/sum)*moving;
    const pivoting=(1-moving)*smoothstep(Math.abs(p.turnRate),.12,1.25);
    const turn=pivoting*Math.sign(p.turnRate);
    const goals=[back,side,-side,turn,-turn];
    let amount=0;
    for(let i=0;i<5;i++){
      const w=damp(this.weights[i],Math.max(0,goals[i]),15,dt);
      this.weights[i]=w<.0005?0:w;amount+=this.weights[i];
    }
    const [rev,left,rgt,ccw,cw]=this.weights;
    const lateralWeight=left+rgt, pivotWeight=ccw+cw;
    const scale=p.crouched ? .73 : 1+.28*smoothstep(p.speed,1.55,2.55);
    if(rev+lateralWeight>.012){
      const stride=scale*(1.06*rev+.70*lateralWeight)/(rev+lateralWeight);
      this.phase=(this.phase+Math.min(travel/stride,dt*2.65))%1;
    }else this.phase=0;
    if(pivotWeight>.01)this.pivotPhase=(this.pivotPhase+dt*clamp(Math.abs(p.turnRate)/1.48,.65,2.2))%1;
    else this.pivotPhase=0;
    this.pose.fill(0);
    if(amount>0){
      this.add(backward,this.phase,rev/amount,false);
      this.add(lateral,this.phase,left/amount,false);
      this.add(lateral,this.phase,rgt/amount,true);
      this.add(pivot,this.pivotPhase,ccw/amount,false);
      this.add(pivot,this.pivotPhase,cw/amount,true);
      // Fit the planted interval to actual distance, retaining the capture's
      // swing, toe roll and weight transfer. Phase zero here is toe-off.
      for(const sign of [1,-1]){
        const k=sign>0?5:10;
        const reverse=(this.phase+(sign>0?.59:.09))%1;
        const x=this.pose[k],z=this.pose[k+2];
        let lift=.066*arc(reverse)*rev;
        this.pose[k+2]+=(1.06*scale*wave(reverse)-.033-z)*(1-.3*arc(reverse))*rev/amount;
        for(const direction of [1,-1]){
          const sideWeight=direction>0?left:rgt, turnWeight=direction>0?ccw:cw;
          const lateralPhase=(this.phase+(direction===sign ? .035 : .535))%1;
          const turning=(this.pivotPhase+(direction===sign ? .98 : .48))%1;
          const sideX=sign*.231*scale-direction*.70*scale*wave(lateralPhase);
          this.pose[k]+=(sideX-x)*(1-.3*arc(lateralPhase))*sideWeight/amount;
          const angle=wave(turning)*1.48*direction;
          this.pose[k+2]+=turnWeight/amount*(-.032+sign*.145*Math.sin(angle)-z)*.88;
          lift+=.056*arc(lateralPhase)*sideWeight+.045*arc(turning)*turnWeight;
        }
        this.pose[k+1]=this.pose[k+1]*.28+lift*.72/amount;
      }
    }
    const [sway,rise,twist,counter,swing]=this.pose;
    const breath=Math.sin(this.time*1.68+.16*Math.sin(this.time*.8));
    const idle=(1-moving)*(1-pivotWeight);
    const accel=clamp((p.speed-this.lastSpeed)/Math.max(dt,.001),-6,6);
    this.lastSpeed=p.speed;
    this.lean=damp(this.lean,accel*.011*(p.backwards?-1:1),8,dt);
    this.look=damp(this.look,clamp(wrap(p.yaw-p.bodyYaw)+p.turnRate*.048,-.65,.65),12,dt);
    this.hips.position.x+=sway*amount*.7+idle*Math.sin(this.time*.91)*.009;
    const upright=smoothstep(this.hips.position.y,.81,1.02);
    this.hips.position.y+=(1.039+rise-this.hips.position.y)*amount*upright;
    this.hips.position.y+=breath*.002*(1+p.exertion);
    rotate(this.hips,q.setFromAxisAngle(up,twist*amount));
    // The gaze leads a turn. Spread the follow-through over the spine and
    // neck so the entire jacket doesn't rotate as a single rigid piece.
    this.settle=damp(this.settle,1,10,dt);
    this.chestTurn=damp(this.chestTurn,counter*amount*.76+this.look*.41,10,dt);
    const load=clamp(this.hips.position.x*1.05,-.05,.05);
    this.shift=damp(this.shift,load+idle*.016*Math.sin(this.time*.91-.55)
      -clamp(p.turnRate*p.speed*.007,-.076,.076),11,dt);
    const tremor=p.cold*p.cold*Math.sin(this.time*37)*(.5+.5*Math.sin(this.time*4));
    const chestLift=breath*.014*(1+1.5*p.exertion)+tremor*.012;
    const pitch=this.lean-chestLift+.037*this.settle+.067*p.exertion+.04*p.cold;
    rotate(this.spine,q.setFromAxisAngle(up,this.chestTurn*.4));
    rotate(this.spine,q.setFromAxisAngle(right,pitch*.48));
    rotate(this.spine,q.setFromAxisAngle(forward,this.shift*.56));
    rotate(this.chest,q.setFromAxisAngle(up,this.chestTurn*.6));
    rotate(this.chest,q.setFromAxisAngle(right,pitch*.52));
    rotate(this.chest,q.setFromAxisAngle(forward,this.shift*.44));
    const gaze=this.look*.68+idle*.044*Math.sin(this.time*.77);
    const nod=-p.pitch*.45-pitch*.78;
    rotate(this.neck,q.setFromAxisAngle(up,gaze*.44));
    rotate(this.neck,q.setFromAxisAngle(right,nod*.48));
    rotate(this.neck,q.setFromAxisAngle(forward,-this.shift*.65));
    rotate(this.head,q.setFromAxisAngle(up,gaze*.56-this.chestTurn*.18));
    rotate(this.head,q.setFromAxisAngle(right,nod*.52));
    // Follow each elbow's actual swing, including the backpedal capture.
    // Counter-rotate the humerus to keep the hands clear of the coat.
    for(let i=0;i<2;i++){
      const sign=i?-1:1, arm=this.arms[i], elbow=this.elbows[i];
      const drive=sign*swing*amount;
      rotate(arm,q.setFromAxisAngle(right,drive*1.08));
      const reach=elbow.getWorldPosition(a).z-arm.getWorldPosition(b).z;
      this.travel[i]=damp(this.travel[i],clamp(reach*2.7,-.43,.43),13,dt);
      const swingPhase=this.travel[i];
      const drop=(.093-.052*p.cold+.015*p.exertion+idle*.012*Math.sin(this.time*1.2+sign)-chestLift*1.55-sign*this.shift*.52-.06*swingPhase)*this.settle;
      const round=(.056+swingPhase*.26)*this.settle;
      rotate(this.clavicles[i],q.setFromAxisAngle(forward,-sign*drop));
      rotate(this.clavicles[i],q.setFromAxisAngle(up,-sign*round));
      rotate(arm,q.setFromAxisAngle(forward,sign*(drop*.88-.052*idle)));
      rotate(arm,q.setFromAxisAngle(right,.07*idle+.09*swingPhase));
      rotate(elbow,q.setFromAxisAngle(right,-.145*idle-.07*amount-.13*swingPhase));
    }
    if(!p.third){this.legs.forEach(l=>l.release());return}
    const drop=Math.min(...this.legs.map(l=>l.prepare(dt,p,this.pose,unit(amount),pivotWeight)));
    this.lower=damp(this.lower,clamp(drop,-.13,0),24,dt);
    this.hips.position.y+=this.lower;
    for(const leg of this.legs)leg.solve();
  }
}
