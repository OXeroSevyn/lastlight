import * as T from 'three/webgpu';
import { LAKE, LEVEL, height, streamDistance } from './layout';
import { rng, smooth, noise } from './noise';
import { U } from '../gfx/world-uniforms';
import type { Sites } from './sites';
import type { RelayKey } from '../game/checkpoint';

function softTexture(cloud:boolean) {
  const c=document.createElement('canvas'); c.width=c.height=128;
  const g=c.getContext('2d')!,p=g.createImageData(128,128);
  for(let i=0;i<128*128;i++){
    const x=(i%128-64)/64,y=(Math.floor(i/128)-64)/64,r=Math.hypot(x,y);
    const f=cloud ? Math.max(0,1-r*r)**2*(.1+noise(x*3,y*3)*.68+noise(x*11,y*11)*.29)
      : (Math.exp(-r*5.8)*.94+.06*Math.exp(-r*r*3))*(1-smooth(.7,1,r));
    p.data.set([255,255,255,255*f],i*4);
  }
  g.putImageData(p,0,0);
  return new T.CanvasTexture(c);
}

// The same wind drives the canopy, the smoke and the gold leaves crossing the trail.
export class Valley {
  private readonly random=rng(7512);
  readonly porch=new T.PointLight(0xffad59,5,5.2,2);
  readonly porchGlow:T.Sprite;
  private readonly dummy=new T.Object3D();
  private readonly smoke:T.InstancedMesh;
  private readonly fans:T.InstancedMesh;
  private readonly motes:T.InstancedMesh;
  private readonly fireflies:T.InstancedMesh;
  private readonly mist:T.InstancedMesh;
  private readonly roost:T.InstancedMesh;
  private readonly seed=Array.from({length:148},()=>[this.random(),this.random(),this.random(),this.random()]);
  private readonly halos:T.Sprite[]=[];
  private readonly bolt:T.LineSegments<T.BufferGeometry,T.LineBasicMaterial>;
  private age=20;
  private readonly mistMat:T.MeshBasicMaterial;
  private readonly smokeMat:T.MeshBasicMaterial;
  readonly window:T.Sprite;
  private readonly sparks:T.InstancedMesh;
  private readonly mat=new T.Color();

