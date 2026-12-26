import { Vector3 } from 'three/webgpu';
import type { Game, World } from '../game/game';
import { relays, parts, type RelayKey } from '../game/checkpoint';
import { Survey, type Mark } from './survey';
import { SHED, CAMP, CACHE } from '../world/layout';
import { clamp } from '../world/noise';
import voices from '../game/voices.json';
import './field.css';

const supply = ['Tool shed','West camp','North cache'];
const names = ['fuse','fuel can','cable spool'];
const tasks = ['Seat the fuse','Fill the tank','Connect the cable'];
const carrier = { A:87.6, B:102.4, C:94.8 };
const tapes = {
  A:voices['m-a'].text, B:voices['m-b'].text, C:voices['m-c'].text,
};
const label = (e:HTMLElement,text:string) => { if(e.textContent!==text)e.textContent=text; };
const radians=Math.PI/180;
const channel = (n:number)=>n.toFixed(1)+' MHz';

/** Paper survey and shortwave receiver share the same keyboard focus while the field is paused. */
export class Field {
  private readonly survey = new Survey();
  private readonly root = document.createElement('div');
  private readonly get = (s:string)=>this.root.querySelector<HTMLElement>('.'+s)!;
  private panel:'map'|'radio'|null=null;
  private focus:RelayKey='A';
  private band:RelayKey='A';
  private dial=97;
  private lock=0;
  private clock=0;
  private minimal=false;
  private pulse=0;
  private previous=0;
  private held=0;
  private lastBand='';
  private pos=0;
  private note='';
  private readonly tapeCanvas:HTMLCanvasElement;
  private readonly heading:HTMLCanvasElement;
  private readonly compass:HTMLElement;
  private readonly task:HTMLElement;
  private readonly guide:HTMLElement;
  private readonly needle:HTMLElement;
  private readonly extra:HTMLElement;
  private readonly pin:HTMLElement;
  private readonly targetPoint=new Vector3();
  private readonly thermal:HTMLElement;

  constructor(private readonly g:Game,private readonly w:World){
    this.root.className='fieldKit';
    this.root.innerHTML=`
    <div class="guide"><div class="aim" hidden></div><div class="thermal"></div>
      <div class="dispatch"><div class="channel"></div><div class="assignment"></div></div>
      <div class="compass"><canvas width="720" height="96"></canvas><i></i><span></span></div>
      <div class="fieldKeys"><span><b>M</b> Map</span><span><b>R</b> Radio <i></i></span></div>
    </div>
    <div class="bulletin" hidden></div>
    <div class="machine" hidden><div class="gauge"><i></i><b></b></div><p></p></div>
    <div class="desk" hidden>
      <div class="mapSheet">
        <canvas class="survey"></canvas>
        <div class="ledger">
          <div class="micro">Valley control &nbsp; / &nbsp; 07</div>
          <h2>Trail survey</h2><p class="weather"></p>
          <div class="routes"></div>
          <div class="mapTask"></div>
          <p class="mapLegend">Gold arrow · Your position<br>Dashed line · Direct bearing<br>Ivory lines · Trails</p>
          <div class="mapFoot"><b>1–3</b> Track &nbsp; <b>R</b> Radio &nbsp; <b>M</b> Close</div>
        </div>
      </div>
      <div class="receiver">
        <div class="micro">Station 07 &nbsp; / &nbsp; Monitor receiver</div>
        <div class="radioHead"><h2 class="bandName"></h2><strong class="readout"></strong></div>
        <canvas class="scope" width="1200" height="268"></canvas>
        <div class="statusLine"><i></i></div>
        <div class="signal"></div><p class="record"></p>
        <div class="mapFoot"><span><b>1–3</b> Relay</span><span><b>← →</b> Tune</span><span><b>E</b> Hold to record</span><span><b>R</b> Close</span></div>
      </div>
    </div>`;
    document.querySelector('.hud')!.append(this.root);
    this.tapeCanvas=this.get('scope') as HTMLCanvasElement;
    this.heading=this.get('compass canvas') as HTMLCanvasElement;
    this.guide=this.get('guide');this.task=this.get('assignment');this.compass=this.get('compass span');
    this.needle=this.get('compass i');this.extra=this.get('bulletin');
    this.pin=this.get('aim');this.thermal=this.get('thermal');
    for(const k of relays) {
      const row=document.createElement('div');row.innerHTML='<b></b><div><strong></strong><p></p></div><i></i>';this.get('routes').append(row);
      row.querySelector('b')!.textContent=String(relays.indexOf(k)+1);
    }
  }

