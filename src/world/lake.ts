import * as THREE from 'three/webgpu';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { surface, plain } from '../gfx/materials';
import { createPortableSpectrum } from '../vendor/sierra/portable-spectrum.js';
import { lakeModes,lakeSwell } from '../vendor/sierra/lake-swell.js';
import { LEVEL, PIER, LAKE, height, shore } from './layout';
import { rng } from './noise';
import type { Builder } from './builder';

// Matched to the signed shore field in layout. Leave the approach open for
// the capsule and keep the structural deck separate from the slatted surface.
export function buildPier(b:Builder){
  const oak=surface('weathered_planks',{scale:1.7,tint:0xe4d2bd});
  const grey=surface('wood_planks_grey',{scale:1.4,tint:0xbeb8af});
  const iron=surface('rusty_metal_04',{scale:.9,tint:0x62554a,metal:.7});
  const rope=plain(0x9d8261), paint=plain(0xe8a449);
  b.origin(PIER.x,LEVEL,PIER.z);
  b.solid(2.56,.24,16,0,.41,4);
  for(let i=0;i<64;i++){
    b.box(i%4===1?grey:oak,2.56,.12,.243,0,.47,-3.875+i*.25,{bevel:.008});
    for(const s of [-1,1])b.box(iron,.026,.008,.027,s*1.03,.532,-3.875+i*.25);
  }
  for(const s of [-1,1]){
    b.box(grey,.17,.24,16,s*1.03,.30,4);
    for(let j=0;j<6;j++){
      const z=-3.25+j*3,x=s*1.26;
      b.rod(oak,.114,[x,-3.5,z],[x,1.21,z],12);
      b.rod(iron,.121,[x,1.19,z],[x,1.24,z],12);
      b.rod(paint,.116,[x,1.06,z],[x,1.13,z],12);
      b.solid(.21,.79,.21,x,.9,z);
      if(j<5){
        const sag=(u:number):[number,number,number]=>[x,1-.23*Math.sin(u*Math.PI),z+3*u];
        for(let k=0;k<9;k++)b.rod(rope,.019,sag(k/9),sag((k+1)/9),6);
      }
    }
  }
  b.origin(0,0,0);
}

