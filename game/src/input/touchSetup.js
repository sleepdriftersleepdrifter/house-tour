// Touch controls, joystick, gyro and the start overlay (coarse pointers only). A separate chunk (O10): desktop never loads it.
// Input still goes through the mixer; this only wires the sources to it. Returns the gyro handle.
import { attachTouch } from './touch.js';
import { createJoystick } from '../ui/joystick.js';
import { createGyro } from './gyro.js';
import { createGyroButton } from '../ui/gyroButton.js';
import { showStartOverlay } from '../ui/startOverlay.js';
import { showToast } from '../ui/toast.js';
import { requestFullscreenIfInstalled } from '../pwa/install.js';

export function setupTouch({ mixer, renderer, settings, dbg, gyroConfig, player }) {
  attachTouch(mixer, renderer.domElement, createJoystick(), { sens: () => settings.get().touchSens });
  let toast = null;
  const button = createGyroButton(() => gyro.toggle());
  const gyro = createGyro({
    mixer, fake: dbg.gyro === 'fake', config: gyroConfig,
    getYaw: () => player.getState().yaw * Math.PI / 180,
    onChange: (s) => { button.set(s); if (s.available) toast?.close(); },
    onFallback: (reason) => {
      toast?.close();
      toast = showToast(reason === 'denied'
        ? 'Motion access was denied. Drag to look around instead.'
        : 'No motion sensor found. Drag to look around instead.');
    },
  });
  // Installed app: go fullscreen on this tap (a user gesture). The gyro permission request (iOS asks per app) stays in it too.
  showStartOverlay(() => { requestFullscreenIfInstalled(); return gyro.start(); });
  return gyro;
}
