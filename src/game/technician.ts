import { T as N } from '../gfx/tsl';
import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fitStride } from './stride';
import type { Player } from './player';
import { Arm, between, HOLDS, loadMotion, Playback, turn, type ClipName } from './rifle';
import type { Held } from './weapon';

const X = new T.Vector3(1,0,0), Y = new T.Vector3(0,1,0), Z = new T.Vector3(0,0,1);
const q = new T.Quaternion(), parent = new T.Quaternion(), inverse = new T.Quaternion();
const grip = new T.Vector3(), origin = new T.Vector3();

export type Item = 'can' | 'coil' | 'fuse';

export class Technician {
  readonly root = new T.Group();
  private joints = new Map<string, { bone:T.Bone; rest:T.Quaternion }>();
  private skin!: T.SkinnedMesh;
  private full!: T.BufferAttribute;
  private left!: T.BufferAttribute;
  private right!: T.BufferAttribute;
  private both!: T.BufferAttribute;
  private armRest = new T.Vector3();
  private fingers: {bone:T.Bone; rest:T.Quaternion; joint:number; thumb:boolean; left:boolean}[] = [];
  private rightSocket = new T.Object3D();
  private stride!: Awaited<ReturnType<typeof fitStride>>;
  get traversal(){return this.stride?.traversal}
  private saved = new Map<T.Bone,T.Quaternion>();
  private wet=N.uniform(0);
  private mud=N.uniform(0);
  private actionTime=0;
  private actionHeight=0;
  private task='';

  reach(kind:string,height:number){
    this.task=kind;
    this.actionTime=.68;
    this.actionHeight=T.MathUtils.clamp(height,.1,1.65);
  }
  resetAction(){this.actionTime=0;}
  private carrySwing = 0;
  private carryYaw = 0;
  private carryBend = 0;
  readonly mouth = new T.Object3D();
  private socket = new T.Object3D();

  async load(scene:T.Scene) {
    const {scene:body} = await new GLTFLoader().loadAsync(
      import.meta.env.BASE_URL+'assets/models/station-keeper.glb'
    );
    this.root.add(body);
    body.updateMatrixWorld(true);
    // Measured in the bind pose, before anything moves
    this.arms = { r: Arm.of(body,'mixamo',false), l: Arm.of(body,'mixamo',true) };
    this.chest = body.getObjectByName('Spine2')!;
    this.motion = new Playback(await loadMotion('keeper'),body);
    body.traverse(node => {
      if (node instanceof T.Bone) {
        this.joints.set(node.name,{bone:node,rest:node.getWorldQuaternion(new T.Quaternion())});
      }
      if (node instanceof T.SkinnedMesh) {
        node.receiveShadow = true;
        node.frustumCulled = false;
        this.skin = node;
        // Use bind-space coordinates so wet cloth and boot dirt follow the skin.
        const src=node.material as T.MeshStandardMaterial;
        const mat=new T.MeshStandardNodeMaterial();
        mat.map=src.map; mat.color.copy(src.color); mat.normalMap=src.normalMap;
        mat.normalScale.copy(src.normalScale); mat.side=src.side;
        mat.roughness=src.roughness; mat.roughnessMap=src.roughnessMap;
        mat.metalness=src.metalness; mat.metalnessMap=src.metalnessMap;
        const h=N.positionGeometry.y, grain=N.mx_noise_float(N.positionGeometry.mul(46));
        const dirt=N.smoothstep(.08,.25,h.add(grain.mul(.13))).oneMinus().mul(this.mud);
        const soak=this.wet.mul(N.smoothstep(1.42,1.59,h).oneMinus()).mul(.85);
        mat.colorNode=N.mix(N.materialColor.rgb.mul(soak.mul(.42).oneMinus()),N.vec3(.087,.042,.019).mul(grain.add(.88)),dirt.mul(.78));
        mat.roughnessNode=N.materialRoughness.mul(soak.mul(.47).oneMinus()).max(.28);
        node.material=mat;
      }
    });
    this.stride = await fitStride(body);
    // In first person draw only the arms holding props.
    const geo = this.skin.geometry, pos = geo.getAttribute('position');
    this.full = geo.index!;
    const left:number[] = [], right:number[] = [];
    for(let i=0;i<this.full.count;i+=3) {
      const tri = [0,1,2].map(k=>this.full.getX(i+k));
      if(tri.every(j=>pos.getX(j)>.30 && pos.getY(j)>1.32)) left.push(...tri);
      if(tri.every(j=>pos.getX(j)<-.30 && pos.getY(j)>1.32)) right.push(...tri);
    }
    this.left = new T.Uint32BufferAttribute(left,1);
    this.right = new T.Uint32BufferAttribute(right,1);
    this.both = new T.Uint32BufferAttribute(left.concat(right),1);
    this.armRest.copy(this.joints.get('RightArm')!.bone.position);
    this.leftRest.copy(this.joints.get('LeftArm')!.bone.position);
    this.joints.get('LeftHand')!.bone.add(this.socket);
    this.joints.get('RightHand')!.bone.add(this.rightSocket);
    // Local Y runs down the fingers, Z into the palm, X across the handle.
    this.socket.position.set(-.002,.074,.022);
    for(const digit of ['Thumb','Index','Middle','Ring','Pinky']) {
      for(let i=0;i<3;i++) {
        const name = 'Hand'+digit+(i+1);
        const thumb = digit==='Thumb';
        for(const side of ['Left','Right']) {
          const bone = this.joints.get(side+name)!.bone;
          this.fingers.push({bone,rest:bone.quaternion.clone(),joint:i,thumb,left:side==='Left'});
        }
      }
    }
    const head = this.joints.get('Head')!.bone;
    head.add(this.mouth);
    this.mouth.position.copy(head.worldToLocal(new T.Vector3(0,1.625,.165)));
    for (const name of ['LeftArm','LeftForeArm','LeftHand']) {
      const bone = this.joints.get(name)!.bone;
      this.saved.set(bone,bone.quaternion.clone());
    }
    this.root.visible = false;
    scene.add(this.root);
  }

