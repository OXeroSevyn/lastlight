// Bake the Mixamo rifle pack onto each game rig: node scripts/import-rifle.mjs <folder with the pack's FBX files>
// Output: public/assets/models/rifle-<rig>.json, rotations as base64 Int16 at 20 frames a second.
import * as T from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import fs from 'node:fs';
import path from 'node:path';

const pack=process.argv[2], dir='public/assets/models/', FPS=20;
const list={idle:'idle',aim:'idle aiming',low:'idle crouching',lowAim:'idle crouching aiming',walk:'walk forward',back:'walk backward',
 left:'walk left',right:'walk right',run:'run forward',runLeft:'run left',runRight:'run right',sprint:'sprint forward',lowWalk:'walk crouching forward',
 dieFront:'death from the front',dieBack:'death from the back',dieRight:'death from right',dieHead:'death from front headshot',dieLow:'death crouching headshot front'};
const once=/^die/;
// Without a browser there is nothing to decode textures with, and only the bones are needed.
globalThis.window??=globalThis; globalThis.self??=globalThis;
globalThis.document??={createElementNS:()=>({addEventListener(){},removeEventListener(){},set src(v){}})};
const load=file=>{const d=fs.readFileSync(file);return new FBXLoader().parse(d.buffer.slice(d.byteOffset,d.byteOffset+d.length),'')};
const q=()=>new T.Quaternion(), world=b=>b.getWorldQuaternion(q()), pos=b=>b.getWorldPosition(new T.Vector3());

const rest=load(path.join(pack,'Detective-Joined-Mixamo.fbx'));
rest.updateMatrixWorld(true);
const S=n=>rest.getObjectByName('mixamorig'+n)??rest.getObjectByName('mixamorig:'+n);
const sides=['Left','Right'], digits=['Thumb','Index','Middle','Ring','Pinky'];
const body=['Hips','Spine','Spine1','Spine2','Neck','Head'];
for(const s of sides)body.push(...['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot','ToeBase'].map(n=>s+n));
const fingers=sides.flatMap(s=>digits.flatMap(d=>[1,2,3].map(i=>s+'Hand'+d+i)));

function skeleton(file){
 const b=fs.readFileSync(dir+file), {nodes}=JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));
 const out=nodes.map(n=>{const o=new T.Object3D();o.name=T.PropertyBinding.sanitizeNodeName(n.name??'');
  if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale);return o});
 nodes.forEach((n,i)=>n.children?.forEach(j=>out[i].add(out[j])));
 const root=new T.Group();out.filter(o=>!o.parent).forEach(o=>root.add(o));root.updateMatrixWorld(true);
 return root;
}
const bip=n=>{
 const s=n.startsWith('Left')?'L_':n.startsWith('Right')?'R_':'';
 const f=n.match(/Hand(Thumb|Index|Middle|Ring|Pinky)(\d)/);
 if(f)return 'Bip01_'+s+'Finger'+digits.indexOf(f[1])+['','1','2'][f[2]-1];
 return 'Bip01_'+s+({Hips:'Pelvis',Spine:'Spine',Spine1:'Spine1',Spine2:'Spine2',Neck:'Neck',Head:'Head',Shoulder:'Clavicle',Arm:'UpperArm',ForeArm:'Forearm',Hand:'Hand',UpLeg:'Thigh',Leg:'Calf',Foot:'Foot',ToeBase:'Toe0'})[n.replace(/^(Left|Right)/,'')];
};
const rigs={keeper:['station-keeper.glb',n=>n],cast:['cast/crew-a.glb',bip],dev:['dev-ranger.glb',bip]};
const chain={Arm:'ForeArm',ForeArm:'Hand',UpLeg:'Leg',Leg:'Foot',Foot:'ToeBase'};
const basis=(a,b)=>{const x=a.clone().normalize(),z=new T.Vector3().crossVectors(x,b).normalize();return q().setFromRotationMatrix(new T.Matrix4().makeBasis(x,new T.Vector3().crossVectors(z,x),z))};
const dir2=(get,a,b)=>pos(get(b)).sub(pos(get(a)));

