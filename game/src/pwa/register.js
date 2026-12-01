// Service worker registration (P5.5). Production builds only: in dev a stale SW would mask code changes.
// A new sw.js installs in the background and then *waits*; `onUpdate(reload)` is called once per waiting worker, and
// `reload()` (the user tapped "Reload") tells it to take over and reloads the page when it has. Nothing reloads by itself.
export async function registerServiceWorker({ onUpdate, checkMs = 0, url = './sw.js', sw = navigator.serviceWorker } = {}) {
  if (!sw) return null;
  const reg = await sw.register(url, { updateViaCache: 'none' });
  const offered = new WeakSet();
  const offer = (worker) => {
    // No controller = this is the first install (it activates by itself); only later versions are "updates".
    if (!sw.controller || offered.has(worker)) return;
    offered.add(worker);
    onUpdate?.(() => {
      sw.addEventListener('controllerchange', () => location.reload(), { once: true });
      worker.postMessage({ type: 'SKIP_WAITING' });
    });
  };
  if (reg.waiting) offer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker?.addEventListener('statechange', () => { if (worker.state === 'installed') offer(worker); });
  });
  if (checkMs > 0) setInterval(() => reg.update().catch(() => {}), checkMs);
  return reg;
}