  // Specify rotations relative to the model's bind pose, independent of Blender bone roll.
  private pose(name:string, yaw:number, bend:number, roll=0) {
    const {bone,rest} = this.joints.get(name)!;
    bone.parent!.getWorldQuaternion(parent).invert();
    q.setFromAxisAngle(Y,yaw).multiply(inverse.setFromAxisAngle(X,bend)).multiply(inverse.setFromAxisAngle(Z,roll));
    bone.quaternion.copy(parent).multiply(q).multiply(rest);
  }

  // Always blend from a fresh Stride sample. Never write to bind matrices or clips.
  private overlay(p:Player,third:boolean){
    const mix=(name:string,yaw:number,pitch:number,roll:number,w:number)=>{
      const bone=this.joints.get(name)!.bone;
      this.from.copy(bone.quaternion);
      this.pose(name,yaw,pitch,roll);
      bone.quaternion.slerp(this.from,1-w);
    };
    if(p.immersion>.002 && !this.traversal?.handsBusy){
      const t=p.swimTime, w=p.immersion, v=Math.min(1,p.speed*.83);
      const angle=.36+.95*v+.05*Math.sin(t*2);
      const hips=this.joints.get('Hips')!.bone;
      mix('Hips',0,angle,.09*Math.cos(t),w);
      hips.position.y+=((1-Math.cos(angle))*.41-.134)*w;
      mix('Spine2',0,angle*.76,.11*Math.cos(t),w);
      mix('Head',0,-p.pitch*.56-.07,0,w);
      for(const sign of [-1,1]){
        const side=sign===1?'Left':'Right';
        const phase=t+(sign<0?Math.PI:0),stroke=Math.cos(phase);
        const sweep=.86+v*(.32+stroke*.45);
        mix(side+'Arm',-sign*sweep,0,sign*(-.44+v*.55*Math.sin(phase)),w);
        mix(side+'ForeArm',-sign*1.48,0,sign*(-.47+.54*stroke),w);
        mix(side+'Hand',-sign*1.49,0,sign*(-.62+.45*stroke),w);
        mix(side+'UpLeg',0,angle-.29+.17*stroke,sign*.095,w);
        mix(side+'Leg',0,angle+.015+.14*Math.sin(phase),sign*.06,w);
      }
    }else if(this.actionTime>0 && !this.traversal?.handsBusy){
      const w=Math.sin(Math.PI*this.actionTime/.68);
      const low=Math.max(0,1.1-this.actionHeight);
      const work=this.task==='repair'?Math.sin(this.actionTime*21)*.17:0;
      if(third){
        this.joints.get('Spine1')!.bone.rotateX(w*(.085+.46*low));
        this.joints.get('RightShoulder')!.bone.rotateY(w*.12);
      }
      const tilt=T.MathUtils.clamp(this.actionHeight-1.34,-1,.32);
      mix('RightArm',third?1.31:2.12,0,third?.42-tilt:-.67,w);
      mix('RightForeArm',third?1.59:1.93,0,third?-tilt+work:-1.12+work,w);
      mix('RightHand',1.62,0,third?-tilt+work:-1.2+work,w);
    }
  }
  private from=new T.Quaternion();
  private arms!:{r:Arm;l:Arm};
  private chest!:T.Object3D;
  private motion!:Playback;
  private leftRest=new T.Vector3();
  private marching=false;
  private settle=0;
  private readonly before=new Map<T.Bone,T.Quaternion>();

