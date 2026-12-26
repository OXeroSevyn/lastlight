import { Footwork } from './footwork';
import * as T from 'three/webgpu';
import { attachStride } from '../vendor/stride/StrideCore.js';
import { Traversal } from './traversal';
import type { Player } from './player';

type Motion = Awaited<ReturnType<typeof attachStride>>;

// Stride 0.2.3 by jakey. The solver lives in its own scene. Rapier controls
// ordinary movement and checks the path before a traversal can take over.
export async function fitStride(body:T.Group) {
  const motion = await attachStride({
    scene:new T.Scene(), model:body, modelUnit:1, articulation:true,
    handling:.87, style:{weight:.22, relax:.25}
  });
  return new StridePose(motion,body);
}

const up=new T.Vector3(0,1,0);
class StridePose {
  private pairs: {source:T.Bone; target:T.Bone}[] = [];
  private hips: T.Bone;
  readonly traversal:Traversal;
  private airborne=false;
  constructor(private motion:Motion, body:T.Group) {
    this.traversal=new Traversal(motion);
    const copy = motion.skin.model;
    this.hips = body.getObjectByName('Hips') as T.Bone;
    body.traverse(node=>{
      if (!(node instanceof T.Bone) || /Hand.+|End$/.test(node.name)) return;
      const source = copy.getObjectByName(node.name) as T.Bone;
      if (!source?.isBone || source===node || node.parent?.name!==source.parent?.name) return;
      this.pairs.push({source,target:node});
    });
    for(const name of ['Hips','LeftUpLeg','RightUpLeg','LeftArm','RightArm','Head']) {
      if(!this.pairs.some(p=>p.target.name===name)) throw Error('Stride fit failed at '+name);
    }
    this.footwork=new Footwork(body);
  }
  private readonly footwork:Footwork;
  private rotation=new T.Quaternion();

  apply(dt:number,p:Player) {
    const action=this.traversal.sampled;
    const jumping=!p.grounded && p.airTime>0;
    const moving=p.speed>.09 && Math.hypot(p.forward,p.strafe)>.06;
    const forward=moving && p.forward>.04;
    const run=forward && !p.crouched && p.sprinting;
    const sprint=run && p.fastSprint;
    const nominal=p.crouched ? .92 : sprint ? 7.06 : run ? 4.99 : 1.11;
    const changing=forward && this.motion.actor.speed<nominal*.75;
    const rate=changing ? 1.4 : forward ? T.MathUtils.clamp(p.speed/nominal,.64,1.5) : 1;
    const time=Math.min(dt,.1)*(jumping?1:rate);
    const count=Math.max(1,Math.ceil(time*60));
    const command={x:0,z:forward?1:0,run,sprint,crouch:p.crouched};
    if(!action)for(let i=0;i<count;i++){
      this.motion.update(time/count,{...command,jump:jumping&&!this.airborne&&i===0});
    }
    this.airborne=jumping;
    // Copy fresh local transforms each frame, replacing last frame's prop pose.
    for(const {source,target} of this.pairs){
      target.quaternion.copy(source.quaternion);
      if(target===this.hips) target.position.copy(source.position);
    }
    if(action)this.hips.quaternion.premultiply(this.rotation.setFromAxisAngle(up,-this.motion.actor.facing));
    this.footwork.update(dt,p,action || jumping);
  }
}

const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a));

/**
 * Dev on foot. The same solver, attached to his own Biped skeleton. The patrol keeps the path and the pace;
 * the solver decides how the body gets there: starting off, stopping, walking a curve, pivoting on the spot and
 * standing on whatever is really under each boot.
 */
export async function fitWalker(root:T.Object3D, body:T.Group, ground:(x:number,y:number,z:number)=>number|null) {
  const walker=new Walker(root,body,ground);
  await walker.load();
  return walker;
}

