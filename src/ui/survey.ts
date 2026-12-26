import { SHAFT, TRAILS, STREAM, BRIDGE, height, SHED, CAMP, CACHE, RELAY_A, RELAY_B, RELAY_C, PLAY, PIER, LAKE, shore } from '../world/layout';
import { rng } from '../world/noise';
import { relays, type RelayKey } from '../game/checkpoint';

type Point = { x:number; z:number };
export interface Mark extends Point { name:string; task:string; key:RelayKey|null; /** The exact thing to look at. */ at?:{x:number;y:number;z:number}; tag?:string }
const ink='#122329', gold='#ffc573', chalk='#f8edd6', mint='#95e5b4';
const size=960, scale=420/PLAY;
const px=(x:number)=>480+x*scale;
const face=' "B612 Mono",monospace';

// Draw the height survey once. March every two metres of elevation, with hill shading.
function survey(){
  const c=document.createElement('canvas');c.width=c.height=size;
  const g=c.getContext('2d')!, img=g.createImageData(size,size), roll=rng(91);
  const heights=new Float32Array(size*size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++)
    heights[y*size+x]=height((x-480)/scale,(y-480)/scale);
  for(let i=0;i<heights.length;i++){
    const h=heights[i], dx=h-(heights[i-1]??h), dy=h-(heights[i-size]??h);
    const shade= Math.max(-14,Math.min(18,(dx+dy)*115))+roll()*7;
    const level=Math.round(h/2)*2, line=Math.max(0,1-Math.abs(h-level)/Math.max(.006,Math.hypot(dx,dy)*1.1));
    const v=shade+line*(level%10===0?52:22);
    img.data.set([25+v,49+v,53+v,255],4*i);
  }
  g.putImageData(img,0,0);
  g.strokeStyle='#cde5cf25';g.lineWidth=1;
  for(let i=-250;i<=250;i+=50){
    g.beginPath();g.moveTo(px(i),0);g.lineTo(px(i),size);g.moveTo(0,px(i));g.lineTo(size,px(i));g.stroke();
  }
  function path(pts:number[][],color:string,width:number){
    g.beginPath();for(const [x,z] of pts)g.lineTo(px(x),px(z));
    g.lineWidth=width;g.strokeStyle=color;g.stroke();
  }
  path(STREAM,'#112d39',12);path(STREAM,'#588896',8);path(STREAM,'#a3d4ce88',1);
  for(let y=625;y<900;y++)for(let x=260;x<665;x++){
    const d=shore((x-480)/scale,(y-480)/scale);
    if(d>0)continue;
    g.fillStyle=d>-.9?'#bad4c7':d>-4?'#5b979b':d>-10?'#397581':'#285769';
    g.fillRect(x,y,1,1);
  }
  g.lineCap='round';
  for(const pts of TRAILS){path(pts,ink,5);path(pts,'#decca0',2)}
  g.save();g.translate(px(BRIDGE.x),px(BRIDGE.z));g.rotate(.46);
  g.fillStyle=ink;g.fillRect(-19,-9,38,18);g.fillStyle=chalk;g.fillRect(-18,-6,36,4);g.fillRect(-18,2,36,4);g.restore();
  g.strokeStyle='#efd6a57a';g.setLineDash([4,10]);g.strokeRect(60,60,840,840);g.setLineDash([]);
  g.fillStyle=chalk;g.textAlign='center';g.font='bold 21px'+face;
  g.fillText('N',862,100);g.beginPath();g.moveTo(862,109);g.lineTo(875,157);g.lineTo(862,145);g.lineTo(849,157);g.closePath();g.fill();
  g.fillRect(79,866,25*scale,3);g.fillRect(79,860,2,9);g.fillRect(79+25*scale,860,2,9);g.fillText('25 m',122,850);
  return c;
}

export class Survey {
  private base?:HTMLCanvasElement;
  draw(canvas:HTMLCanvasElement,player:Point,yaw:number,goal:Mark,relay:Record<RelayKey,number>,bearings=false){
    if(!this.base)this.base=survey();
    canvas.width=canvas.height=size;
    const g=canvas.getContext('2d')!;g.drawImage(this.base,0,0);
    function point(p:Point,r:number,color:string,fill=false){
      g.beginPath();g.arc(px(p.x),px(p.z),r,0,2*Math.PI);
      if(fill){g.fillStyle=color;g.fill()}else{g.strokeStyle=color;g.lineWidth=3;g.stroke()}
    }
    function label(p:Point,name:string,offset:number,color=chalk){
      g.font='bold 23px'+face;g.textAlign='center';g.lineJoin='round';g.lineWidth=8;g.strokeStyle=ink;
      const x=px(p.x),y=px(p.z)+offset;
      g.strokeText(name,x,y);g.fillStyle=color;g.fillText(name,x,y);
    }
    g.setLineDash([5,9]);g.strokeStyle=gold;g.lineWidth=3;g.beginPath();g.moveTo(px(player.x),px(player.z));g.lineTo(px(goal.x),px(goal.z));g.stroke();g.setLineDash([]);
    if(bearings){
      const c={x:px(SHAFT.x),y:px(SHAFT.z)};
      for(const p of [RELAY_A,RELAY_B,RELAY_C]){
        const x=px(p.x),y=px(p.z),dx=c.x-x,dy=c.y-y,l=Math.hypot(dx,dy);
        g.strokeStyle=ink;g.lineWidth=7;g.beginPath();g.moveTo(x,y);g.lineTo(c.x+dx/l*46,c.y+dy/l*46);g.stroke();
        g.strokeStyle='#ff8a63';g.lineWidth=3;g.stroke();
      }
      label({x:SHAFT.x+36,z:SHAFT.z},'Old north shaft',-14,'#ffb08f');
    }
    for(const [spot,name,dy] of [[SHED,'Tool shed',44],[CACHE,'North cache',-24],[CAMP,'Camp',38],[{x:0,z:0},'Station',-30]] as const){
      const x=px(spot.x),y=px(spot.z);
      g.fillStyle=chalk;g.beginPath();g.moveTo(x-12,y);g.lineTo(x,y-12);g.lineTo(x+12,y);g.lineTo(x+10,y+10);g.lineTo(x-10,y+10);g.fill();
      label(spot,name,dy);
    }
    label({x:BRIDGE.x-13,z:BRIDGE.z},'Bridge',37);
    label({x:LAKE.x+10,z:LAKE.z},'MIRROR LAKE',9);
    point(PIER,6,gold,true);label({x:PIER.x+22,z:PIER.z},'Pier',-9,gold);
    relays.forEach((k,i)=>{
      const p=[RELAY_A,RELAY_B,RELAY_C][i],color=relay[k]===2?mint:chalk;
      point(p,22,ink,true);point(p,21,color);
      label(p,k,8,color);
    });
    point(goal,32,gold);
    if(Math.hypot(player.x-goal.x,player.z-goal.z)>9)point(goal,5,gold,true);
    g.translate(px(player.x),px(player.z));g.rotate(-yaw);
    g.beginPath();g.moveTo(0,-26);g.lineTo(15,18);g.lineTo(0,11);g.lineTo(-15,18);g.closePath();
    g.strokeStyle=ink;g.lineWidth=7;g.stroke();g.fillStyle=gold;g.fill();
  }
}
