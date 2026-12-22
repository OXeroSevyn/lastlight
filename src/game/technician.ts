import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Player } from './player';

const X = new T.Vector3(1,0,0), Y = new T.Vector3(0,1,0), Z = new T.Vector3(0,0,1);
const q = new T.Quaternion(), parent = new T.Quaternion(), inverse = new T.Quaternion();
const grip = new T.Vector3(), origin = new T.Vector3();

export class Technician {
  private root = new T.Group();
  private joints = new Map<string, { bone:T.Bone; rest:T.Quaternion }>();
  private skin!: T.SkinnedMesh;
  private full!: T.BufferAttribute;
  private sleeve!: T.BufferAttribute;
  private mixer!: T.AnimationMixer;
  private actions: Record<string,T.AnimationAction> = {};
  private saved = new Map<T.Bone,T.Quaternion>();
  readonly mouth = new T.Object3D();
  private socket = new T.Object3D();

  async load(scene:T.Scene) {
    const {scene:body} = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL+'assets/models/technician.glb');
    this.root.add(body);
    body.updateMatrixWorld(true);
    body.traverse(node => {
      const b = node as T.Bone;
      if (b.isBone) this.joints.set(b.name, {bone:b, rest:b.getWorldQuaternion(new T.Quaternion())});
      if ((node as T.SkinnedMesh).isSkinnedMesh) this.skin = node as T.SkinnedMesh;
    });
    this.skin.frustumCulled = false;
    this.skin.receiveShadow = true;
    const geo = this.skin.geometry, pos = geo.getAttribute('position');
    this.full = geo.index!;
    const indices:number[] = [];
    // Only draw the left sleeve and hand in first person, using the same skeleton.
    for(let i=0;i<this.full.count;i+=3) {
      const tri = [0,1,2].map(k=>this.full.getX(i+k));
      if(tri.every(j=>pos.getX(j)>.235 && pos.getY(j)>1.16)) indices.push(...tri);
    }
    this.sleeve = new T.Uint16BufferAttribute(indices,1);
    const hand = this.joints.get('handL')!.bone;
    hand.add(this.socket);
    this.socket.position.copy(hand.worldToLocal(new T.Vector3(.742,1.337,-.088)));
    for(const side of ['L','R']) for(const digit of ['Thumb','Index','Middle','Ring','Pinky'])
      for(let i=1;i<=3;i++) {
        const b = this.joints.get(digit+i+side)!.bone;
        b.rotateX(side==='R' ? .28 : digit==='Thumb' ? .6 : [0,1.05,1.42,1.1][i]);
      }
    const head = this.joints.get('head')!.bone;
    head.add(this.mouth);
    this.mouth.position.copy(head.worldToLocal(new T.Vector3(0,1.551,.093)));
    this.mixer = new T.AnimationMixer(body);
    const data = await fetch(import.meta.env.BASE_URL+'assets/models/motion.json').then(r=>r.json());
    for (const json of data) {
      const clip = T.AnimationClip.parse(json);
      this.actions[clip.name] = this.mixer.clipAction(clip).setEffectiveWeight(clip.name==='idle'?1:0).play();
    }
    for (const name of ['upper_armL','forearmL','handL','upper_armR','forearmR','thighR','thighL','shinR','shinL']) {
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

  private animate(dt:number,p:Player) {
    // Restore mixer output before applying the next frame's grip overrides.
    for(const [bone,rotation] of this.saved) bone.quaternion.copy(rotation);
    const moving = p.speed>.09;
    const state = p.crouched ? 'crouch' : !moving ? 'idle' : p.sprinting ? 'sprint' : 'walk';
    const alpha = 1-Math.exp(-dt*14);
    for(const [name,action] of Object.entries(this.actions)) {
      const target = name===state ? 1 : 0;
      action.setEffectiveWeight(T.MathUtils.lerp(action.weight,target,alpha));
    }
    this.actions.walk.timeScale = (p.backwards?-1:1)*p.speed/1.32;
    this.actions.sprint.timeScale = p.speed/4.26;
    this.mixer.update(dt);
    for(const [bone,rotation] of this.saved) rotation.copy(bone.quaternion);
    if(p.crouched && moving) {
      const stride = Math.sin(p.phase)*Math.min(1,p.speed)*.27;
      for(const side of ['L','R']) {
        const amount = side==='L'?stride:-stride;
        this.joints.get('thigh'+side)!.bone.rotateX(amount);
        this.joints.get('shin'+side)!.bone.rotateX(-amount*.55);
      }
    }
  }

  update(dt:number,p:Player, third:boolean, active:boolean, raise:number, rig:T.Group, lamp:T.Group, carrying:boolean) {
    if(active) this.animate(dt,p);
    this.root.visible = active && (third || raise>.01);
    if(!this.root.visible) return;
    const index = third ? this.full : this.sleeve;
    if(this.skin.geometry.index !== index) this.skin.geometry.setIndex(index);
    this.skin.castShadow = third;
    this.root.position.set(0,0,0);
    this.root.quaternion.identity();
    const step = Math.sin(p.phase)*Math.min(1,p.speed/3);
    const turn = third ? -.93 : -1.03;
    if(!third || raise>.001) {
      this.pose('upper_armL',third ? turn : -2.2,0,third ? -.54 : .88);
      this.pose('forearmL',third ? turn : -2.23,0,third ? .76+step*.06 : .98);
      this.pose('handL',third ? turn : -1.66,0,.07+step*.035);
      if(third) for(const [bone,rotation] of this.saved) {
        if(['upper_armL','forearmL','handL'].includes(bone.name)) bone.quaternion.slerp(rotation,1-raise);
      }
    }
    if(carrying) {
      this.pose('upper_armR',1.34,0,1.39);
      this.pose('forearmR',1.48,0,-.22);
    }
    this.socket.getWorldPosition(grip);
    if(third) {
      this.root.rotation.y = p.yaw+Math.PI;
      this.root.position.copy(p.feet);

      this.socket.getWorldPosition(grip);
      lamp.position.copy(rig.worldToLocal(grip));
      lamp.quaternion.premultiply(q.setFromAxisAngle(Y,p.yaw)).premultiply(rig.getWorldQuaternion(inverse).invert());
    } else {
      rig.getWorldQuaternion(this.root.quaternion).multiply(q.setFromAxisAngle(Y,Math.PI));
      this.root.position.copy(rig.localToWorld(origin.copy(lamp.position))).sub(grip.applyQuaternion(this.root.quaternion));
    }
  }
}
