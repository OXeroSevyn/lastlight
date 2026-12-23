import * as T from 'three/webgpu';
import { height } from '../world/layout';
import type { World } from './game';

// Time in seconds. The radio insert covers the bend at the trail junction.
const shots = [
  [0, 'South trail', 'In Kolkata, I make a living finding missing people.'],
  [5, 'Arjun Sen', 'Yesterday, Valley Control sent me a recording from our old house.'],
  [10, 'Last Light  /  05.12', '“Arjun, it’s Baba. Someone cut the ridge cable. Come home.”'],
  [15.5, 'Arjun Sen', 'They logged that call at dawn yesterday. I buried Baba six years ago.'],
  [21, 'Last Light Station', 'If I could get all three relays working, I could call him back.'],
] as const;
const END = 28;
const smooth = T.MathUtils.smoothstep;
const trail = new T.CatmullRomCurve3([
  [12,28],[10.55,22],[9.8,16],[9,13.4],[6,11],[2.2,8.5],[1.2,6.4],[1.2,3.48],
].map(([x,z])=>new T.Vector3(x,0,z)));
const length = trail.getLength();

export class Prologue {
  private elapsed = 0;
  private shot = -1;
  private foot = -1;
  private pos = new T.Vector3();
  private dir = new T.Vector3();

  // The cinematic drives only the visible character. The physics capsule stays at spawn.
  update(dt:number, w:World):boolean {
    const {camera:cam, player:p, cabin, ui, sound, calm} = w;
    const t = this.elapsed += dt;
    if (t >= END) return true;
    let i = 0;
    while (i+1<shots.length && shots[i+1][0]<=t) i++;
    const [start,label,line] = shots[i];
    const end = shots[i+1]?.[0] ?? END;
    const u = (t-start)/(end-start);
    const move = calm ? .5 : smooth(u,0,1);
    if (i!==this.shot) {
      this.shot = i;
      ui.story(label,line);
      if (i===2) sound.play('static',cabin.radio);
    }
    ui.storyFade(Math.max(1-smooth(t,0,1.1),smooth(t,26.6,28)),smooth(u,0,.12)*(1-smooth(u,.87,1)));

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
    p.phase = d/.74*Math.PI;
    const foot = Math.floor(d/.74);
    if (foot!==this.foot && i!==2 && p.speed>.3) sound.step(z<5.25?'wood':'gravel',i===0?.16:.42,0);
    this.foot = foot;

    cam.rotation.order = 'YXZ';
    if (i===0) {
      // Descend from the ridge into the walker’s path.
      cam.position.set(x+2.4-move,y+5.8-3.4*move,z+6.4-1.4*move);
      cam.lookAt(x-1,y+1.6,z-2.5);
    } else if (i===1) {
      cam.position.set(x-1.12+.35*move,y+1.56,z-2.22+.45*move);
      cam.lookAt(x+.14,y+1.52,z);
    } else if (i===2) {
      cam.position.set(-1.28-.42*move,cabin.floor+1.12,.38-.34*move);
      cam.lookAt(cabin.radio);
    } else if (i===3) {
      cam.position.set(x+1.75,y+1.27+.3*move,z-2.25);
      cam.lookAt(x-.28,y+1.25,z-.18);
    } else {
      cam.position.set(2.24-.55*move,cabin.floor+1.54,z+4.6-2.36*move);
      cam.lookAt(1.08,cabin.floor+1.32,z-1.1);
    }
    const fov = [46,31,34,43,50][i] + Math.max(0,1-cam.aspect)*30;
    if (cam.fov!==fov) { cam.fov=fov; cam.updateProjectionMatrix(); }
    return false;
  }
}