  /** The body behind the rifle in third person: the recorded rifle clips, at the speed of the player. */
  private march(dt:number,p:Player,h:Held|null){
    const on=!!h && p.armed && p.grounded && !p.swimming && !this.traversal?.kind;
    if(on){
      const go=p.speed>.35, f=p.forward, s=p.strafe, fast=p.speed>2.3;
      const side=go && Math.abs(s)>Math.abs(f)*1.2;
      const name:ClipName=p.crouched ? go?'lowWalk':h.aim>.4?'lowAim':'low'
        : !go ? h.aim>.4?'aim':'idle'
        : side ? fast?(s>0?'runRight':'runLeft'):(s>0?'right':'left')
        : f<0 ? 'back' : p.speed>5.2?'sprint':fast?'run':'walk';
      if(!this.marching)this.motion.play(name,.26,.02); else this.motion.play(name,.2);
      this.marching=true;
      this.motion.update(dt,this.motion.speed?T.MathUtils.clamp(p.speed/this.motion.speed,.5,1.5):1);
      this.settle=1;
      for(const {bone} of this.joints.values()){let k=this.before.get(bone);if(!k)this.before.set(bone,k=new T.Quaternion());k.copy(bone.quaternion);}
    }else{
      this.marching=false;
      if(this.settle>0){
        this.settle=Math.max(0,this.settle-dt/.28);
        const w=this.settle*this.settle*(3-2*this.settle);
        for(const [bone,k] of this.before)bone.quaternion.slerp(k,w);
      }
    }
  }

