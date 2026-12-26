import * as T from 'three/webgpu';
import type { Player } from '../game/player';

// A fixed pool of paired tread stamps, aligned to the local ground plane.
export class Tracks {
  private marks:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>[]=[];
  private next=0;
  private up=new T.Vector3(0,1,0);
  private normal=new T.Vector3();
  constructor(scene:T.Scene){
    const c=document.createElement('canvas');
    c.width=64;c.height=144;
    const g=c.getContext('2d')!;
    g.fillStyle='white';
    g.beginPath();g.roundRect(6,3,52,85,24);g.roundRect(9,94,46,46,11);g.fill();
    g.globalCompositeOperation='destination-out';
    for(let i=0;i<12;i++)g.clearRect(0,8+i*11,64,3);
    g.clearRect(28,0,6,144);
    const map=new T.CanvasTexture(c);
    const geo=new T.PlaneGeometry(.145,.32).rotateX(-Math.PI/2);
    for(let i=0;i<36;i++){
      const m=new T.Mesh(geo,new T.MeshBasicMaterial({map,color:0x21180e,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
      scene.add(m);m.visible=false;this.marks.push(m);
    }
  }
  reset(){for(const m of this.marks)m.visible=false}
  stamp(p:Player){
    const sign=this.next%2?1:-1, yaw=p.bodyYaw;
    const x=p.feet.x+sign*.115*Math.cos(yaw), z=p.feet.z-sign*.115*Math.sin(yaw);
    const h=p.support(x,z);
    if(!h || h.box || Math.abs(h.y-p.feet.y)>.18)return;
    const m=this.marks[this.next++%this.marks.length];
    m.position.set(x,h.y+.009,z);
    m.quaternion.setFromUnitVectors(this.up,this.normal.copy(h.normal).normalize());
    m.rotateY(yaw-sign*.09);m.visible=true;m.material.opacity=.25+p.mud*.49;
  }
  update(dt:number,rain:number){
    for(const m of this.marks)if(m.visible){
      m.material.opacity-=dt*(.015+rain*.084);
      if(m.material.opacity<=0)m.visible=false;
    }
  }
}
