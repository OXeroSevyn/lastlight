import * as T from 'three/webgpu';
import { SCREEN } from '../gfx/pipeline';
import { height } from '../world/layout';
import type { World } from './game';

// The emergency loop plays inside the empty station as Arjun approaches.
const shots = [
  [0, 'Emergency band   /   05:12', '“Arjun? It’s Mira. I’m below the ridge. I can hear them drilling.”'],
  [5.8, 'South trail   /   17:40', 'My elder sister, Mira, disappeared three nights ago.'],
  [11, 'Arjun Sen', 'When we were kids, she’d whistle twice so I could find her in the dark.'],
  [17, 'Last Light Station', 'At the end of that call, I heard two whistles.'],
  [22, 'Arjun Sen', 'If I can get those three relays back online, I can find her.'],
] as const;
const END = 28;
const smooth = T.MathUtils.smoothstep;
const trail = new T.CatmullRomCurve3([
  [12,28],[10.55,22],[9.8,16],[9,13.4],[6,11],[2.2,8.5],[1.2,6.4],[1.2,3.48],
].map(([x,z])=>new T.Vector3(x,0,z)));
const length = trail.getLength();

export class Prologue {
  private elapsed = 0;
  shot = -1;
  private foot = -1;
  private pos = new T.Vector3();
  private dir = new T.Vector3();

  // The cinematic drives only the visible character. The physics capsule stays at spawn.
  update(dt:number, w:World):boolean {
    const {camera:cam, player:p, cabin, ui, sound, calm} = w;
    const t = this.elapsed += dt;
    if (t-dt<4.45 && t>=4.45) sound.play('whistle');
    if (t >= END) return true;
    let i = 0;
    while (i+1<shots.length && shots[i+1][0]<=t) i++;
    const [start,label,line] = shots[i];
    const end = shots[i+1]?.[0] ?? END;
    const u = (t-start)/(end-start);
    const move = calm ? .5 : smooth(u,0,1);
    if (i!==this.shot && this.shot!==5) {
      this.shot = i;
      SCREEN.focus.value = [.98,0,2.65,0,2.95][i];
      ui.story(label,line);
      if (i===0) sound.play('static',cabin.radio);
    }
    ui.storyFade(Math.max(1-smooth(t,0,1.1),smooth(t,25.2,26.04)*(1-smooth(t,26.15,27.56))),smooth(u,0,.12)*(1-smooth(u,.87,1))*(1-smooth(t,25,25.95)));

    // Ease to a halt at the front door. Match the walk cycle to distance travelled.
    const speed = length/25;
    const brake = T.MathUtils.clamp(t-24.5,0,1);
    const d = Math.min(length,speed*(Math.min(t,25.5)-.5*brake*brake));
    const {x,z} = trail.getPointAt(d/length,this.pos);
    const dir = trail.getTangentAt(d/length,this.dir);
    const ground = height(x,z);
    const y = T.MathUtils.lerp(ground,cabin.floor-.035,1-smooth(z,4.59,5.32));
    p.feet.set(x,y,z);
    p.eye.set(x,y+1.62,z);
    p.third = true;
    p.yaw = p.bodyYaw = Math.atan2(-dir.x,-dir.z);
    p.speed = speed*(1-brake);
    p.forward = p.speed;
    p.strafe = p.turnRate = p.pitch = 0;
    p.phase = d/.74*Math.PI;
    if (t-dt<25.72 && t>=25.72) sound.play('doorOpen');
    const foot = Math.floor(d/.74);
    if (foot!==this.foot && i!==0 && p.speed>.3) sound.step(z<5.25?'wood':'gravel',i===1?.16:.42,0);
    this.foot = foot;

    cam.rotation.order = 'YXZ';
    if (i===0) {
      cam.position.set(-1.62-.22*move,cabin.floor+1.14-.15*move,.36-.21*move);
      cam.lookAt(-2.57,cabin.floor+.826,-.12);
    } else if (i===1) {
      cam.position.set(x+2.18-.86*move,y+4.1-1.84*move,z+5.6-.96*move);
      cam.lookAt(x-1.15,y+.92,z-1.5);
    } else if (i===2) {
      // Track on a fixed world axis so the bend turns his face into the light.
      cam.position.set(x-1.68+.24*move,y+1.48+.13*move,z-1.68+.24*move);
      cam.lookAt(x+.09,y+1.53,z-.1);
    } else if (i===3) {
      cam.position.set(x+2.32-.75*move,y+.88+.47*move,z+3.6);
      cam.lookAt(1.15,cabin.floor+1.65,2.6);
    } else if(t>=26.08){
      // Pass through the doorway under cover of the cut and settle at the
      // exact playable viewpoint. The game takes over at the end of the fade.
      const start=cabin.start;
      const glide=calm?0:1-smooth(t,26.1,28);
      p.third=false;
      SCREEN.focus.value=0;
      this.shot=5;
      cam.position.set(start.x-.24*glide,start.y+1.62-.07*glide,start.z-.17*glide);
      cam.rotation.set(-.19*glide,start.yaw+.13*glide,0,'YXZ');
      cam.fov=T.MathUtils.radToDeg(2*Math.atan(Math.tan(T.MathUtils.degToRad(w.settings.fov/2))*.75))-6*glide;
      cam.updateProjectionMatrix();
      return false;
    } else {
      cam.position.set(x+.69-.18*move,y+1.55,z+1.92-.71*move);
      cam.lookAt(.98,cabin.floor+1.48,2.68);
    }
    const fov = [36,44,27,48,42][i] + Math.max(0,1-cam.aspect)*30;
    if (cam.fov!==fov) { cam.fov=fov; cam.updateProjectionMatrix(); }
    return false;
  }
}