  reset(){
    this.close();this.focus=this.band='A';this.pulse=this.previous=this.held=0;this.dial=97;
    this.extra.hidden=true;this.get('machine').hidden=true;this.guide.hidden=true;
  }
  track(item:typeof parts[number]) { this.focus=relays[parts.indexOf(item)]; }
  get open(){return !!this.panel}
  private close(){
    this.panel=null;this.get('desk').hidden=true;this.lock=0;
    this.root.parentElement!.classList.remove('reading');
    this.w.ui.fieldPause(false);
  }
  showMap(){
    this.panel='map'; this.panelChanged();this.drawMap();
  }
  private panelChanged(){
    this.root.parentElement!.classList.add('reading');this.get('desk').hidden=false;
    this.get('receiver').hidden=this.panel!=='radio';this.get('mapSheet').hidden=this.panel!=='map';
    this.w.ui.fieldPause(true);
    this.w.sound.play(this.panel==='map'?'paper':'static');
    this.lock=0;this.held=0;
  }
  private autoFocus(){
    const {items,relay}=this.g;
    if(relay[this.focus]===2) this.focus=relays.find((k,i)=>relay[k]!==2&&items[parts[i]]==='held')??relays.find(k=>relay[k]!==2)??'A';
  }
  private target(k:RelayKey):Mark{
    const {sites,cabin}=this.w,{relay,items}=this.g;
    const i=relays.indexOf(k),item=parts[i];
    if(this.g.done===3)return {x:cabin.radio.x,z:cabin.radio.z,name:'Station radio',task:'Transmit the warning',key:null};
    if(!relay[k] && items[item]==='world'){
      const p=sites[item].position,home=[SHED,CAMP,CACHE][i];
      const dropped = Math.hypot(p.x-home.x,p.z-home.z)>6;
      return {x:p.x,z:p.z,name:dropped?'Dropped part':supply[i],task:item==='coil'&&!this.g.crateOpen?'Open the crate':'Find the '+names[i],key:k};
    }
    const next=[sites.A.lever.position,sites.B.starterAt,sites.C.crank.position];
    const p=relay[k]?next[i]:[sites.A.slot,sites.B.cap,sites.C.socket][i];
    return {x:p.x,z:p.z,name:'Relay '+k,task:relay[k]?['Throw the switch','Pull starter · '+this.g.pullCount+'/4','Stabilise at 50 Hz'][i]:tasks[i],key:k};
  }
  private goal():Mark{ return this.g.story?.goal()??this.target(this.focus); }
  private drawMap(){
    const {player,atmosphere}=this.w,{relay,warmth,done}=this.g;
    this.autoFocus();
    const goal=this.goal();
    this.survey.draw(this.get('survey') as HTMLCanvasElement,player.feet,player.yaw,goal,relay,this.g.story.seen.has('cross'));
    const weather=atmosphere.storm;
    label(this.get('weather'),(weather>.78?'Thunderstorm':weather>.48?'Rain':weather>.22?'Overcast':'Clear')+'  /  Warmth '+Math.round(warmth*100)+'%');
    relays.forEach((k,i)=>{
      const row=this.get('routes').children[i] as HTMLElement;
      const m=this.target(k);
      row.className=relay[k]===2?'complete':goal.key===k?'marked':'';
      label(row.querySelector('strong')!,'Relay '+k+'  ·  '+['East','West','Ridge'][i]);
      label(row.querySelector('p')!,relay[k]===2?(this.g.tapes.has(k)?'Recording saved':'Online · tune radio'):m.name+' / '+m.task);
      label(row.querySelector('i')!,relay[k]===2?'✓':goal.key===k?'◆':'');
    });
    const distance=Math.round(Math.hypot(goal.x-player.feet.x,goal.z-player.feet.z));
    label(this.get('mapTask'),(done===3?goal.task:goal.name)+'  ·  '+distance+' m');
  }
  // Frozen menus consume only field keys. Swallow held interaction keys on the way back out.
  read(dt:number){
    const {input}=this.w;
    this.clock+=dt;
    this.autoFocus();
    let changed=false;
    if(input.took('KeyH'))this.minimal=!this.minimal;
    // The survey ends at the valley, and with a rifle in hand R reloads it first
    const st=this.g.story;
    if(st.urban){input.pressed.delete('KeyM');input.pressed.delete('KeyR');}
    const reload=!this.panel&&st.weapon.up&&(st.danger||(st.weapon.rounds<10&&st.weapon.spare>0));
    const key=input.took('KeyM')?'map':!reload&&input.took('KeyR')?'radio':null;
    if(key){
      if(this.panel===key){
        this.close();input.pressed.clear();input.down.delete('KeyE');input.dx=input.dy=0;
        return true;
      }
      this.panel=key;this.panelChanged();changed=true;
      if(key==='radio') this.band=relays.find(k=>this.g.relay[k]===2&&!this.g.tapes.has(k))??relays.find(k=>this.g.relay[k]===2)??this.focus;
    }
    relays.forEach((k,i)=>{
      if(!input.took('Digit'+(i+1)))return;
      if(this.panel==='radio'){this.band=k;this.lock=this.held=0;this.w.sound.play('static');}
      else if(this.g.relay[k]!==2){this.focus=k;this.minimal=false;}
      changed=true;
    });
    if(!this.panel)return false;
    if(this.panel==='map'&&changed)this.drawMap();
    if(this.panel==='radio')this.tune(dt);
    input.pressed.clear();input.dx=input.dy=0;
    return true;
  }
  private tune(dt:number){
    const {input,calm}=this.w,k=this.band,online=this.g.relay[k]===2;
    const motion=Number(input.has('ArrowRight','KeyD'))-Number(input.has('ArrowLeft','KeyA'));
    const tick=Number(input.took('ArrowRight')||input.took('KeyD'))-Number(input.took('ArrowLeft')||input.took('KeyA'));
    if(motion!==this.pos)this.held=0;
    this.pos=motion;
    this.held=motion?this.held+dt:0;
    this.dial=clamp(this.dial+tick*.1+(this.held>.2?motion*dt*(this.held>.8?4:1.6):0),84,108);
    const error=carrier[k]-this.dial, good=online && Math.abs(error)<.32;
    const strength=online?1/(1+error*error*.36):0;
    this.lock=clamp(this.lock+(input.has('KeyE')&&good?dt*.68:-dt),0,1);
    if(this.lock===1&&!this.g.tapes.has(k)){
      this.g.tapes.add(k);this.w.sound.play('static');this.g.story.recorded(k);this.g.checkpoint();
    }
    const saved=this.g.tapes.has(k);
    label(this.get('bandName'),'Relay '+k);label(this.get('readout'),channel(this.dial));
    label(this.get('signal'),saved?'Archived   /   '+channel(carrier[k])+'   ·   '+this.g.tapes.size+' of 3':!online?'No carrier  /  repair relay '+k:good?'Carrier locked   /   Hold E to record':(error>0?'Tune higher  →':'←  Tune lower')+'   /   '+Math.round(strength*100)+'%');
    label(this.get('record'),saved?tapes[k]:online?'Match the two traces. Use short taps for fine tuning.':'Each working relay carries a piece of Mira’s 05:12 call. Select a live relay to recover it.');
    this.get('statusLine i').style.transform='scaleX('+(saved?1:this.lock)+')';
    const c=this.tapeCanvas.getContext('2d')!;
    c.clearRect(0,0,1200,268);
    c.strokeStyle='#93dcb323';c.lineWidth=1;c.beginPath();
    for(let x=0;x<=1200;x+=40){c.moveTo(x,0);c.lineTo(x,268)}
    for(let y=20;y<268;y+=40){c.moveTo(0,y);c.lineTo(1200,y)}c.stroke();
    const t=calm?0:this.clock;
    for(const ref of [true,false]){
      c.beginPath();c.lineWidth=ref?2:3;c.strokeStyle=ref?'#e6b874ac':good?'#ceffaf':'#83d9b7';
      for(let x=0;x<=1200;x+=2){
        const phase=x*.037+t*2,signal=Math.sin(phase)*(.68+.32*Math.cos(phase*.24));
        const jitter=Math.sin(x*48+t*19)*Math.cos(x*1.28-t*8);
        c.lineTo(x,106+(ref?signal:signal*strength+(1-strength)*jitter*.65)*75);
      }c.stroke();
    }
    c.font='19px "B612 Mono"';c.textAlign='center';
    for(let i=0;i<=120;i++){
      const x=30+9.5*i;
      c.fillStyle='#efdfb9';c.fillRect(x,201,1,i%10?9:20);
      if(i%10===0)c.fillText(String(84+i/5),x,249);
    }
    c.fillStyle='#ffc274';c.fillRect(28+47.5*(this.dial-84),186,4,44);
  }

