/**
 * Interactive artifact kit (ADR 0105): declarative concept labs (`lab`),
 * micro-quizzes (`quiz`), and weighted token/arc inspectors (`xray`),
 * delivered as its own on-demand script next to `kit.js` and `viz.js`.
 */
import { ARTIFACT_INTERACT_EXPR } from './interact-expr.js';
import { ARTIFACT_INTERACT_LAB } from './interact-lab.js';
import { ARTIFACT_INTERACT_QUIZ } from './interact-quiz.js';
import { ARTIFACT_INTERACT_BOOT, ARTIFACT_INTERACT_HELPERS } from './interact-runtime.js';
import { ARTIFACT_INTERACT_XRAY } from './interact-xray.js';

export { buildArtifactInteractCss } from './interact-css.js';

export const ARTIFACT_INTERACT_VERSION_STRING = '1.0.0' as const;
/**
 * Versioned because the desktop scheme serves kit files as immutable.
 * Keep in step with `crates/artifact-webview/src/protocol.rs`.
 */
export const ARTIFACT_INTERACT_PATH = '/lib/v1/interact-1.0.0.js' as const;

const USES_INTERACT = /data-piwin-(?:lab|quiz|xray)\b/;

/** True when the source contains a lab, quiz, or xray figure. */
export function usesArtifactInteract(source: string): boolean {
  return USES_INTERACT.test(source);
}

/** The exact bytes of `interact.js` (served file and inline fallback). */
export function buildArtifactInteractScript(): string {
  return `/* piwin artifact interact ${ARTIFACT_INTERACT_VERSION_STRING} */
(function () {
'use strict';
if (window.__piwinInteract) return;
window.__piwinInteract = '${ARTIFACT_INTERACT_VERSION_STRING}';
${ARTIFACT_INTERACT_HELPERS}${ARTIFACT_INTERACT_EXPR}${ARTIFACT_INTERACT_LAB}${ARTIFACT_INTERACT_QUIZ}${ARTIFACT_INTERACT_XRAY}${ARTIFACT_INTERACT_BOOT}
})();
`;
}