  /** Rifle in both hands, or slung across the back. Runs last, once the body stands where it should. */
  private shoulder(p:Player,h:Held,third:boolean){
    const g=h.gun, up=h.raise*h.raise*(3-2*h.raise), pos=new T.Vector3(), rot=new T.Quaternion(), m=new T.Matrix4();
    const reload=h.load>0?Math.min(1,h.load*9,(1-h.load)*9):0;
    const elbowR=new T.Vector3(), elbowL=new T.Vector3();
    if(third){
      this.root.updateMatrixWorld(true);
      const yaw=this.root.rotation.y, side=new T.Vector3(-Math.cos(yaw),0,Math.sin(yaw)), ahead=new T.Vector3(Math.sin(yaw),0,Math.cos(yaw));
      const d=h.target.clone().sub(p.eye).normalize(), pitch=Math.asin(T.MathUtils.clamp(d.y,-.95,.95));
      if(h.aim>.01)turn(this.chest,q.setFromAxisAngle(side,pitch*.8*h.aim+h.kick*.06));
      const spine=this.chest.getWorldPosition(new T.Vector3()), tilt=this.chest.getWorldQuaternion(new T.Quaternion()).multiply(inverse.copy(this.joints.get('Spine2')!.rest).invert());
      // Across the back, muzzle over the left shoulder
      const slung=new T.Quaternion().setFromRotationMatrix(m.lookAt(new T.Vector3(),new T.Vector3(.42,.9,-.06),new T.Vector3(0,.05,-1))).premultiply(tilt);
      const hung=new T.Vector3(-.045,.02,-.185).applyQuaternion(tilt).add(spine);
      if(up>.001){
        const R=this.arms.r.palm(new T.Vector3()), L=this.arms.l.palm(new T.Vector3());
        const carried=new T.Quaternion().setFromRotationMatrix(m.lookAt(new T.Vector3(),L.clone().sub(R).normalize(),Y));
        const pc=g.grip.clone().applyQuaternion(carried).negate().add(R);
        const aimed=new T.Quaternion().setFromRotationMatrix(m.lookAt(new T.Vector3(),d,Y));
        const pa=g.butt.clone().applyQuaternion(aimed).negate().add(this.arms.r.upper.getWorldPosition(new T.Vector3())).addScaledVector(side,-.055).addScaledVector(d,.075-h.kick*.05);
        pa.y+=.015;
        const a=h.aim*h.aim*(3-2*h.aim);
        rot.slerpQuaternions(carried,aimed,a); pos.lerpVectors(pc,pa,a);
        if(reload){ rot.multiply(q.setFromAxisAngle(Z,.35*reload)); pos.y-=.03*reload; }
        rot.slerpQuaternions(slung,rot.clone(),up); pos.lerpVectors(hung,pos.clone(),up);
      }else{ rot.copy(slung); pos.copy(hung); }
      elbowR.copy(side).multiplyScalar(.75).addScaledVector(ahead,-.1).add(new T.Vector3(0,-1,0)).normalize();
      elbowL.copy(side).multiplyScalar(-.35).add(new T.Vector3(0,-1,0)).normalize();
      g.root.position.copy(pos); g.root.quaternion.copy(rot); g.root.visible=true;
      if(up<=.001)return;
    }else{
      g.root.visible=up>.001;
      if(!g.root.visible)return;
      const a=h.aim*h.aim*(3-2*h.aim), view=h.camera.quaternion, sway=p.sway*(1-a*.86);
      const step=Math.sin(p.phase), beat=Math.sin(p.phase*2);
      pos.set(T.MathUtils.lerp(.125,0,a)+step*.011*sway, T.MathUtils.lerp(-.165,-g.sight-.027,a)+beat*.008*sway, T.MathUtils.lerp(-.33,-.43,a));
      // Looking just over the breech: the foresight stands on the target and the hand stays out of the picture
      const e=new T.Euler(a*.0375,(1-a)*.035,0,'YXZ');
      pos.z+=h.kick*(.05-.02*a); e.x+=h.kick*(.075-.045*a); pos.y+=h.kick*.006;
      // Working the bolt rocks the rifle a little; loading tips it toward the right hand
      e.z-=h.hand*(1-reload)*(.13-.07*a); pos.y-=h.hand*(1-reload)*(.012+.05*a);
      e.z+=reload*.42; e.x+=reload*.2; e.y+=reload*.16; pos.x-=reload*.03; pos.y-=reload*.015; pos.z+=reload*.02;
      e.y+=h.run*.95; e.x-=h.run*.32; e.z+=h.run*.2; pos.x-=h.run*.05; pos.y-=h.run*.05; pos.z+=h.run*.08;
      pos.y-=(1-up)*.42; e.x-=(1-up)*.75;
      rot.copy(view).multiply(q.setFromEuler(e)); pos.applyQuaternion(view).add(h.camera.position);
      g.root.position.copy(pos); g.root.quaternion.copy(rot);
      // Only the arms are drawn, so each shoulder can stand exactly where the hold needs it
      this.root.quaternion.copy(view).multiply(q.setFromAxisAngle(Y,Math.PI)); this.root.position.copy(h.camera.position).addScaledVector(Y,-1.4);
      this.root.updateMatrixWorld(true);
      for(const [arm,x,y,z] of [[this.arms.r,.21-.03*a,-.30-.04*a,.05-.12*a],[this.arms.l,-.11,-.33,-.16-.17*a]] as const){
        const at=origin.set(x,y-(1-up)*.3,z).applyQuaternion(view).add(h.camera.position);
        arm.upper.position.copy(arm.upper.parent!.worldToLocal(at)); arm.upper.updateWorldMatrix(false,true);
      }
      elbowR.set(.62,-1,.1).applyQuaternion(view).normalize(); elbowL.set(-.3,-1,.15).applyQuaternion(view).normalize();
    }
    g.root.updateMatrixWorld(true);
    const hand=g.root.localToWorld(third?g.grip.clone():g.grip.clone().add(new T.Vector3(0,-.009,.014).multiplyScalar(h.aim)));
    if(h.hand>.001){
      const knob=g.bolt.localToWorld(new T.Vector3(.05,-.004,.016));
      if(h.load>0){ // fetch a clip from the belt and press it down into the breech
        const u=h.load, breech=g.root.localToWorld(new T.Vector3(.02,.085-.03*T.MathUtils.smoothstep(u,.46,.58),-.085)), belt=g.root.localToWorld(new T.Vector3(.12,-.3,.2));
        const down=T.MathUtils.smoothstep(u,.17,.28)*(1-T.MathUtils.smoothstep(u,.29,.42)), top=T.MathUtils.smoothstep(u,.29,.42)*(1-T.MathUtils.smoothstep(u,.62,.76));
        knob.lerp(belt,down).lerp(breech,top);
      }
      hand.lerp(knob,h.hand);
    }
    this.arms.r.solve(hand,g.root.quaternion,between(HOLDS.grip,HOLDS.bolt,h.hand),elbowR,third?up:1);
    this.arms.l.solve(g.root.localToWorld(g.rest.clone()),g.root.quaternion,HOLDS.rest,elbowL,third?up:1);
  }
  private animate(dt:number,p:Player) {
    this.stride.apply(dt,p);
    for(const [bone,rotation] of this.saved) rotation.copy(bone.quaternion);
  }

