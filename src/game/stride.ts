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

class StridePose {
  private pairs: {source:T.Bone; target:T.Bone; prior:T.Quaternion}[] = [];
  private hips: T.Bone;
  private hipPose = new T.Vector3();
  private weight = 0;
  private applied = false;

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
      this.pairs.push({source,target:node,prior:new T.Quaternion()});
    });
    for(const name of ['Hips','LeftUpLeg','RightUpLeg','LeftArm','RightArm','Head']) {
      if(!this.pairs.some(p=>p.target.name===name)) throw Error('Stride fit failed at '+name);
    }
  }

  restore() {
    if(!this.applied) return;
    for(const pair of this.pairs) pair.target.quaternion.copy(pair.prior);
    this.hips.position.copy(this.hipPose);
    this.applied=false;
  }

  apply(dt:number,p:Player) {
    const moving=p.speed>.09;
    const lateral=Math.abs(p.strafe)>Math.abs(p.forward)*1.15;
    const forward=moving && !lateral && p.forward>.04;
    const run=forward && !p.crouched && p.sprinting;
    const sprint=run && p.fastSprint;
    const action=this.traversal.sampled;
    const jumping=!p.grounded && p.airTime>0;
    const use=action || jumping || (moving ? forward : Math.abs(p.turnRate)<.45);
    this.weight=T.MathUtils.damp(this.weight,use?1:0,use?13:22,dt);
    // Synchronize playback to measured travel, including slopes, wading and loads.
    const nominal = p.crouched ? .92 : sprint ? 7.06 : run ? 4.99 : 1.11;
    // Let Stride catch up during fast gait changes, then lock cadence to travel.
    const solverSpeed = this.motion.actor.speed;
    const changing = forward && solverSpeed < nominal * .75;
    const rate = changing ? 1.4 : forward ? T.MathUtils.clamp(p.speed/nominal,.64,1.5) : 1;
    const time=Math.min(dt,.1)*(jumping?1:rate);
    const steps=Math.max(1,Math.ceil(time*60));
    const command={x:0,z:forward?1:0,run,sprint,crouch:p.crouched};
    if(action) this.weight=1;
    else for(let i=0;i<steps;i++) this.motion.update(time/steps,{...command,jump:jumping&&!this.airborne&&i===0});
    this.airborne=jumping;
    if(this.weight<.001) return;
    this.hipPose.copy(this.hips.position);
    for(const {target,source,prior} of this.pairs) {
      prior.copy(target.quaternion);
      target.quaternion.slerp(source.quaternion,this.weight);
      if(target===this.hips) this.hips.position.lerp(source.position,this.weight);
    }
    this.applied=true;
  }
}
