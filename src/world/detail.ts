import * as THREE from 'three/webgpu';

interface Item { mesh: THREE.Mesh; at: THREE.Vector3; far: number }

/**
 * Leaves out small objects once they would only cover a few pixels.
 * Uses layers rather than `visible`, which the game itself switches.
 */
export class Detail {
  private readonly items: Item[] = [];
  private next = 0;

  /** `reach` is how many times its own radius away an object stays drawn. Objects in `keep` are always drawn. */
  add(root: THREE.Object3D, reach: (at: THREE.Vector3) => number, keep: THREE.Object3D[] = []): this {
    const skip = new Set<THREE.Object3D>();
    for (const k of keep) k.traverse((o) => skip.add(o));
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || skip.has(o)) return;
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const s = mesh.geometry.boundingSphere!.clone().applyMatrix4(mesh.matrixWorld);
      this.items.push({ mesh, at: s.center, far: Math.max(9, s.radius * reach(s.center)) });
      // It never moves, so its matrix never needs working out again
      mesh.matrixAutoUpdate = false;
    });
    return this;
  }

  update(eye: THREE.Vector3, all = false): void {
    const n = this.items.length, count = all ? n : Math.ceil(n / 8);
    for (let i = 0; i < count; i++) {
      const o = this.items[(this.next = (this.next + 1) % n)], d = o.at.distanceTo(eye), shown = o.mesh.layers.mask !== 0;
      // A small margin stops an object on the limit from flickering
      const want = d < o.far * (shown ? 1.06 : 1);
      if (want !== shown) o.mesh.layers.mask = want ? 1 : 0;
    }
  }
}
