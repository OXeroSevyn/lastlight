import * as THREE from 'three/webgpu';
import { T } from './tsl';

/** Values shared by every shader. One storm, one wind, one wetness. */
export const U = {
  time: T.uniform(0),
  /** The player's eye. Shadow passes have their own camera, so fades must not use `cameraPosition`. */
  eye: T.uniform(new THREE.Vector3()),
  windPhase: T.uniform(0),
  /** How far the wind has carried the rain so far. */
  rainDrift: T.uniform(0),
  windPhasePrev: T.uniform(0),
  wind: T.uniform(0.25),
  windPrev: T.uniform(0.25),
  wet: T.uniform(0),
  rain: T.uniform(0),
  sunDir: T.uniform(new THREE.Vector3(0, 1, 0)),
  sunColor: T.uniform(new THREE.Color(1, 1, 1)),
  fogColor: T.uniform(new THREE.Color(0.5, 0.55, 0.6)),
  fogGlow: T.uniform(new THREE.Color(1, 0.8, 0.5)),
  fogDensity: T.uniform(0.0012),
  fogHeight: T.uniform(0.01),
  fogBase: T.uniform(52),
  skyDim: T.uniform(1),
  skyGrey: T.uniform(0),
  flash: T.uniform(0),
  interiorAO: T.uniform(1),
};
