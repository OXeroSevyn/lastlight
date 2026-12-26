// Bake the station motion onto the MakeHuman hm08 rig. Run after import-motion.mjs.
import * as T from 'three';
import fs from 'node:fs';

const dir = 'public/assets/models/';
function skeleton(id) {
  const file = fs.readFileSync(dir+id+'.glb');
  const {nodes,meshes,accessors} = JSON.parse(file.toString('utf8',20,20+file.readUInt32LE(12)));
  const bones = nodes.map(n=>{
    const b = new T.Object3D();
    b.name = n.name?.replaceAll('.','') ?? '';
    if(n.translation) b.position.fromArray(n.translation);
    if(n.rotation) b.quaternion.fromArray(n.rotation);
    if(n.scale) b.scale.fromArray(n.scale);
    if(n.mesh!==undefined) {
      const bounds = accessors[meshes[n.mesh].primitives[0].attributes.POSITION];
      b.userData.bounds = new T.Box3(new T.Vector3().fromArray(bounds.min),new T.Vector3().fromArray(bounds.max));
    }
    return b;
  });
  nodes.forEach((n,i)=>n.children?.forEach(j=>bones[i].add(bones[j])));
  return Object.fromEntries(bones.map(b=>[b.name,b]));
}
const src = skeleton('technician'), dst = skeleton('arjun');
const world = b=>b.getWorldQuaternion(new T.Quaternion());
const pos = b=>b.getWorldPosition(new T.Vector3());
const direction = (a,b)=>pos(b).sub(pos(a)).normalize();
const map = {hips:'root',spine:'spine04',chest:'spine02',neck:'neck01',head:'head'};
const rest = {};
for(const side of ['L','R']) {
  const sign = side==='L'?1:-1;
  for(const [a,b] of Object.entries({clavicle:'clavicle',upper_arm:'upperarm01',forearm:'lowerarm01',hand:'wrist',thigh:'upperleg01',shin:'lowerleg01',foot:'foot'})) {
    map[a+side] = b+side;
  }
  // Match segment directions independently of the twist bones and Blender bone roll.
  for(const [a,b] of [['thigh','shin'],['shin','foot'],['upper_arm','forearm'],['forearm','hand']]) {
    const start = dst[map[a+side]], end = dst[map[b+side]];
    rest[start.name] = new T.Quaternion().setFromUnitVectors(direction(start,end),direction(src[a+side],src[b+side])).multiply(world(start));
  }
  // Wrist Y points down the fingers, Z points out of the back of the hand.
  rest['wrist'+side] = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(
    new T.Vector3(0,0,sign),new T.Vector3(sign,0,0),new T.Vector3(0,1,0)))
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),-sign));
}
const links = Object.entries(map).map(([a,b])=>({
  from:src[a], to:dst[b], offset:world(src[a]).invert().multiply(rest[b]??world(dst[b]))
}));
const hip = pos(src.hips), pivot = pos(dst.spine05).sub(pos(dst.root));
const clips = JSON.parse(fs.readFileSync(dir+'motion.json')).map(json=>{
  const clip = T.AnimationClip.parse(json);
  const times = clip.tracks[0].times;
  const rotations = links.map(()=>[]), positions = [];
  for(let frame=0;frame<times.length;frame++){
    for(const track of clip.tracks){
      const [name,key] = track.name.split('.');
      src[name][key].fromArray(track.values,frame*track.getValueSize());
    }
    // Parents precede children so each local rotation includes the new parent frame.
    links.forEach(({from,to,offset},i)=>{
      to.quaternion.copy(world(to.parent).invert()).multiply(world(from)).multiply(offset).normalize();
      rotations[i].push(...to.quaternion.toArray());
    });
    const center = pos(src.hips).sub(hip).multiplyScalar(1.12);
    center.y += .973;
    center.sub(pivot.clone().applyQuaternion(world(src.hips)));
    dst.root.position.copy(dst.root.parent.worldToLocal(center));
    // Lift penetrating soles only. Preserve the airborne phase of the sprint.
    const floor = Math.min(...['Hiking boot','Hiking boot010'].map(name=>{
      const sole = dst[name];
      sole.updateWorldMatrix(true,false);
      return sole.userData.bounds.clone().applyMatrix4(sole.matrixWorld).min.y;
    }));
    dst.root.position.y -= Math.min(0,floor);
    positions.push(...dst.root.position.toArray());
  }
  const tracks = links.map(({to},i)=>new T.QuaternionKeyframeTrack(to.name+'.quaternion',times,rotations[i]));
  tracks.push(new T.VectorKeyframeTrack('root.position',times,positions));
  return new T.AnimationClip(clip.name,clip.duration,tracks).toJSON();
});
const pose = Object.fromEntries(Object.entries(rest).map(([key,q])=>[key,q.toArray()]));
// Oppose the thumb across the handle in the same wrist frame as the grip.
dst.wristL.quaternion.copy(world(dst.wristL.parent).invert()).multiply(rest.wristL);
const thumb = [[22,-24,15],[36,-18,-9],[14,2,-18]].map((axis,i)=>{
  const joint = dst['finger1-'+(i+1)+'L'];
  const local = new T.Vector3(...axis).normalize().applyQuaternion(world(joint).invert());
  joint.quaternion.multiply(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),local));
  return joint.quaternion.toArray();
});
fs.writeFileSync(dir+'arjun-motion.json',JSON.stringify({pose,clips,thumb},(_,v)=>typeof v==='number'?+v.toFixed(7):v));