  // A local brass glint on the actual component. It disappears behind walls or at the crosshair.
  private locate(k:RelayKey|null,distance:number,at?:Mark['at']){
    const {camera,physics,sites,cabin,player}=this.w;
    this.pin.hidden=true;
    if(distance>10)return;
    const point=this.targetPoint;
    if(at)point.copy(at as Vector3);
    else if(!k)point.copy(cabin.radio);
    else{
      const i=relays.indexOf(k),item=parts[i];
      if(!this.g.relay[k]&&this.g.items[item]==='world'){
        if(item==='coil'&&!this.g.crateOpen)point.copy(sites.crateAt);
        else { point.copy(sites[item].position);if(item==='can')point.y+=.3; }
      }else point.copy((this.g.relay[k]?[sites.A.lever.position,sites.B.starterAt,sites.C.crank.position]:[sites.A.slot,sites.B.cap,sites.C.socket])[i]);
    }
    const {x,y,z}=player.eye;
    if(!physics.clear(x,y,z,point.x,point.y,point.z))return;
    camera.updateMatrixWorld();point.project(camera);
    if(point.z<0||point.z>1||Math.abs(point.x)>.96||Math.abs(point.y)>.9||Math.hypot(point.x,point.y)<.06)return;
    this.pin.style.left=(point.x+1)*50+'%';this.pin.style.top=(1-point.y)*50+'%';this.pin.hidden=false;
  }