  update(dt:number,p:Player, third:boolean, active:boolean, raise:number, rig:T.Group, lamp:T.Group, item:Item|null, target:T.Vector3, held:Held|null=null) {
    this.actionTime=Math.max(0,this.actionTime-dt);
    this.wet.value=p.wet; this.mud.value=p.mud;
    const arm = this.joints.get('RightArm')!.bone;
    arm.position.copy(this.armRest);
    this.joints.get('LeftArm')!.bone.position.copy(this.leftRest);
    const rifle = !!held && held.raise>.001;
    this.root.position.set(0,0,0);
    this.root.quaternion.identity();
    if(active) this.animate(dt,p);
    if(active && third) this.march(dt,p,held); else {this.marching=false;this.settle=0;}
    if(held) held.gun.root.visible=false;
    const reaching=!third && !rifle && this.actionTime>0 && !p.swimming && !this.traversal?.handsBusy;
    this.root.visible = active && (third || raise>.01 || !!item || reaching || rifle);
    if(!this.root.visible) return;
    const index = third ? this.full : rifle ? this.both : !item && !reaching ? this.left : raise>.01 ? this.both : this.right;
    if(this.skin.geometry.index !== index) this.skin.geometry.setIndex(index);
    this.skin.castShadow = third;
    const step = Math.sin(p.phase)*Math.min(1,p.speed/3);
    // Take the unmodified shoulder motion before posing the prop arm. Let
    // the elbow trail the rib cage, while the wrist steadies the handle.
    if(third && active && !this.traversal?.handsBusy){
      const shoulder=this.joints.get('LeftArm')!.bone.getWorldPosition(grip);
      const reach=this.joints.get('LeftForeArm')!.bone.getWorldPosition(origin).z-shoulder.z;
      const other=this.joints.get('RightArm')!.bone.getWorldPosition(origin);
      const yaw=Math.atan2(other.z-shoulder.z,shoulder.x-other.x);
      this.carryYaw=T.MathUtils.damp(this.carryYaw,T.MathUtils.clamp(yaw*.47+p.turnRate*.021,-.18,.18),9,dt);
      this.carrySwing=T.MathUtils.damp(this.carrySwing,T.MathUtils.clamp(reach*.83,-.145,.145),12,dt);
      this.carryBend=T.MathUtils.damp(this.carryBend,p.crouched?.10:-.39+Math.min(.16,p.speed*.038),9,dt);
    }else{
      this.carrySwing=this.carryYaw=0;
      this.carryBend=-.39;
    }
    const turn = -1.23+this.carryYaw;
    if(!third || raise>.001) {
      this.pose('LeftArm',third ? turn : -2.2,0,third ? -1.32+this.carrySwing : .88);
      this.pose('LeftForeArm',third ? turn : -2.06,0,third ? this.carryBend+this.carrySwing*.68+step*.033 : 1.19);
      this.pose('LeftHand',third ? turn : -1.66,0,(third ? -.25+this.carrySwing*.28 : .52)+step*.035+T.MathUtils.clamp(p.turnRate*.035,-.09,.09));
      if(third) for(const [bone,rotation] of this.saved) {
        if(['LeftArm','LeftForeArm','LeftHand'].includes(bone.name)) bone.quaternion.slerp(rotation,1-raise);
      }
    }
    const relax = [.21,.4,.2];
    const curl = !item ? relax : item==='fuse' ? [.88,1.17,.92]
      : item==='coil' ? [1.08,1.26,1.02] : [1.18,1.38,1.08];
    const lanternGrip = raise>.01 ? raise : 0;
    for(const {bone,rest,joint,thumb,left} of this.fingers) {
      bone.quaternion.copy(rest);
      if(left) {
        const base = relax[joint]*(thumb ? .45 : 1);
        const hold = (thumb ? [.56,.56,.28] : [1.31,1.49,1.15])[joint];
        bone.rotateX(T.MathUtils.lerp(base,hold,lanternGrip));
        if(thumb && lanternGrip) bone.rotateZ([-.28,-.66,-.52][joint]*lanternGrip);
      } else if(thumb && item) {
        bone.rotateX([.53,.53,.28][joint]);
        bone.rotateZ([.28,.63,.5][joint]);
      } else bone.rotateX(curl[joint]*(thumb ? .45 : 1));
    }
    if(item) {
      if(third && item==='can') {
        // Let the weight pull the elbow straight. Bring the load forward to clear bent knees.
        const low = p.crouched;
        this.pose('RightArm',low ? 1.04 : 1.55,low ? 0 : .26,low ? 1.34 : 1.49);
        this.pose('RightForeArm',low ? 1.05 : 2.55,low ? 0 : .32,(low ? .12 : 1.67)-step*.08);
        this.pose('RightHand',low ? 1.57 : Math.PI,0,low ? .20 : 1.13);
      } else {
        const lift = item==='fuse' ? .50 : .20;
        this.pose('RightArm',third ? .80 : 2.2,0,third ? 1.37-lift*.4 : -.88);
        this.pose('RightForeArm',third ? 1.05 : 2.06,0,third ? (p.crouched ? -.10 : .52-lift)-step*.06 : -1.19);
        this.pose('RightHand',1.57,0,third ? .37-lift : -.48);
      }
      this.rightSocket.position.set(0,item==='fuse' ? .083 : .076,item==='fuse' ? .034 : .027);
    }
    if(third || reaching)this.overlay(p,third);
    if(reaching){
      const w=Math.sin(Math.PI*this.actionTime/.68);
      if(!item)target.set(.36-.19*w,-.62+.515*w,-.4-.29*w);
      else {target.y+=.08*w;target.z-=.14*w;}
    }
    this.socket.getWorldPosition(grip);
    if(third) {
      this.root.rotation.y = p.bodyYaw+Math.PI;
      this.root.position.copy(p.feet);

      this.socket.getWorldPosition(grip);
      lamp.position.copy(rig.worldToLocal(grip));
      if(item) rig.worldToLocal(this.rightSocket.getWorldPosition(target));
    } else {
      rig.getWorldQuaternion(this.root.quaternion).multiply(q.setFromAxisAngle(Y,Math.PI));
      this.root.position.copy(rig.localToWorld(origin.copy(lamp.position))).sub(grip.applyQuaternion(this.root.quaternion));
      if(item || reaching) {
        // Move just the detached first-person sleeve onto the pickup animation.
        const space = arm.parent!;
        space.worldToLocal(rig.localToWorld(origin.copy(target)));
        space.worldToLocal(this.rightSocket.getWorldPosition(grip));
        arm.position.add(origin.sub(grip));
      }
    }
    if(held && (third || rifle)) this.shoulder(p,held,third);
  }
}
