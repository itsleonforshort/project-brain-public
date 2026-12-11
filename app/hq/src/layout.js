// Where things are. x = left/right, z = back(-)/front(+). The camera looks from the front.
// Four seats down each side (1.9 apart), the King at the far end, QA at the near end.
export const SEATS = {
  orchestrator: { x: -1.25, z: -2.85, face: Math.PI / 2, side: 'L' },
  designer: { x: -1.25, z: -0.95, face: Math.PI / 2, side: 'L' },
  integrator: { x: -1.25, z: 0.95, face: Math.PI / 2, side: 'L' },
  'graphics-designer': { x: -1.25, z: 2.85, face: Math.PI / 2, side: 'L' },
  coder: { x: 1.25, z: -2.85, face: -Math.PI / 2, side: 'R' },
  tester: { x: 1.25, z: -0.95, face: -Math.PI / 2, side: 'R' },
  humanizer: { x: 1.25, z: 0.95, face: -Math.PI / 2, side: 'R' },
  'video-editor': { x: 1.25, z: 2.85, face: -Math.PI / 2, side: 'R' },
  king: { x: 0, z: -4.9, face: 0, side: 'top' },
  qa: { x: 0, z: 4.9, face: Math.PI, side: 'bot' },
};

export const TABLE = { halfW: 0.95, halfL: 4.15, top: 0.65 };
// Pickleball court on the floor (front right). The players face each other along x.
export const COURT = { x0: 6.2, x1: 10.6, z0: 2.3, z1: 4.7, net: 8.4, z: 3.5 };
