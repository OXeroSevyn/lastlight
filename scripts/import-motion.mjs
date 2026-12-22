import * as T from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import fs from 'node:fs';
import path from 'node:path';

// Run with the directory containing the four original Mixamo FBXs.
const buf=fs.readFileSync('public/assets/models/technician.glb');
const gltf=JSON.parse(buf.toString('utf8',20,20+buf.readUInt32LE(12)));
const nodes=gltf.nodes.map(n=>{
 const b=new T.Object3D();
 b.name=n.name?.replaceAll('.','');
 if(n.rotation)b.quaternion.fromArray(n.rotation);
 if(n.translation)b.position.fromArray(n.translation);
 return b;
});
gltf.nodes.forEach((n,i)=>n.children?.forEach(j=>nodes[i].add(nodes[j])));
const map={hips:'Hips',spine:'Spine',chest:'Spine1',neck:'Neck',head:'Head'};
for(const [key,name] of Object.entries({clavicle:'Shoulder',upper_arm:'Arm',forearm:'ForeArm',hand:'Hand',thigh:'UpLeg',shin:'Leg',foot:'Foot',toe:'ToeBase'})){
 for(const side of ['Left','Right'])map[key+side[0]]=side+name;
}
const rotation=b=>b.getWorldQuaternion(new T.Quaternion());
const position=b=>b.getWorldPosition(new T.Vector3());
const clips=[];
for(const [file,name] of [['Idle','idle'],['Walking','walk'],['Sprint (1)','sprint'],['Crouch Idle','crouch']]){
 const data=fs.readFileSync(path.join(process.argv[2],file+'.fbx'));
 const src=new FBXLoader().parse(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'');
 const clip=src.animations[0], mixer=new T.AnimationMixer(src);
 const bones=Object.entries(map).map(([key,value])=>{
  const from=src.getObjectByName('mixamorig'+value), to=nodes.find(n=>n.name===key);
  return {from,to,offset:rotation(from).invert().multiply(rotation(to)),values:[]};
 });
 mixer.clipAction(clip).setLoop(T.LoopOnce,1).play().clampWhenFinished=true;
 const frames=Math.round(clip.duration*30), times=[], hips=[];
 const start=position(bones[0].to);
 for(let i=0;i<=frames;i++){
  const t=i*clip.duration/frames;
  times.push(t);
  mixer.setTime(t);
  for(const {from,to,offset,values} of bones){
   to.quaternion.copy(rotation(to.parent).invert().multiply(rotation(from)).multiply(offset)).normalize();
   values.push(...to.quaternion.toArray());
  }
  // Preserve hip height and let the physics capsule handle horizontal travel.
  const hip = start.clone();
  hip.y = position(bones[0].from).y;
  hips.push(...bones[0].to.parent.worldToLocal(hip).toArray());
 }
 const tracks=bones.map(({to,values})=>new T.QuaternionKeyframeTrack(to.name+'.quaternion',times,values));
 tracks.push(new T.VectorKeyframeTrack('hips.position',times,hips));
 clips.push(new T.AnimationClip(name,clip.duration,tracks).toJSON());
 console.log(name,frames,start.toArray());
 // Reset the target bind pose before sampling another file.
 gltf.nodes.forEach((n,i)=>nodes[i].quaternion.fromArray(n.rotation??[0,0,0,1]));
}
fs.writeFileSync('public/assets/models/motion.json',JSON.stringify(clips,(_,v)=>typeof v==='number'?+v.toFixed(6):v));
