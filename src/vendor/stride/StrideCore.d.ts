import type { Object3D, Vector3 } from 'three/webgpu';

export interface Request {
  kind?:string; take?:string; side?:'left'|'right'; distance?:number; depth?:number;
  height?:number; angle?:number; tempo?:number; closeFace?:boolean;
}
interface Actor { speed:number; position:Vector3; facing:number }
export function planAction(actor:Actor, request:Request): {ok:false}|{
  ok:true; kind:string; angle:number; landing:{x:number;y:number;z:number}; height:number; duration:number;
};
export function attachStride(options: {
  scene: Object3D; model: Object3D; modelUnit: number; articulation: boolean;
  handling: number; style: Record<string, number>; groundAt?: (x: number, z: number) => number;
}): Promise<{
  skin: { model: Object3D };
  actor: Actor;
  action: object|null;
  perform(req:Request):boolean;
  teleport(position:number[],heading:number):void;
  update(dt: number, input: { x?: number; z?: number; run?: boolean; sprint?: boolean; crouch?: boolean; jump?:boolean }): void;
}>;