  update(dt:number){
    const {player,sites}=this.w,{relay,done,tapes}=this.g;
    if(done!==this.previous){
      this.previous=done;this.pulse=6;
      const next=relays.find(k=>relay[k]===2&&!tapes.has(k));
      this.note=next?'Relay '+next+'   /   Mira’s signal    ·    R  Tune in':'';
    }
    this.pulse-=dt;this.extra.hidden=this.pulse<=0||done===tapes.size;
    label(this.extra,this.note);
    this.guide.hidden=this.minimal;
    const crank=sites.C.crank.position,distC=player.eye.distanceTo(crank),hz=this.g.frequency;
    const gauge=this.get('machine');
    gauge.hidden=!(relay.C===1&&distC<3.4);
    if(!gauge.hidden){
      this.get('gauge i').style.left=clamp(hz/66,0,1)*100+'%';
      this.get('gauge b').style.width=this.g.tuneProgress*100+'%';
      // The cable is plugged in on another side of the cabinet, where E cannot turn the crank.
      const {x,y,z}=player.eye;
      label(this.get('machine p'),Math.round(hz)+' Hz   ·   '+(!this.g.atCrank?(this.w.physics.clear(x,y,z,crank.x,crank.y,crank.z)?'Step up to the crank':'Crank is on the other side'):hz>53.5?'Release E':hz<46.5?'Hold E':'Tap E to balance'));
    }
    if(this.minimal)return;
    this.autoFocus();
    const m=this.goal(),dx=m.x-player.feet.x,dz=m.z-player.feet.z;
    const distance=Math.round(Math.hypot(dx,dz));
    this.locate(m.key,distance,m.at);
    label(this.thermal,this.g.shelter && this.g.warmth<.97?'Sheltered   /   Warming up':this.g.weatherFront>.12?'Squall   /   Find shelter':this.g.time<22?'E  Use    ·    F  Lantern    ·    V  View':'');
    const bearing=Math.atan2(dx,-dz)+player.yaw;
    const delta=Math.atan2(Math.sin(bearing),Math.cos(bearing))/radians;
    label(this.get('fieldKeys i'),tapes.size+'/3');
    label(this.get('channel'),done+' / 3 ONLINE   ·   '+(m.key?'RELAY '+m.key:m.tag??'Station').toUpperCase());
    if(this.g.story.stage!=='search')label(this.get('channel'),(m.tag??'Station').toUpperCase());
    this.get('fieldKeys').hidden=this.g.story.urban;
    label(this.task,m.task);
    label(this.compass,(delta<-55?'‹   ':'')+m.name+'  ·  '+distance+' m'+(delta>55?'   ›':''));
    this.needle.hidden=distance===0;
    this.needle.style.left=clamp(50+delta*.4,4,96)+'%';
    const heading=Math.round(-player.yaw/radians);
    if(this.lastBand!==String(heading)){
      this.lastBand=String(heading);
      const ctx=this.heading.getContext('2d')!;
      ctx.clearRect(0,0,720,96);ctx.font='bold 23px "B612 Mono"';ctx.textAlign='center';
      for(let n=Math.floor(heading/5)-12;n<=Math.floor(heading/5)+12;n++){
        const x=360+(n*5-heading)*5.76;
        ctx.fillStyle='#f3eddc';ctx.fillRect(x,37,2,n%3?6:13);
        if(n%9===0)ctx.fillText(['N','NE','E','SE','S','SW','W','NW'][((n/9)%8+8)%8],x,29);
      }
    }
  }
}
