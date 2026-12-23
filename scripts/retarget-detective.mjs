import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import fs from 'node:fs';

// Add the station clips to the converted Mixamo T-pose without changing its bind pose.
const dir='public/assets/models/';
const model=process.argv[2];
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc=await io.read(model);
const root=doc.getRoot(), buffer=root.listBuffers()[0];
const nodes=new Map(root.listNodes().map(n=>[n.getName(),n]));
// Node has no image decoder. Only read the untextured mesh for sampling.
globalThis.ProgressEvent ??= class {};
async function skeleton(file) {
  const b=fs.readFileSync(file), length=b.readUInt32LE(12);
  const j=JSON.parse(b.toString('utf8',20,20+length));
  for(const mesh of j.meshes) for(const p of mesh.primitives) delete p.material;
  j.buffers[0].uri='data:application/octet-stream;base64,'+b.subarray(28+length).toString('base64');
  return (await new GLTFLoader().parseAsync(JSON.stringify(j),'')).scene;
}
const src=await skeleton(dir+'technician.glb'), dst=await skeleton(model);
const map={hips:'Hips',spine:'Spine',chest:'Spine1',neck:'Neck',head:'Head'};
for(const [a,b] of Object.entries({clavicle:'Shoulder',upper_arm:'Arm',forearm:'ForeArm',hand:'Hand',thigh:'UpLeg',shin:'Leg',foot:'Foot',toe:'ToeBase'})){
  for(const side of ['Left','Right']) map[a+side[0]]=side+b;
}
const world=b=>b.getWorldQuaternion(new T.Quaternion());
const links=Object.entries(map).map(([key,value])=>{
  const from=src.getObjectByName(key),to=dst.getObjectByName(value);
  return {from,to,offset:world(from).invert().multiply(world(to))};
});
const hips=links[0].to, start=hips.position.clone();
const skin=dst.getObjectByProperty('isSkinnedMesh',true), pos=skin.geometry.attributes.position;
const soles=Array.from({length:pos.count},(_,i)=>i).filter(i=>pos.getY(i)<.115);
const v=new T.Vector3();
function accessor(type,values) {
  return doc.createAccessor().setType(type).setBuffer(buffer).setArray(new Float32Array(values));
}
for (const json of JSON.parse(fs.readFileSync(dir+'motion.json'))) {
  const clip=T.AnimationClip.parse(json), times=clip.tracks[0].times;
  const values=links.map(()=>[]),positions=[];
  for(let i=0;i<times.length;i++) {
    for(const track of clip.tracks) {
      const [name,key]=track.name.split('.');
      src.getObjectByName(name)[key].fromArray(track.values,i*track.getValueSize());
    }
    links.forEach(({from,to,offset},k)=>{
      to.quaternion.copy(world(to.parent).invert()).multiply(world(from)).multiply(offset).normalize();
      values[k].push(...to.quaternion.toArray());
    });
    // Preserve hip motion relative to the new leg length, then correct boot contact.
    hips.position.copy(start);
    hips.position.y*=links[0].from.getWorldPosition(v).y/.89;
    dst.updateMatrixWorld(true);
    let min=Infinity;
    for(const j of soles) min=Math.min(min,skin.getVertexPosition(j,v).applyMatrix4(skin.matrixWorld).y);
    hips.position.y-=clip.name==='sprint'?Math.min(min,0):min;
    positions.push(...hips.position.toArray());
  }
  const anim=doc.createAnimation(clip.name),input=accessor('SCALAR',times);
  function channel(name,path,data) {
    const output=accessor(path==='translation'?'VEC3':'VEC4',data);
    const sampler=doc.createAnimationSampler().setInput(input).setOutput(output);
    anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setSampler(sampler).setTargetNode(nodes.get(name)).setTargetPath(path));
  }
  links.forEach(({to},i)=>channel(to.name,'rotation',values[i]));
  channel('Hips','translation',positions);
  console.log(clip.name,times.length,positions[1]);
}
await io.write(dir+'detective.glb',doc);
