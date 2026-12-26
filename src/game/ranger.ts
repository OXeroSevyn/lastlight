import { Patrol } from './patrol';
import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type {World} from './game';
import {height} from '../world/layout';
import {timings} from './speech';
import {Shooter} from './crew';
import {loadMotion} from './rifle';
import {fitWalker,type Walker} from './stride';
import voices from './voices.json';

type VoiceId=keyof typeof voices;
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a));

const lines=[
 ['Arjun. I saw Mira on the ridge, the night she disappeared.','She gave me her radio. Then I heard the blast.'],
 ["She said you’d know what to do. Get those relays working.","Tune in after each repair. Listen for two whistles."],
 ["That’s her voice, Arjun.","Take those recordings back to the station. Tell Valley Control where to look."]
];
for(const text of ["Relay A. Blown fuse. Check the tool shed for a spare.","Relay B. Tank is dry. Try the old camp for fuel.","Relay C. Cable is cut. Look for a spool at the north cache.","The part is in place. Still waiting for power.","Signal is steady. Try tuning in now."])lines.push([text,text]);
const shapes=[0,10,10,13,11,9,12,14,13,10,13,10,12,9,8,7,6,4,2,5,5,1];
export class Ranger{
 readonly root=new T.Group();
 readonly at=new T.Vector3(2.98,height(2.98,6.1)+1.53,6.1);
 private face!:T.SkinnedMesh;
 private head!:T.Bone;
 private chest!:T.Bone;
 private clips:HTMLAudioElement[]=[];
 private broadcast?:HTMLAudioElement;
 private radio=new T.Group();
 private hand!:T.Object3D;
 private panel=document.createElement('div');
 private index=0;
 patrol!:Patrol;
 private walker!:Walker;
 private time=0;
 private clock=0;
 /** Where the head is turned while he looks round. */
 private look=0;
 private silent=false;
 talking=false;
 /** Dev with a rifle at the window. */
 shooter?:Shooter;
 readonly aimAt=new T.Vector3();
 private stance:'aim'|'low'|null=null;
 private bind:{bone:T.Object3D,q:T.Quaternion,p:T.Vector3}[]=[];
 private posted:{at:T.Vector3,yaw:number}|null=null;
 private voice:{id:VoiceId,time:number}|null=null;
 private queue:VoiceId[]=[];
 private then:()=>void=()=>undefined;
 private hush:()=>void=()=>undefined;
 constructor(private w:World,private states:Record<"A"|"B"|"C",number>){}
 async load(){
  const {scene}=await new GLTFLoader().loadAsync(import.meta.env.BASE_URL+'assets/models/dev-ranger.glb');
  this.root.add(scene);this.root.position.copy(this.at);this.root.position.y-=1.53;
  this.root.rotation.y=-1.5;
  scene.traverse(o=>{
    if(!(o instanceof T.Mesh))return;
    o.castShadow=o.receiveShadow=true;
    if(o instanceof T.SkinnedMesh){
      o.frustumCulled=false;
      if(o.material.name==='m173_head')this.face=o;
      else {o.geometry.morphAttributes={};o.morphTargetInfluences=undefined;}
    }
  });
  this.head=scene.getObjectByName('Bip01_Head') as T.Bone;
  this.chest=scene.getObjectByName('Bip01_Spine2') as T.Bone;
  this.w.scene.add(this.root);
  this.w.physics.addRanger(this.root.position);
  this.walker=await fitWalker(this.root,scene,(x,y,z)=>this.w.physics.tread(x,y,z));
  this.patrol=new Patrol(this.w,this.root,this.states);
  this.hand=scene.getObjectByName('Bip01_R_Hand')!;
  const casing=new T.MeshStandardMaterial({color:0x20252a,roughness:.74});
  const receiver=new T.Mesh(new T.BoxGeometry(.062,.13,.041),casing);
  const antenna=new T.Mesh(new T.CylinderGeometry(.004,.006,.10),casing);
  antenna.position.set(-.02,.11,0);
  this.radio.add(receiver,antenna);this.radio.visible=false;
  // In his fist, upright along the thumb. The skeleton counts in centimetres
  this.radio.position.set(6.1,3.5,.4);this.radio.scale.setScalar(100);
  this.radio.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3(-1,0,0),new T.Vector3(0,0,1),new T.Vector3(0,1,0)));
  this.hand.add(this.radio);
  this.panel.className='dev-sub';this.panel.hidden=true;document.body.append(this.panel);
  scene.traverse(o=>{if((o as T.Bone).isBone)this.bind.push({bone:o,q:o.quaternion.clone(),p:o.position.clone()})});
  this.shooter=new Shooter(this.w.scene,this.root,scene,await loadMotion('dev'),'carbine');
  this.shooter.gun.root.visible=false;
  this.clips=await Promise.all(['clue','relay','end','check0','check1','check2','check3','check4'].map(async name=>{
    const data=await (await fetch(import.meta.env.BASE_URL+'assets/audio/dev-'+name+'.mp3')).arrayBuffer();
    return new Audio(URL.createObjectURL(new Blob([data],{type:'audio/mpeg'})));
  }));
 }
 /** Speaks the chapter's own lines, one after another. */
 converse(ids:VoiceId[],done:()=>void){
  this.broadcast?.pause();this.broadcast=undefined;
  this.patrol.memory.talks++;this.talking=true;this.queue=[...ids];this.then=done;this.next();
 }
 private next(){
  this.hush();const id=this.queue.shift();
  if(!id){const done=this.then;this.stop();done();return}
  this.voice={id,time:0};this.hush=this.w.sound.speak(id);
  this.panel.innerHTML='<b></b><span></span><small>E &nbsp; Skip</small>';
  this.panel.querySelector('b')!.textContent=id.startsWith('d-')?'DEV \u00a0 / \u00a0 FOREST RANGER':'ARJUN';
  this.panel.querySelector('span')!.textContent=voices[id].text;this.panel.hidden=false;
 }
 /** The next line of a conversation, or the end of a short answer. */
 skip(){if(this.voice)this.next();else this.stop()}
 /** Keeps him in one place, facing one way. Null sends him back on his round. */
 post(at:T.Vector3|null,yaw=0){
  if(!at){if(this.posted){this.posted=null;this.patrol?.release()}return}
  this.patrol.release();this.posted={at:at.clone(),yaw};
  this.root.position.copy(at);this.root.rotation.y=yaw;this.w.physics.moveRanger(at);
  this.at.copy(at);this.at.y+=1.53;
 }
 /** Rifle at the shoulder, down behind the sill, or put away. */
 guard(how:'aim'|'low'|null){
  if(how===this.stance)return;
  if(!how)for(const {bone,q,p} of this.bind){bone.quaternion.copy(q);bone.position.copy(p)}
  else if(!this.stance)this.aimAt.set(this.root.position.x,this.root.position.y+1.2,this.root.position.z-30);
  this.stance=how;if(this.shooter)this.shooter.gun.root.visible=!!how;
 }
 start(found:number){
  this.broadcast?.pause();this.broadcast=undefined;
  const m=this.patrol.memory,k=m.last,v=k?m.checks[k]:undefined;
  this.index=found===3?2:!m.talks?0:k&&v!==undefined&&v===this.states[k]?v===2?7:v===1?6:3+'ABC'.indexOf(k):1;
  m.talks++;this.time=0;this.talking=true;this.silent=false;
  const a=this.clips[this.index];a.currentTime=0;a.volume=this.w.settings.volume;
  void a.play().catch(()=>this.silent=true);
  this.panel.innerHTML='<b>DEV &nbsp; / &nbsp; FOREST RANGER</b><span></span><small>E &nbsp; Skip</small>';
  this.panel.hidden=false;
  a.onerror=()=>{this.silent=true};
 }
 pause(stop:boolean){
  if(this.broadcast&&!this.broadcast.ended){
   if(stop)this.broadcast.pause();else void this.broadcast.play().catch(()=>{});
  }
  if(!this.talking)return;
  this.panel.hidden=stop;
  if(this.voice)return;
  const a=this.clips[this.index];
  if(stop)a.pause();else void a.play().catch(()=>this.silent=true);
 }
 stop(){this.pause(true);this.hush();this.voice=null;this.queue=[];this.talking=false;this.panel.hidden=true;this.time=0}
 reset(){this.stop();this.guard(null);this.posted=null;this.broadcast=undefined;this.patrol?.reset();this.at.set(2.98,height(2.98,6.1)+1.53,6.1)}
 update(dt:number,play:boolean){
  if(!this.face)return;
  this.clock+=dt;
  const {camera,player,settings}=this.w;
  const d=player.eye.distanceTo(this.at);
  const scan=play&&!this.posted&&this.patrol.tick(Math.min(.1,dt),d,this.talking);
  if(this.patrol.report!==undefined){
   this.broadcast=this.clips[this.patrol.report];
   this.patrol.report=undefined;
   this.broadcast.currentTime=0;this.broadcast.volume=settings.volume*.76;
   this.w.sound.play('static');
   void this.broadcast.play().catch(()=>{});
  }
  if(!play&&this.broadcast){this.broadcast.pause();this.broadcast=undefined}
  this.at.copy(this.root.position);this.at.y+=1.53;
  const wish={yaw:this.root.rotation.y,pace:0};
  if(this.posted)wish.yaw=d<5||this.talking?Math.atan2(player.eye.x-this.root.position.x,player.eye.z-this.root.position.z):this.posted.yaw;
  else if(play)Object.assign(wish,this.patrol.wish);
  this.root.visible=camera.position.distanceToSquared(this.at)<65*65;
  if(this.shooter)this.shooter.gun.root.visible=!!this.stance&&this.root.visible;
  if(!this.root.visible&&!this.talking){
   this.walker.rest(dt);this.patrol.carried=wish.pace;
   // Nobody is watching: he covers the ground without the steps
   if(wish.pace)this.patrol.follow(Math.sin(wish.yaw)*wish.pace*dt,Math.cos(wish.yaw)*wish.pace*dt);
   if(!this.stance)this.root.rotation.y+=wrap(wish.yaw-this.root.rotation.y)*(1-Math.exp(-dt*7));
   return;
  }
  const weights=this.face.morphTargetInfluences!;
  weights.fill(0);
  const set=(i:number,v:number)=>weights[i]=Math.max(weights[i],v);
  const blink=Math.max(0,1-Math.abs(this.clock%3.71-1.82)*10);
  set(23,blink);set(24,blink);
  const t=this.clock;
  if(this.stance&&this.shooter){
   this.walker.rest(dt);
   const aim=this.stance==='aim';
   if(aim){const yaw=Math.atan2(this.aimAt.x-this.root.position.x,this.aimAt.z-this.root.position.z);this.root.rotation.y+=wrap(yaw-this.root.rotation.y)*(1-Math.exp(-dt*5));}
   this.shooter.pose(dt,aim?'aim':'low',1,aim?this.aimAt:null);
  }else{
   this.walker.update(dt,wish.yaw,wish.pace);this.patrol.carried=this.walker.carried;
   if(!this.posted)this.patrol.follow(this.walker.moved.x,this.walker.moved.y);
   if(scan)this.look+=(Math.sin(t)*.42-this.look)*(1-Math.exp(-dt*4));else this.look*=Math.exp(-dt*4);
   this.chest.rotateX(this.look*.3);this.head.rotateX(this.look*.7);
   this.root.updateMatrixWorld(true);this.patrol.pose();
  }
  this.radio.visible=!this.stance&&this.patrol.checking&&!!this.hand;
  if(!this.talking)return;
  let cues:(readonly number[])[],u:number;
  if(this.voice){
   const line=voices[this.voice.id] as {dur:number,cues?:number[][]};
   u=this.voice.time+=dt;cues=line.cues??[];
   if(u>line.dur+.35){this.next();return}
  }else{
   const a=this.clips[this.index];a.volume=settings.volume;
   this.time=this.silent?this.time+dt:a.currentTime;
   cues=timings[this.index];u=this.time;
   if(a.ended||u>cues[cues.length-1][0]+1.2){this.stop();return}
  }
  const dir=new T.Vector3().subVectors(player.eye,this.at);dir.y=0;dir.normalize();dir.applyAxisAngle(new T.Vector3(0,1,0),.18);
  camera.position.copy(this.at).addScaledVector(dir,.73);
  camera.position.y+=.104;
  camera.lookAt(this.at.x+.054*dir.z,this.at.y+.066,this.at.z-.054*dir.x);
  if(!this.voice)this.panel.querySelector('span')!.textContent=lines[this.index][Number(u>[5.25,5.1,2.4][this.index])];
  const worry=.31+.2*Math.sin(u*2);
  set(15,worry);set(16,worry);set(17,.37);set(33,.17);set(34,.17);
  this.head.rotateZ(.039*Math.sin(u*3.7));
  for(let i=0;i<cues.length;i++){
    const [start,id]=cues[i],end=cues[i+1]?.[0]??start+.1;
    if(start>u+.06)break;
    if(!id||end<u-.055)continue;
    const w=Math.min(1,(u+.06-start)/.09,(end+.055-u)/.085);
    set(shapes[id],w*.78);
    set(39,w*(id===21?0:id<12?.24:.065));
  }
 }
}
