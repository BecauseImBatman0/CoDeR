import {buildPianoHandPlan} from '../mano-piano/piano-motion.mjs';
import {createBarLiftPlan} from '../piano-bar-lift/bar-lift.mjs';
import {buildBarReachPlan} from '../piano-bar-reach/bar-reach.mjs';
import {buildFrontEdgePlan} from '../piano-front-edge/front-edge.mjs';
import {buildCompactFingerPlan} from '../piano-compact-fingers/compact-fingers.mjs';
import {buildDeepenedPlan,deepGeometry} from '../piano-depth-1p5/depth-1p5.mjs';

// Increased visual travel is still solved against the actual hinged key plane.
// PIP and DIP keep the existing rounded bounds; only MCP can lift above rest.
export const EXPRESSIVE = Object.freeze({
  hoverClearance: .024, maxKeyAngle: .11, palmHeight: .949, restMcpLift: .18, liftMcpMin: -.55, thumbMcpMax: .65, ikIterations: 80,
  prepareDuration: .14, attackDuration: .11, releaseDuration: .10,
});
const planningGeometry = geometry => ({...geometry, ...EXPRESSIVE});
export const expressiveGeometry = geometry => deepGeometry(planningGeometry(geometry));
export function buildExpressivePlans(hands, score, geometry, keys) {
  return hands.map(hand => {
    const base=buildPianoHandPlan(hand,score,geometry,keys);
    const planning=planningGeometry(geometry);
    const enhanced=buildPianoHandPlan(hand, score, planning, keys, base);
    const lateral=buildBarReachPlan(hand,score,planning,keys,enhanced);
    const front=buildFrontEdgePlan(hand,score,planning,keys,lateral);
    const compact=buildCompactFingerPlan(hand,score,planning,keys,front);
    return createBarLiftPlan(buildDeepenedPlan(hand,score,planning,keys,compact),score);
  });
}