  constructor(private readonly scene:T.Scene,private readonly floor:number,private readonly sites:Sites){
    const haze=softTexture(true),glow=softTexture(false);
    const batch=(geo:T.BufferGeometry,mt:T.Material,n:number)=>{
      const obj=new T.InstancedMesh(geo,mt,n);
      obj.instanceMatrix.setUsage(T.DynamicDrawUsage);obj.frustumCulled=false;
      this.scene.add(obj);return obj;
    };
    const quad=new T.PlaneGeometry();
    this.mistMat=new T.MeshBasicMaterial({transparent:true,map:haze,opacity:.11,depthWrite:false});
    this.smokeMat=this.mistMat.clone();
    this.mist=batch(quad,this.mistMat,51);
    this.motes=batch(quad,new T.MeshBasicMaterial({map:glow,color:0xa2e8d8,transparent:true,depthWrite:false,blending:T.AdditiveBlending}),96);
    this.fireflies=batch(quad,new T.MeshBasicMaterial({map:glow,color:new T.Color(4,5.2,.8),transparent:true,blending:T.AdditiveBlending,depthWrite:false}),72);
    this.smoke=batch(quad,this.smokeMat,28);
    this.sparks=batch(quad,new T.MeshBasicMaterial({color:new T.Color(6,1.9,.31),transparent:true,map:glow,depthWrite:false,blending:T.AdditiveBlending}),28);
    const sprite=(p:T.Vector3,w:number,color:number)=>{
      const s=new T.Sprite(new T.SpriteMaterial({map:glow,color,transparent:true,blending:T.AdditiveBlending,depthWrite:false,fog:false}));
      s.position.copy(p);s.scale.set(w,w,1);scene.add(s);return s;
    };
    this.porch.position.set(2.43,floor+1.94,3.21);scene.add(this.porch);
    this.porchGlow=sprite(new T.Vector3(2.46,floor+2.02,3.24),1.64,0xffab4b);this.porchGlow.material.opacity=.64;
    this.window=sprite(new T.Vector3(-1.27,floor+1.51,2.71),2.2,0xff922e);
    for(const r of [sites.A,sites.B,sites.C])this.halos.push(sprite(r.top,3,0xff3412));
    // Fan-shaped, folded blades, including the central notch and petiole.
    const blade=new T.BufferGeometry();
    blade.setAttribute('position',new T.Float32BufferAttribute([
      0,0,0,-.42,.32,0,-.53,.59,.05,-.34,.8,.1,-.08,.87,.04,0,.7,0,.09,.86,-.02,.37,.82,.09,.54,.56,.08,.44,.32,0,-.02,0,0,.02,0,0,0,-.46,.07
    ],3));blade.setIndex([0,1,2,0,2,3,0,3,4,0,4,5,0,5,6,0,6,7,0,7,8,0,8,9,10,11,12]);blade.computeVertexNormals();
    this.fans=batch(blade,new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.84}),this.seed.length);
    this.fans.receiveShadow=true;
    this.seed.forEach(([a,b],i)=>this.fans.setColorAt(i,this.mat.setHSL(.074+.055*a,.57+.29*b,.33+.23*b)));
    // Low silhouette of the crows. Wing pairs hinge independently around the spine.
    const wing=new T.BufferGeometry();
    wing.setAttribute('position',new T.Float32BufferAttribute([0,0,-.16,.3,.05,-.12,.62,-.035,.12,.35,0,.05,0,0,.21],3));
    wing.setIndex([0,1,3,1,2,3,0,3,4]);
    this.roost=batch(wing,new T.MeshBasicMaterial({color:0x121b21,side:T.DoubleSide}),18);
    this.bolt=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:new T.Color(9,11,15),transparent:true,depthWrite:false,fog:false}));
    this.bolt.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(768*6),3));
    this.bolt.geometry.setDrawRange(0,0);this.bolt.frustumCulled=false;scene.add(this.bolt);
  }

  strike(camera:T.PerspectiveCamera){
    const r=this.random, a=-camera.rotation.y+(r()-.5)*.95;
    const start=camera.position.clone().add(new T.Vector3(Math.sin(a)*175,122,-Math.cos(a)*175));
    const attr=this.bolt.geometry.getAttribute('position');
    let i=0;
    const branch=(p:T.Vector3,n:number,lean:number,depth:number)=>{
      for(let k=0;k<n&&i<1534;k++){
        attr.setXYZ(i++,p.x,p.y,p.z);
        p.x+=(r()-.5)*3.7+lean;p.y-=.65+r()*1.55;p.z+=(r()-.5)*3;
        attr.setXYZ(i++,p.x,p.y,p.z);
        if(depth<2&&r()<.085)branch(p.clone(),Math.ceil((n-k)*.42),r()>.5?1.45:-1.45,depth+1);
      }
    };
    branch(start,110,r()-.5,0);
    attr.needsUpdate=true;this.bolt.geometry.setDrawRange(0,i);this.age=0;
  }

  update(camera:T.PerspectiveCamera,dt:number,levels:Record<RelayKey,number>,fire:number,stove:number,storm:number,calm:boolean){
    const t=U.time.value, wind=U.wind.value,eye=camera.position,d=this.dummy;
    this.age+=dt;this.bolt.visible=this.age<.34&&!calm;
    this.bolt.material.opacity=Math.exp(-this.age*9)*(.7+.29*Math.cos(this.age*63));
    this.porch.intensity=4.2+storm*4.5+Math.sin(t*11)*.08;
    this.window.material.opacity=eye.z>2.72?.3+stove*.29:0;
    this.halos.forEach((s,i)=>{
      const on=levels[(['A','B','C'] as const)[i]]===2;
      s.material.color.setHex(on?0x63ff9d:0xff4211);
      s.material.opacity=(on?.92:.5+.44*Math.sin(t*2.6))*(1-smooth(85,215,s.position.distanceTo(eye)));
      s.scale.setScalar(2.2+Math.min(3,s.position.distanceTo(eye)*.022));
    });
    const put=(obj:T.InstancedMesh,i:number)=>{d.updateMatrix();obj.setMatrixAt(i,d.matrix)};
    const face=()=>{d.quaternion.copy(camera.quaternion)};
    for(let i=0;i<22;i++){
      const [a,b,c,k]=this.seed[i];
      const x=(a-.5)*200+Math.sin(t*.038+i)*9,z=(b-.5)*190;
      d.position.set(x,height(x,z)+1.65+1.3*c,z);face();
      const w=smooth(9,28,d.position.distanceTo(eye));
      d.scale.set((27+k*24)*w,(3.5+4*c)*w,1);put(this.mist,i);
    }
    // Low banks drift across the lake independently of the high forest haze.
    for(let i=22;i<51;i++){
      const [a,b,c,k]=this.seed[i],u=t*(.014+wind*.012)+k*6;
      d.position.set(LAKE.x+(a-.5)*140+Math.sin(u)*16,LEVEL+.64+c*.73,LAKE.z+(b-.5)*76+Math.cos(u)*6);
      face();d.rotateZ(.035*Math.sin(u));
      const w=smooth(3,17,d.position.distanceTo(eye));
      d.scale.set((31+k*33)*w,(2.8+3*c)*w,1);put(this.mist,i);
    }
    this.motes.visible=eye.y<LEVEL && eye.z>100 && !calm;
    if(this.motes.visible){
      for(let i=0;i<96;i++){
        const [a,b,c,k]=this.seed[i];
        const wrap=(x:number)=>x-9*Math.floor(x/9+.5);
        const x=wrap(9*a-eye.x+t*.13),z=wrap(9*b-eye.z),y=wrap(9*c-eye.y+t*(.13+k*.17));
        d.position.set(eye.x+x,eye.y+y,eye.z+z);
        face();d.scale.setScalar(.06*(1-smooth(2,4.5,Math.hypot(x,y,z))));
        put(this.motes,i);
      }
      this.motes.instanceMatrix.needsUpdate=true;
    }
    this.fireflies.visible=!calm && storm<.72;
    if(this.fireflies.visible){
      for(let i=0;i<72;i++){
        const [a,b,c,k]=this.seed[i],u=t*.92+i;
        const x=a*30+Math.round(eye.x/30-a)*30+Math.sin(u)*.62;
        const z=b*30+Math.round(eye.z/30-b)*30+Math.cos(u*.72)*.39;
        d.position.set(x,Math.max(height(x,z),LEVEL)+.52+c*1.65+Math.sin(u*1.7)*.24,z);
        const r=d.position.distanceTo(eye);
        const pulse=Math.max(0,Math.sin(2.7*u+k*7))**3;
        const bright=(Math.abs(x)<3.7&&Math.abs(z)<5)?0:smooth(1,4,r)*(1-smooth(10,14,r))*smooth(.02,.25,storm)*(1-smooth(.49,.72,storm));
        face();d.scale.setScalar(.145*pulse*bright);put(this.fireflies,i);
      }
      this.fireflies.instanceMatrix.needsUpdate=true;
    }
    this.mistMat.color.copy(U.fogColor.value).multiplyScalar(1.13);this.mistMat.opacity=.14+storm*.2;
    this.mist.instanceMatrix.needsUpdate=true;
    this.smokeMat.color.copy(U.fogColor.value).multiplyScalar(.65+storm*.2);this.smokeMat.opacity=.24+stove*.16;
    this.smoke.visible=Math.hypot(eye.x,eye.z)<92;
    this.sparks.visible=fire>.01;
    for(let i=0;i<28;i++){
      const [a,b,c]=this.seed[i];
      const f=(t*.146+i/28)%1;
      d.position.set(2.38+f*(.7+wind*f*9)+f*Math.sin(t*1.4+a*4)*.44,this.floor+4.32+f*(4.4+b),-1.95+wind*f*2+c*f*.66);
      face();d.rotateZ(f*3+a*5);d.scale.setScalar((.38+f*3.7)*(1-smooth(.56,1,f)));put(this.smoke,i);
      if(this.sparks.visible){
        const v=(t*(.42+b*.38)+c)%1;
        d.position.copy(this.sites.fire.at);d.position.x+=(a-.5)*.55+v*v*wind;d.position.y+=v*(.9+b);d.position.z+=(b-.5)*.55+v*.18;
        face();d.scale.setScalar(.085*(1-v)*Math.min(1,fire*5));put(this.sparks,i);
      }
    }
    this.smoke.instanceMatrix.needsUpdate=true;this.sparks.instanceMatrix.needsUpdate=true;
    this.fans.visible=!calm;
    if(!calm){
      const wrap=(n:number)=>n-32*Math.floor(n/32+.5);
      this.seed.forEach(([a,b,c,k],i)=>{
        const f=(t*(.074+.024*c)+k)%1;
        const dx=wrap(a*32+U.rainDrift.value*.43+Math.sin(t*1.36+i)*.55-eye.x);
        const dz=wrap(b*32+U.rainDrift.value*.21+Math.cos(t*1.56+i)*.55-eye.z);
        const x=eye.x+dx,z=eye.z+dz,y=height(x,z)+(1-f)*11;
        const dry=Math.abs(x)<3.8&&z<5.3&&z>-3.3&&y<this.floor+4.4;
        const w=dry||streamDistance(x,z)<2?0:smooth(.4,2,Math.hypot(dx,dz))*(1-smooth(12,16,Math.max(Math.abs(dx),Math.abs(dz))))*smooth(0,.06,f)*(1-smooth(.95,1,f));
        d.position.set(x,y,z);d.rotation.set(1.3+Math.sin(t*3+i),i+t*1.24,t*(2+c*3)+a*13);
        d.scale.setScalar(w*(.065+.077*b));put(this.fans,i);
      });
      this.fans.instanceMatrix.needsUpdate=true;
    }
    this.roost.visible=storm<.79&&!calm;
    for(let i=0;i<9;i++){
      const [a,b,c]=this.seed[i],u=t*.106+i*.032;
      const flap=Math.sin(18*t+i*5)*.67*Math.max(0,Math.sin(t*1.6+i))+.14;
      if(i<5)d.position.set(-25+Math.cos(u)*39+a*9,85+b*5+Math.sin(u*3),-22+Math.sin(u)*35+c*8);
      else d.position.set(LAKE.x+Math.cos(u)*47+a*8,LEVEL+8+b*4+Math.sin(u*4)*2,LAKE.z+Math.sin(u)*35+c*7);
      for(let j=0;j<2;j++){
        d.rotation.set(j*Math.PI,-u+j*Math.PI,j?-flap:flap,'YXZ');d.scale.setScalar(1);put(this.roost,i*2+j);
      }
    }
    this.roost.instanceMatrix.needsUpdate=true;
  }
}
