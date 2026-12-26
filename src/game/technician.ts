import { T as N } from '../gfx/tsl';
import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fitStride } from './stride';
import type { Player } from './player';

const X = new T.Vector3(1,0,0), Y = new T.Vector3(0,1,0), Z = new T.Vector3(0,0,1);
const q = new T.Quaternion(), parent = new T.Quaternion(), inverse = new T.Quaternion();
const grip = new T.Vector3(), origin = new T.Vector3();

export type Item = 'can' | 'coil' | 'fuse';

export class Technician {
  private root = new T.Group();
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
  private animate(dt:number,p:Player) {
    this.stride.apply(dt,p);
    for(const [bone,rotation] of this.saved) rotation.copy(bone.quaternion);
  }

  update(dt:number,p:Player, third:boolean, active:boolean, raise:number, rig:T.Group, lamp:T.Group, item:Item|null, target:T.Vector3) {
    this.actionTime=Math.max(0,this.actionTime-dt);
    this.wet.value=p.wet; this.mud.value=p.mud;
    const arm = this.joints.get('RightArm')!.bone;
    arm.position.copy(this.armRest);
    this.root.position.set(0,0,0);
    this.root.quaternion.identity();
    if(active) this.animate(dt,p);
    const reaching=!third && this.actionTime>0 && !p.swimming && !this.traversal?.handsBusy;
    this.root.visible = active && (third || raise>.01 || !!item || reaching);
    if(!this.root.visible) return;
    const index = third ? this.full : !item && !reaching ? this.left : raise>.01 ? this.both : this.right;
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
  }
}
