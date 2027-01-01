// Shared geographic constants and pure helper math for KINGGRAY DRIVE.
// Coordinate convention: +X east, +Z south, -Z north, +Y up. Units are metres.

export const WORLD = Object.freeze({
  half: 4096,
  size: 8192,
  waterLevel: 22.0,
  playableRadius: 3500,
  startPoint: { x: -336, z: 615 },
  riverStartZ: -650,
  riverEndZ: 1360,
});

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const saturate = (v) => clamp(v, 0, 1);
export const smoothstep = (a, b, x) => {
  const t = saturate((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const mix = lerp;

// Meandering river running roughly north to south through the eastern valley.
export function riverCenterX(z) {
  return 430 + 120 * Math.sin(z * 0.0018 - 0.3) + 45 * Math.sin(z * 0.0047) + 14 * Math.sin(z * 0.011 + 0.7);
}

export function riverHalfWidth(z) {
  return 15.5 + 4.2 * Math.sin(z * 0.0031 + 1.0) + 1.6 * Math.sin(z * 0.0097);
}

// Shallow gravel ford on the Old Mill Trail. The river bed is lifted here so
// the trail can be crossed at a realistic 30–40 cm wading depth.
export const FORD = Object.freeze({ x: riverCenterX(690), z: 690, rx: 50, rz: 35 });

// Valley centre line shifts gently with northing. Used by terrain shaping and
// by the farmland masks later on.
export function valleyShiftX(z) {
  return 170 * Math.sin(z * 0.0011) + 60 * Math.sin(z * 0.0005 + 1.2);
}

// 0..1 distance-from-bank factor useful for shoreline colouring.
export function riverProximity(x, z) {
  // The river emerges from the northern foothills and sinks into the southern
  // range. Fading the carve lets terrain naturally bury both ends of the water ribbon.
  const fade = 260;
  const active = smoothstep(WORLD.riverStartZ, WORLD.riverStartZ + fade, z)
    * (1 - smoothstep(WORLD.riverEndZ - fade, WORLD.riverEndZ, z));
  return { dist: Math.abs(x - riverCenterX(z)), halfWidth: riverHalfWidth(z), active };
}

export function yawFromDirection(dx, dz) {
  // Vehicle forward at yaw=0 is (0, 0, -1). Rotation.y = atan2(-dx, -dz).
  return Math.atan2(-dx, -dz);
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