export class Walker {
  private motion!:Motion;
  private pairs:{source:T.Object3D; target:T.Object3D}[]=[];
  private hips!:{source:T.Object3D; target:T.Object3D};
  private from=new T.Vector3();
  private place=new T.Matrix4();
  private scale=new T.Vector3();
  private turned=0;
  private lost=9;
  constructor(private root:T.Object3D, private body:T.Group, private ground:(x:number,y:number,z:number)=>number|null) {}
  async load() {
    this.motion=await attachStride({
      scene:new T.Scene(), model:this.body, modelUnit:1, articulation:true, handling:.87,
      style:{weight:.3, relax:.2, confidence:.3, stride:.6, cadence:.6, walkDrive:.8, energy:.5},
      groundAt:(x,z)=>this.floor(x,z)
    });
    const copy=this.motion.skin.model;
    this.body.traverse(target=>{
      // The hands keep their shape and the face belongs to the speech
      if(!/^Bip01_(Pelvis|Spine\d?|Neck|Head|[LR]_(Clavicle|UpperArm|Forearm|Hand|Thigh|Calf|Foot|Toe0))$/.test(target.name))return;
      const source=copy.getObjectByName(target.name);
      if(!source||source===target)throw Error('Stride does not know '+target.name);
      this.pairs.push({source,target});
      if(target.name==='Bip01_Pelvis')this.hips={source,target};
    });
    if(this.pairs.length!==22)throw Error('Stride fit Dev with '+this.pairs.length+' bones');
  }
  /** The solver walks in a space of its own. This is the real ground at the matching place, relative to his feet. */
  private floor(x:number,z:number) {
    if(!this.motion)return 0;
    const p=this.root.position, c=Math.cos(this.turned), s=Math.sin(this.turned);
    const dx=x-this.from.x, dz=z-this.from.z;
    const y=this.ground(p.x+dx*c+dz*s,p.y,p.z+dz*c-dx*s);
    return y===null?0:T.MathUtils.clamp(y-p.y,-.32,.32);
  }
  /** Faces `yaw` and moves at `pace`, in metres a second. The root has already been moved. */
  update(dt:number,yaw:number,pace:number) {
    const {motion,root}=this, {actor}=motion;
    dt=Math.min(dt,.1);
    if(this.lost>.5)motion.teleport([0,0,0],0);
    this.lost=0;
    // Whatever turned him since the last frame is kept as an offset between the two spaces
    this.turned=wrap(root.rotation.y-actor.facing);
    this.from.copy(actor.position);
    const want=wrap(yaw-this.turned), off=wrap(yaw-root.rotation.y), moving=pace>.05;
    if(!motion.action&&actor.speed<.12&&Math.abs(off)>(moving?1.25:.95))
      motion.perform({take:Math.abs(off)>2.5?'pivot180':'pivot',side:off>0?'left':'right'});
    // Never hurry the first or the last step: the solver has its own weight to shift
    const rate=moving&&actor.speed>.9?T.MathUtils.clamp(pace/actor.speed,.75,1.35):1;
    const time=dt*rate, n=Math.max(1,Math.ceil(time*60));
    for(let i=0;i<n;i++)motion.update(time/n,moving?{x:Math.sin(want),z:Math.cos(want)}:{});
    const c=Math.cos(this.turned),s=Math.sin(this.turned),dx=actor.position.x-this.from.x,dz=actor.position.z-this.from.z;
    this.moved.set(dx*c+dz*s,dz*c-dx*s);
    root.rotation.y=wrap(actor.facing+this.turned);
    if(!moving&&!motion.action)root.rotation.y+=wrap(yaw-root.rotation.y)*(1-Math.exp(-dt*2.6));
    for(const {source,target} of this.pairs)target.quaternion.copy(source.quaternion);
    this.hips.target.position.copy(this.hips.source.position);
    // On a sharp cut the solver also shifts the whole model against the path. Take that along, seen from the actor.
    const model=motion.skin.model;
    model.updateWorldMatrix(true,false);
    this.place.makeRotationY(actor.facing).setPosition(actor.position.x,0,actor.position.z).invert().multiply(model.matrixWorld);
    this.place.decompose(this.body.position,this.body.quaternion,this.scale);
    this.carried=motion.action?0:actor.speed*rate;
  }
  /** Ground speed of the last frame. */
  carried=0;
  /** Where the last frame took him, in the valley. */
  readonly moved=new T.Vector2();
  /** Out of sight, or holding a rifle: something else has the body. */
  rest(dt:number){this.lost+=dt;this.body.position.set(0,0,0);this.body.quaternion.identity()}
}
