import type { DataTexture } from 'three/webgpu';
export function createPortableSpectrum(r:{capabilities:{getMaxAnisotropy():number}}):{
  texture:DataTexture; height:DataTexture; update(time:number,back?:number):void;
  heightAt(x:number,z:number,lead?:number,time?:number,back?:number):number;
};
