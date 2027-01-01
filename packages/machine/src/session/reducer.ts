/** The workspace reducer: all control extensions are present. */
import { createSessionReducer } from './reducerCore.ts';
import { workspaceReducerFeatures } from './workspaceReducerFeatures.ts';
import { withInhibitedAxes } from './inhibitedAxes.ts';
import { withPositionValidity } from './positionValidity.ts';
import { withOutputProof } from './outputProof.ts';
import { withRestOffset } from './restOffset.ts';
const core = createSessionReducer(workspaceReducerFeatures);
export const { READING_TOKENS, FULL_SESSION_FLOW_CONTROL, MOTION_READING_TOKENS, VERIFY_TOKENS, PROBE_TOKENS, initialState, dialectOf, matrixSnapshot, readableNow, enqAllowedNow, settingWriteActive, BOOT_LINE, probeRecord, LIVENESS_TOKEN } = core;
export const reduce: typeof core.reduce = (config, state, event) => withInhibitedAxes(state, withOutputProof(state, event, withRestOffset(state, event, withPositionValidity(state, event, core.reduce(config, state, event)))));
