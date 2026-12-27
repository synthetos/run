export class Root extends EventTarget {
  visible = true;
  readonly ownerDocument: { roots: Root[] };
  constructor(ownerDocument: { roots: Root[] }) { super(); this.ownerDocument = ownerDocument; ownerDocument.roots.push(this); }
  getClientRects() { return this.visible ? [{}] : []; }
}
