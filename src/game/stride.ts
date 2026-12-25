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
