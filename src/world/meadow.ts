// Adapted from patch/soil-and-grass a644e99, soil-studio/grass.js.
// Copyright 2026 mohamedachrefelouafi (Chiro Visuals) and Patch, MIT.
// Last Light uses a terrain heightfield and Three nodes rather than the
// original 20 m plot. Bake the resting arc once, then instance groups of blades.
import * as THREE from 'three/webgpu';
import { T } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { applyWet } from '../gfx/materials';
import { canopyShade } from './terrain';
import { PLAY, PIER, clearing, height, rockiness, shore, streamDistance, trailDistance } from './layout';
import { rng, fbm, smooth } from './noise';

export function meadowPoints(){
  const random=rng(7102), span=PLAY+4, spacing=.49;
  const field=new Float32Array(Math.ceil(2*span/spacing)**2*8);
  let k=0;
  for(let iz=-span;iz<span;iz+=spacing)for(let ix=-span;ix<span;ix+=spacing){
    const x=ix+random()*spacing, z=iz+random()*spacing;
    const edge=clearing(x,z),trail=trailDistance(x,z);
    if(edge<.5 || trail<1.82 || (Math.abs(x-PIER.x)<4 && Math.abs(z-PIER.z)<9))continue;
    const bank=shore(x,z), stream=streamDistance(x,z);
    if(bank<1.55 || stream<3.65)continue;
    const wet=Math.max(smooth(13,3,bank),smooth(12,4,stream));
    const fieldNoise=fbm(x/14,z/14,3,188);
    const patch=fieldNoise+.25*fbm(x/3,z/3,2,14)+.12*wet;
    const cover=smooth(-.26,.19,patch)*smooth(.44,.08,rockiness(x,z));
    if(random()>cover*.95)continue;
    const y=height(x,z);
    const gx=(height(x+.34,z)-height(x-.34,z))/.68;
    const gz=(height(x,z+.34)-height(x,z-.34))/.68;
    const growth=cover*smooth(.54,.21,Math.hypot(gx,gz))*smooth(1.8,3.8,trail)*smooth(.5,3,edge);
    if(growth<.05)continue;
    const dry=smooth(-.31,.41,fbm(x/18,z/18,3,712)+.19*fieldNoise-.32*wet);
    field[k++]=x;field[k++]=y-.045;field[k++]=z;
    field[k++]=(.38+.73*growth)*(.76+.33*random());
    field[k++]=random()*Math.PI*2;field[k++]=dry;field[k++]=gx;field[k++]=gz;
  }
  return field.slice(0,k);
}

// Identical first blades in both meshes keep the outline stable at the LOD seam.
export function meadowBlades(far:boolean){
  const random=rng(452), positions:number[]=[],normals:number[]=[], roots:number[]=[],uv:number[]=[],indices:number[]=[];
  const segments=far?2:4;
  for(let i=0;i<(far?13:46);i++){
    const angle=random()*6.283, radius=.41*Math.sqrt(random());
    const rx=radius*Math.cos(angle),rz=radius*Math.sin(angle);
    const yaw=random()*6.283, cy=Math.cos(yaw),sy=Math.sin(yaw);
    const h=.7+random()*.6,w=(.8+random()*.5)*.033*(far?2.3:1);
    const arc=1.14*(.6+random()*.8), tint=random(),phase=random()*6.283;
    for(let j=0;j<=segments;j++){
      const t=j/segments,a=t*arc;
      const y=h*Math.sin(a)/arc,z=h*(1-Math.cos(a))/arc;
      const half=.5*w*(1-t)*(.7+.3*(1-t));
      for(const x of [-half,half]){
        positions.push(x*cy+z*sy,y,-x*sy+z*cy);
        normals.push(Math.cos(a)*sy,-Math.sin(a),Math.cos(a)*cy);
        roots.push(rx,rz,phase);uv.push(tint,t);
      }
      if(j){
        const n=positions.length/3-4;
        indices.push(n,n+1,n+2);
        if(j<segments)indices.push(n+2,n+1,n+3);
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geo.setAttribute('rootPhase',new THREE.Float32BufferAttribute(roots,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);
  return geo;
}

export function meadowMaterial(far:boolean){
  const mat=new THREE.MeshStandardNodeMaterial({side:THREE.DoubleSide});
  mat.name=far?'Meadow · distant':'Meadow · near';
  const a=T.attribute('iA','vec4'),b=T.attribute('iB','vec4'),blade=T.attribute('rootPhase','vec3');
  const t=T.uv().y, s=T.sin(b.x),c=T.cos(b.x);
  const root=T.vec2(blade.x.mul(c).add(blade.y.mul(s)),blade.y.mul(c).sub(blade.x.mul(s)));
  const base=a.xz.add(root),gy=a.y.add(T.dot(b.zw,root));
  const dist=T.distance(a.xz,U.eye.xz);
  const fade=T.smoothstep(far?38:12,far?53:18,dist).oneMinus();
  const dir=T.vec2(.92,.392);
  const phase=T.dot(base,dir).mul(.72).add(U.windPhase.mul(1.8)).add(blade.z.mul(.13));
  const gust=T.sin(phase).mul(.6).add(T.sin(phase.mul(.5).add(1.7)).mul(.4));
  const flutter=T.sin(U.time.mul(8).add(blade.z.mul(3))).mul(.15);
  const sway=gust.add(flutter).mul(U.wind.mul(.39).add(.095));
  const offset=base.sub(U.eye.xz), radius=offset.length();
  const push=offset.div(radius.add(.05)).mul(T.smoothstep(.05,.84,radius).oneMinus());
  const bend=dir.mul(sway).add(push.mul(.51)).mul(t.mul(t));
  const p=T.positionGeometry;
  const arc=T.vec2(p.x.mul(c).add(p.z.mul(s)),p.z.mul(c).sub(p.x.mul(s)));
  const scale=a.w.mul(fade);
  const xz=base.add(arc.add(bend).mul(scale));
  const y=gy.add(p.y.mul(scale).mul(push.length().mul(.47).oneMinus()));
  mat.positionNode=T.vec3(xz.x,y,xz.y);
  const n=T.normalGeometry;
  const facing=T.vec3(n.x.mul(c).add(n.z.mul(s)),n.y.abs().add(.85),n.z.mul(c).sub(n.x.mul(s)));
  mat.normalNode=T.transformNormalToView(T.normalize(T.varying(facing))).normalize();
  const dry=T.varying(b.y);
  const tip=T.mix(T.vec3(.157,.226,.054),T.vec3(.415,.291,.103),dry);
  const ground=T.mix(T.vec3(.019,.031,.008),T.vec3(.064,.045,.014),dry);
  const tone=T.mix(ground,tip,t).mul(T.uv().x.mul(.79).add(.6));
  const wet=applyWet(tone,T.float(.76),.8);
  mat.colorNode=wet.color;mat.roughnessNode=wet.rough;
  const shade=canopyShade().mul(.65).oneMinus();
  mat.aoNode=T.smoothstep(0,.45,t).mul(.55).add(.45).mul(shade);
  const back=T.dot(T.normalize(T.positionWorld.sub(T.cameraPosition)),U.sunDir).max(0).pow(3);
  mat.emissiveNode=tip.mul(back).mul(t).mul(shade).mul(U.sunColor).mul(.13);
  if(far)mat.maskNode=T.smoothstep(12,18,T.varying(dist)).greaterThan(T.interleavedGradientNoise(T.screenCoordinate.xy.add(U.dither)));
  return mat;
}

