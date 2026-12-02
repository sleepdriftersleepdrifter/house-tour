// The collision BVH built in a worker (O10): the O6 house is ~115k triangles, ~75 ms in node and several times that on a
// phone, all of it a main-thread long task. The build runs in three-mesh-bvh's own self-contained worker script (a ~140 KB
// classic script with the three.js bits it needs), so the worker doesn't pull a second copy of three.js (6 MB unminified
// under the dev server). The protocol is the library's GenerateMeshBVHWorker one, minus its class: importing that would
// also ship the library's other worker scripts. Falls back to the synchronous build when workers are unavailable or fail.
import { MeshBVH } from 'three-mesh-bvh';
import workerUrl from 'three-mesh-bvh/src/workers/generateMeshBVH.bundled.worker.js?url';
import { createBVH } from './collision.js';

/** Resolves with a MeshBVH for `geometry` (its index is reordered in place, as the synchronous build does). */
export function createBVHAsync(geometry) {
  if (typeof Worker === 'undefined') return Promise.resolve(createBVH(geometry));
  return new Promise((resolve) => {
    const worker = new Worker(workerUrl);
    const fallback = () => { worker.terminate(); resolve(createBVH(geometry)); };
    worker.onerror = fallback;
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') { // the script has loaded: send the arrays (copies; the geometry stays intact)
        const position = geometry.attributes.position.array.slice();
        const index = geometry.index.array.slice();
        worker.postMessage({ position, index, normalized: false, options: { includedProgressCallback: false, groups: [] } }, [position.buffer, index.buffer]);
      } else if (data.error) {
        fallback();
      } else if (data.serialized) {
        worker.terminate();
        const bvh = MeshBVH.deserialize(data.serialized, geometry, { setIndex: false });
        geometry.index.array.set(data.serialized.index); // the build reordered the index
        resolve(bvh);
      }
    };
  });
}
