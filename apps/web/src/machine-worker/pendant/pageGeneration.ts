// Workspace requests and the private port share a worker-local session.
// A page cannot supply a session identity or a generation.
export const pageGeneration=new WeakMap<object,(motion?:boolean)=>void>();