const clips=Object.fromEntries(Object.entries(list).map(([k,f])=>{
 const src=load(path.join(pack,f+'.fbx'));
 return [k,{src,clip:src.animations[0]}];
}));
for(const [rig,[file,name]] of Object.entries(rigs)){
 const root=skeleton(file), D=n=>root.getObjectByName(name(n));
 const all=[...body,...fingers].filter(D), offs={};
 for(const n of all){
  const to=D(n), w=world(to), side=/^(Left|Right)/.exec(n)?.[0]??'', part=n.slice(side.length);
  let fix=q();
  const f=n.match(/^(Left|Right)Hand(\w+?)(\d)$/);
  if(part==='Hand'){
   const get=(g)=>basis(dir2(g,n,side+'HandMiddle1'),dir2(g,side+'HandPinky1',side+'HandIndex1'));
   fix=get(S).multiply(get(D).invert());
  }else if(f){
   const a=f[3]==='3'?side+'Hand'+f[2]+'2':n, b=f[3]==='3'?n:side+'Hand'+f[2]+(+f[3]+1);
   // Carry the palm's correction down first, then line the bone itself up.
   const h=offs[side+'Hand'].fix;
   const v=dir2(D,a,b).normalize().applyQuaternion(h);
   fix=q().setFromUnitVectors(v,dir2(S,a,b).normalize()).multiply(h);
  }else if(chain[part]&&rig!=='keeper')fix=q().setFromUnitVectors(dir2(D,n,side+chain[part]).normalize(),dir2(S,n,side+chain[part]).normalize());
  offs[n]={fix,offset:world(S(n)).invert().multiply(fix.clone().multiply(w))};
 }
 const hip=D('Hips'), h0=pos(hip), ratio=h0.y/pos(S('Hips')).y, out={fps:FPS,joints:body.filter(D).map(name),hips:name('Hips'),clips:{}};
 for(const [k,{src,clip}] of Object.entries(clips)){
  const mixer=new T.AnimationMixer(src);
  mixer.clipAction(clip).setLoop(T.LoopOnce,1).play().clampWhenFinished=true;
  const frames=Math.max(2,Math.round(clip.duration*FPS)), rot=[], move=[], at=n=>src.getObjectByName('mixamorig'+n)??src.getObjectByName('mixamorig:'+n);
  const scale=pos(S('Hips')).y/1; let first,last;
  const grab=i=>{mixer.setTime(Math.min(clip.duration-1e-4,i*clip.duration/frames));src.updateMatrixWorld(true);return pos(at('Hips'))};
  first=grab(0);last=grab(frames);
  const drift=last.clone().sub(first);
  for(let i=0;i<=frames;i++){
   const p=grab(i), u=i/frames;
   for(const n of body){
    if(!D(n))continue;
    const to=D(n);
    to.quaternion.copy(world(to.parent).invert()).multiply(world(at(n))).multiply(offs[n].offset).normalize();to.updateMatrixWorld(true);
    rot.push(...to.quaternion.toArray().map(v=>Math.round(v*32767)));
   }
   const off=p.clone().sub(first);
   if(!once.test(k)){off.x-=drift.x*u;off.z-=drift.z*u}
   const w=new T.Vector3(off.x*ratio,p.y*ratio,off.z*ratio);
   move.push(...hip.parent.worldToLocal(new T.Vector3(h0.x+w.x,w.y,h0.z+w.z)).toArray().map(v=>+v.toPrecision(5)));
  }
  if(k==='aim'){
   grab(0);
   out.fingers={};
   for(const n of fingers)if(D(n)&&at(n)){const to=D(n);to.quaternion.copy(world(to.parent).invert()).multiply(world(at(n))).multiply(offs[n].offset).normalize();to.updateMatrixWorld(true);out.fingers[name(n)]=to.quaternion.toArray().map(v=>+v.toFixed(4))}
  }
  const speed=Math.hypot(drift.x,drift.z)*ratio/clip.duration;
  out.clips[k]={n:frames+1,time:+clip.duration.toFixed(3),speed:once.test(k)?0:+speed.toFixed(3),hips:move,rot:Buffer.from(new Int16Array(rot).buffer).toString('base64')};
  if(rig!=='dev')console.log(rig,k,frames,clip.duration.toFixed(2)+'s',speed.toFixed(2)+'m/s','hip',(first.y*ratio).toFixed(2),'src',first.y.toFixed(3));
 }
 fs.writeFileSync(dir+'rifle-'+rig+'.json',JSON.stringify(out));
 console.log(rig,fs.statSync(dir+'rifle-'+rig+'.json').size>>10,'KB','ratio',ratio.toFixed(4));
}
