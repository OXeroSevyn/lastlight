import { surface,plain } from '../gfx/materials';
import type { Builder } from './builder';
import { height } from './layout';

// A low barrier, loading dock and pallet beside the station. Each has a
// continuous physics surface, independent of decorative battens and fixings.
export function buildTimberYard(b:Builder){
  const plank=surface('weathered_planks',{scale:1.7,tint:0xd8cfc4});
  const beam=surface('old_planks_02',{scale:1.6,tint:0xb79b79});
  const iron=surface('rusty_metal_04',{scale:.9,tint:0x6b625a,metal:.8});
  const paint=plain(0xeaa642);
  const x=-6.6;
  b.origin(x,height(x,4.55),4.55);
  b.solid(2.9,1,.24,0,.41,0);
  b.box(plank,2.9,.22,.24,0,.8,0,{bevel:.012});
  b.box(beam,2.7,.11,.12,0,.35,0);
  for(const s of [-1,1]){
    b.box(beam,.18,.88,.19,1.25*s,.25,0,{bevel:.008});
    b.box(iron,.21,.11,.205,1.25*s,.55,0);
    b.box(iron,.175,.226,.245,s*1.25,.8,0);
    for(let j=0;j<3;j++) b.box(paint,.065,.225,.243,s*(.79+j*.125),.80,0);
  }
  for(const [z,w,h,d] of [[.15,3,1.02,3.5],[-5.25,2.65,.32,2.25]]){
    b.origin(x,height(x,z),z);
    b.solid(w,h+.16,d,0,(h-.16)/2,0);
    const count=Math.ceil(d/.21);
    for(let i=0;i<count;i++) b.box(i%3?plank:beam,w,.1,d/count-.004,0,h-.05,-d/2+(i+.5)*d/count,{bevel:.004});
    for(const s of [-1,1]){
      const rows=h>.5?6:2;
      for(let j=0;j<rows;j++) {
        const y=h-.19-j*.18;
        b.box(beam,w-.12,.176,.09,0,y,s*(d/2-.065));
        b.box(plank,.09,.176,d-.2,(w/2-.06)*s,y,0);
      }
      for(const a of [-1,1]){
        b.box(iron,.14,h+.04,.13,a*(w/2-.1),h/2-.12,s*(d/2-.07));
        b.box(paint,.34,.107,.102,a*(w/2-.29),h-.05,s*(d/2-.05));
        for(const y of [h-.19,.1])b.box(iron,.064,.06,.025,a*(w/2-.1),y,s*d/2);
      }
    }
  }
  b.origin(0,0,0);
}
