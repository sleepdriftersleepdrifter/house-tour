// Multi-sweep blending (PLAN P4.4). Owns the projection material's N slots for a changing active set (the selector's
// output, P4.2): a newcomer takes a free slot once its cube map has loaded and fades in over CONFIG.blend.fadeMs; a sweep
// that leaves fades out over the same time and only then frees its slot (newcomers wait), so nothing pops.
// Per-slot weight written to the shader = fade_i × (1 / (ε + |eye − S_i|²)), normalised so the strongest slot's distance
// term is 1. The shader multiplies in visibility (P4.3 depth cubes) and the facing term max(0, n·(S_i − P))^normalPow,
// and falls back to the mesh texture where Σw ≈ 0. Pure JS + the projection API; no DOM, no timers (caller passes dt).
import { CONFIG } from '../config.js';

/**
 * @param proj   createProjectionMaterial() api (setSlot / clearSlot / uniforms.panoWeight)
 * @param sweeps sweeps.json entries, indexed by `i`
 * @param load   (id, keepIds) => Promise<{ cube, depth }> — the sweep's cube map and depth cube
 */
export function createBlender({ proj, sweeps, load, cfg = CONFIG.blend }) {
  const byId = new Map(sweeps.map((s) => [s.i, s]));
  const slots = Array.from({ length: proj.slots }, () => ({ id: null, cube: null, depth: null, fade: 0, target: 0 }));
  const loaded = new Map(); // id -> { cube, depth } resolved for the current wanted set
  const pending = new Map(); // id -> Promise
  let wanted = [];
  let changed = false;

  const slotOf = (id) => slots.findIndex((s) => s.id === id);
  const keepIds = () => [...new Set([...wanted, ...slots.filter((s) => s.id !== null).map((s) => s.id)])];

  function request(id) {
    if (loaded.has(id) || pending.has(id)) return;
    const p = Promise.resolve(load(id, keepIds())).then(
      (r) => { pending.delete(id); if (wanted.includes(id)) { loaded.set(id, r); changed = true; } },
      // A budget refusal is routine (a leaver still holds memory): the next setActive retries.
      (err) => { pending.delete(id); if (err?.name !== 'BudgetError') console.warn(`blend: sweep ${id} failed to load`, err); },
    );
    pending.set(id, p);
  }

  /** Assign loaded newcomers to free slots, retarget the rest. */
  function assign() {
    for (const s of slots) if (s.id !== null) s.target = wanted.includes(s.id) ? 1 : 0;
    for (const id of wanted) {
      if (slotOf(id) >= 0 || !loaded.has(id)) continue;
      const k = slots.findIndex((s) => s.id === null);
      if (k < 0) break; // wait for a fading-out slot to free up
      const { cube, depth } = loaded.get(id);
      Object.assign(slots[k], { id, cube, depth, fade: 0, target: 1 });
      changed = true;
    }
  }

  const api = {
    /** New active set (best first). Starts loads for newcomers; leavers begin fading out. */
    setActive(ids) {
      wanted = ids.slice();
      for (const id of [...loaded.keys()]) if (!wanted.includes(id) && slotOf(id) < 0) loaded.delete(id);
      for (const id of wanted) request(id);
      assign();
    },
    /** Resolves when every requested sweep has loaded (scripted walks; the live game never waits). */
    async settled() {
      while (pending.size) await Promise.all([...pending.values()]);
      assign();
    },
    /** Jump every fade to its target (e.g. a teleport, or a walk that starts as if the player had been standing there). */
    prime() { assign(); for (const s of slots) s.fade = s.target; changed = true; },
    /**
     * Advance fades by dt seconds and write the slot uniforms for an eye position (THREE.Vector3 or [x,y,z]).
     * Returns true while anything is still changing (the caller should keep rendering).
     */
    update(dt, eye) {
      assign();
      const step = cfg.fadeMs > 0 ? (dt * 1000) / cfg.fadeMs : 1;
      let busy = changed;
      changed = false;
      for (const s of slots) {
        if (s.id === null) continue;
        const f = s.target > s.fade ? Math.min(s.target, s.fade + step) : Math.max(s.target, s.fade - step);
        if (f !== s.fade) busy = true;
        s.fade = f;
        if (s.fade === 0 && s.target === 0) {
          loaded.delete(s.id);
          Object.assign(s, { id: null, cube: null, depth: null });
          busy = true;
        }
      }
      if (busy) assign(); // a freed slot may take a waiting newcomer this frame (it starts at fade 0)
      const e = Array.isArray(eye) ? eye : [eye.x, eye.y, eye.z];
      const dist = slots.map((s) => {
        if (s.id === null) return 0;
        const p = byId.get(s.id).pos;
        return 1 / (cfg.distEpsM2 + (p[0] - e[0]) ** 2 + (p[1] - e[1]) ** 2 + (p[2] - e[2]) ** 2);
      });
      const top = Math.max(...dist) || 1;
      slots.forEach((s, k) => {
        if (s.id === null) { proj.clearSlot(k); return; }
        if (s.fade === 0) { proj.clearSlot(k); return; }
        proj.setSlot(k, byId.get(s.id), s.cube, s.fade * (dist[k] / top), s.depth);
      });
      return busy || slots.some((s) => s.id !== null && s.fade !== s.target) || pending.size > 0;
    },
    /** Swap a sweep's cube map in place (resolution upgrade / downgrade, P4.5); no fade, the picture just sharpens. */
    setCube(id, cube) {
      const k = slotOf(id);
      if (k >= 0) slots[k].cube = cube;
      if (loaded.has(id)) loaded.get(id).cube = cube;
      changed = true;
    },
    /** Snapshot for tests / debugging. */
    state: () => slots.map(({ id, fade, target }) => ({ id, fade, target })),
    get keep() { return keepIds(); },
    reset() {
      wanted = []; loaded.clear();
      slots.forEach((s, k) => { Object.assign(s, { id: null, cube: null, depth: null, fade: 0, target: 0 }); proj.clearSlot(k); });
    },
  };
  return api;
}