// Sierra Water (Rehan, MIT). One two-band 64² FFT supplies both the
// displacement map and normal slopes. Its CPU probe also drives the buoys.
export function buildLake(scene:THREE.Scene) {
  const sea=createPortableSpectrum({capabilities:{getMaxAnisotropy:()=>2}});
  const swell=lakeSwell();
  sea.update(0);
  const clock=T.uniform(0),power=T.uniform(.65);
  const geom=new THREE.PlaneGeometry(202,128,404,256);
  geom.rotateX(-Math.PI/2);geom.translate(LAKE.x,0,LAKE.z);
  const p=geom.getAttribute('position'),depth=new Float32Array(p.count);
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i);
    depth[i]=shore(x,z)>3?-1:LEVEL-height(x,z);
  }
  geom.setAttribute('lakeDepth',new THREE.BufferAttribute(depth,1));
  const m=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide});
  const water=new THREE.Mesh(geom,m);
  water.name='Mirror Lake · Sierra Water';water.position.y=LEVEL;water.renderOrder=2;
  scene.add(water);
  const mirror=T.reflector({resolutionScale:.42,bounces:false});
  mirror.target.rotation.x=-Math.PI/2;
  water.add(mirror.target);
  const patch=(q:N,period:number)=>q.div(period).add(.5/64);
  const local=T.positionLocal.xz;
  const d=T.attribute('lakeDepth','float');
  const fade=T.smoothstep(.01,.75,d);
  let rise=T.texture(sea.height,patch(local,26.4)).level(0).r;
  for(const mode of lakeModes){
    const phase=T.dot(local,T.vec2(mode.x,mode.z)).add(mode.f).sub(clock.mul(mode.omega));
    rise=rise.add(T.cos(phase).mul(mode.a));
  }
  m.positionNode=T.positionLocal.add(T.vec3(0,rise.mul(power).mul(fade),0));
  const q=T.positionWorld.xz, bed=T.varying(d);
  const dist=T.length(T.cameraPosition.sub(T.positionWorld)).toVar();
  const long=T.texture(sea.texture,patch(q,26.4)).rg;
  const fine=T.texture(sea.texture,patch(q,5.82)).ba;
  let slope=long.sub(.5).add(fine.sub(.5).mul(.7)).div(2.2);
  for(const mode of lakeModes){
    const phase=T.dot(q,T.vec2(mode.x,mode.z)).add(mode.f).sub(clock.mul(mode.omega));
    slope=slope.add(T.vec2(mode.x,mode.z).mul(T.sin(phase)).mul(mode.a));
  }
  const rain=T.mx_noise_vec3(T.vec3(q.mul(9),clock.mul(8))).xy.mul(U.rain).mul(.065);
  // Each wading step leaves a short-lived expanding wave in world space.
  const pulses=Array.from({length:4},()=>T.uniform(new THREE.Vector3(0,0,-20)));
  let pulseIndex=0;
  let wake=T.vec2(0);
  for(const pulse of pulses){
    const offset=q.sub(pulse.xy),r=offset.length(),age=clock.sub(pulse.z).max(0);
    const front=r.sub(age.mul(1.7));
    const wave=T.sin(front.mul(21)).mul(T.smoothstep(0,.43,front.abs()).oneMinus())
      .mul(T.smoothstep(.03,1.8,age).oneMinus()).mul(.125);
    wake=wake.add(offset.div(r.add(.03)).mul(wave));
  }
  const foam=T.smoothstep(.015,.22,wake.length()).mul(T.mx_noise_float(T.vec3(q.mul(19),clock.mul(2))).add(.36).clamp(0,1));
  const tilt=slope.mul(power).add(rain).add(wake).toVar();
  const normal=T.normalize(T.vec3(tilt.x,1,tilt.y)).toVar();
  const view=T.normalize(T.cameraPosition.sub(T.positionWorld));
  const facing=T.dot(normal,view).clamp(0,1);
  const fresnel=facing.oneMinus().pow(3.6).mul(.78).add(.15);
  const uv=T.screenUV.flipX().add(tilt.mul(T.vec2(.19,.32)).mul(T.smoothstep(4,105,dist).mul(.62).oneMinus())).clamp(.002,.998);
  mirror.uvNode=uv;
  const deep=T.smoothstep(.12,3.4,bed);
  const tint=T.mix(T.vec3(.055,.217,.174),T.vec3(.009,.052,.074),deep)
    .mul(U.skyDim.mul(.75).add(.25)).toVar();
  const glitter=T.dot(normal,T.normalize(view.add(U.sunDir))).clamp(0,1).pow(560).mul(2.4);
  const lace=T.smoothstep(.035,.32,bed).oneMinus().mul(T.smoothstep(.01,.09,bed))
    .mul(T.mx_noise_float(T.vec3(q.mul(2),clock.mul(.4))).add(.35).clamp(0,1));
  m.colorNode=T.mix(tint,mirror.rgb,fresnel.mul(T.step(LEVEL,T.cameraPosition.y))).add(U.sunColor.mul(glitter)).add(lace.mul(.26)).add(foam.mul(.38));
  m.opacityNode=T.smoothstep(-.04,.15,bed).mul(T.mix(.53,.995,T.max(deep,fresnel)));
  const rust=plain(0xd64819),ivory=plain(0xe5d9ad),steel=plain(0x2c3231,.48,.49);
  const floats:THREE.Group[]=[];
  for(const [x,z] of [[9,142],[21,143],[31,150],[-5,148],[-25,153],[-61,143],[46,163],[-3,195]]){
    const float=new THREE.Group();float.position.set(x,LEVEL,z);
    for(const [y,ra,rb,h,mat] of [[.025,.17,.26,.28,rust],[.22,.17,.17,.11,ivory],[.34,.105,.17,.13,rust],[.45,.035,.035,.13,steel]] as const){
      const part=new THREE.Mesh(new THREE.CylinderGeometry(ra,rb,h,14),mat);
      part.position.y=y;float.add(part);
    }
    scene.add(float);floats.push(float);
  }
  // Sparse stands of rushes in the sheltered shallows.
  const random=rng(814), blades:number[]=[];
  for(let i=0;i<5200;i++){
    const a=random()*Math.PI*2, x=LAKE.x+Math.cos(a)*(85+random()*17-8.5),z=LAKE.z+Math.sin(a)*(51+random()*12-6);
    const bank=shore(x,z);
    if(bank<-.95||bank>1.1||Math.abs(x-PIER.x)<5||Math.cos(x*.36+z*.51)<.08)continue;
    for(let j=0;j<35;j++){
      const u=x+random()*1.6-.8,v=z+random()*1.6-.8,y=height(u,v)-.06,h=.27+random()*.62;
      blades.push(u-.018,y,v,u+.018,y,v+.019,u+random()*.27-.07,y+h,v+random()*.18);
    }
  }
  const reeds=new THREE.BufferGeometry();
  reeds.setAttribute('position',new THREE.Float32BufferAttribute(blades,3));reeds.computeVertexNormals();
  scene.add(new THREE.Mesh(reeds,new THREE.MeshStandardNodeMaterial({color:0x857735,side:THREE.DoubleSide})));
  let time=-10;
  function sample(x:number,z:number) {
    return LEVEL+power.value*(sea.heightAt(x,z)+swell.heightAt(x,z,190,clock.value,0));
  }
  function update(camera:THREE.Camera,quality:string,feet:THREE.Vector3){
    water.visible=camera.position.z>10 && Math.abs(camera.position.x-LAKE.x)<235;
    if(!water.visible)return;
    const t=U.time.value;
    if(t>=time && t-time<(quality==='low'?1/18:1/40))return;
    time=t;clock.value=t;
    const last=pulses[(pulseIndex+3)%4].value;
    if(feet.y>LEVEL-1.73 && feet.y<LEVEL-.025 && shore(feet.x,feet.z)<0 &&
       Math.hypot(last.x-feet.x,last.y-feet.z)>.46){
      pulses[pulseIndex].value.set(feet.x,feet.z,t);
      pulseIndex=(pulseIndex+1)%4;
    }
    power.value=.56+Math.min(1.4,U.wind.value)*.68+U.rain.value*.18;
    sea.update(t);
    for(const buoy of floats){
      const {x,z}=buoy.position;
      buoy.position.y=sample(x,z);
      buoy.rotation.z=Math.atan2(sample(x+.28,z)-sample(x-.28,z),.56);
      buoy.rotation.x=Math.atan2(sample(x,z-.28)-sample(x,z+.28),.56);
    }
  }
  return {update,water,sample,floats};
}
