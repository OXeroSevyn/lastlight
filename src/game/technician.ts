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
  private stride?: Awaited<ReturnType<typeof fitStride>>;
  get traversal(){return this.stride?.traversal}
  private mixer!: T.AnimationMixer;
  private actions: Record<string,T.AnimationAction> = {};
  private saved = new Map<T.Bone,T.Quaternion>();
  private wasGrounded = true;
  private landHold = 0;
  readonly mouth = new T.Object3D();
  private socket = new T.Object3D();

  async load(scene:T.Scene) {
    const {scene:body, animations} = await new GLTFLoader().loadAsync(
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
      }
    });
    try { this.stride = await fitStride(body); }
    catch (error) { console.warn('Using original locomotion clips',error); }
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
    this.mixer = new T.AnimationMixer(body);
    for (const clip of animations) {
      const action = this.mixer.clipAction(clip).setEffectiveWeight(clip.name==='idle'?1:0);
      if (clip.name==='jump') {
        action.setLoop(T.LoopOnce,1);
        action.clampWhenFinished = true;
      }
      this.actions[clip.name] = action.play();
    }
    for (const name of ['LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand','RightUpLeg','LeftUpLeg','RightLeg','LeftLeg']) {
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
    this.stride?.restore();
    const moving = p.speed>.09;
    const jump = this.actions.jump;
    if (this.wasGrounded && !p.grounded && jump) {
      jump.reset().play();
      this.landHold = 0;
    } else if (!this.wasGrounded && p.grounded) {
      this.landHold = .22;
    }
    this.wasGrounded = p.grounded;
    if (this.landHold>0) this.landHold = Math.max(0,this.landHold-dt);

    let state = 'idle';
    if (!p.grounded && p.airTime>.03 && jump) {
      state = 'jump';
    } else if (p.crouched) {
      state = 'crouch';
    } else if (moving) {
      if (Math.abs(p.strafe) > Math.abs(p.forward)*1.15) {
        const left = p.strafe < 0;
        state = p.sprinting ? (left ? 'left_strafe' : 'right_strafe') : (left ? 'left_strafe_walk' : 'right_strafe_walk');
      } else {
        state = p.sprinting ? 'sprint' : 'walk';
      }
    } else if (this.landHold>0 && jump) {
      state = 'jump';
    } else if (Math.abs(p.turnRate)>.45) {
      const left = p.turnRate > 0;
      state = Math.abs(p.turnRate)>2.4 ? (left ? 'left_turn' : 'right_turn') : (left ? 'left_turn_90' : 'right_turn_90');
    }

    const alpha = 1-Math.exp(-dt*14);
    for(const [name,action] of Object.entries(this.actions)) {
      const target = name===state ? 1 : 0;
      action.setEffectiveWeight(T.MathUtils.lerp(action.weight,target,alpha));
    }
    this.actions.walk.timeScale = (p.backwards?-1:1)*p.speed/1.83;
    this.actions.sprint.timeScale = p.speed/4.48;
    if (this.actions.left_strafe_walk) this.actions.left_strafe_walk.timeScale = p.speed/1.77;
    if (this.actions.right_strafe_walk) this.actions.right_strafe_walk.timeScale = p.speed/1.77;
    if (this.actions.left_strafe) this.actions.left_strafe.timeScale = p.speed/4.63;
    if (this.actions.right_strafe) this.actions.right_strafe.timeScale = p.speed/4.63;
    const turnScale = Math.max(.7,Math.min(2,Math.abs(p.turnRate)/1.8));
    for (const k of ['left_turn_90','right_turn_90','left_turn','right_turn']) {
      if (this.actions[k]) this.actions[k].timeScale = turnScale;
    }
    this.mixer.update(dt);
    if (!p.grounded && jump && jump.time>.58) jump.time = .58;
    if(p.crouched && moving) {
      const stride = Math.sin(p.phase)*Math.min(1,p.speed)*.27;
      for(const side of ['Left','Right']) {
        const amount = side==='Left'?stride:-stride;
        this.joints.get(side+'UpLeg')!.bone.rotateX(amount);
        this.joints.get(side+'Leg')!.bone.rotateX(-amount*.55);
      }
    }
    this.stride?.apply(dt,p);
    for(const [bone,rotation] of this.saved) rotation.copy(bone.quaternion);
  }

  update(dt:number,p:Player, third:boolean, active:boolean, raise:number, rig:T.Group, lamp:T.Group, item:Item|null, target:T.Vector3) {
    const arm = this.joints.get('RightArm')!.bone;
    arm.position.copy(this.armRest);
    if(active) this.animate(dt,p);
    this.root.visible = active && (third || raise>.01 || !!item);
    if(!this.root.visible) return;
    const index = third ? this.full : !item ? this.left : raise>.01 ? this.both : this.right;
    if(this.skin.geometry.index !== index) this.skin.geometry.setIndex(index);
    this.skin.castShadow = third;
    this.root.position.set(0,0,0);
    this.root.quaternion.identity();
    const step = Math.sin(p.phase)*Math.min(1,p.speed/3);
    const turn = -1.14;
    if(!third || raise>.001) {
      this.pose('LeftArm',third ? turn : -2.2,0,third ? -1.28 : .88);
      this.pose('LeftForeArm',third ? turn : -2.06,0,third ? (p.crouched ? .12 : -.24)+step*.06 : 1.19);
      this.pose('LeftHand',third ? turn : -1.66,0,(third ? -.21 : .52)+step*.035);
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
      if(item) {
        // Move just the detached first-person sleeve onto the pickup animation.
        const space = arm.parent!;
        space.worldToLocal(rig.localToWorld(origin.copy(target)));
        space.worldToLocal(this.rightSocket.getWorldPosition(grip));
        arm.position.add(origin.sub(grip));
      }
    }
  }
}
