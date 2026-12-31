/** Just enough of a document for Preact to mount into, so a test can tell a kept field from a replaced one. */
import { vi } from 'vitest';

export class MiniNode extends EventTarget {
  readonly childNodes: MiniNode[] = [];
  readonly attributes: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  readonly namespaceURI = 'http://www.w3.org/1999/xhtml';
  readonly nodeType: number;
  readonly localName: string;
  parentNode: MiniNode | null = null;
  data = '';
  value = '';

  constructor(localName: string) {
    super();
    this.localName = localName;
    this.nodeType = localName === '#text' ? 3 : 1;
  }

  get ownerDocument(): Document { return document; }
  get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
  get nextSibling(): MiniNode | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.childNodes.map(c => c.textContent).join(''); }

  insertBefore(node: MiniNode, before: MiniNode | null): MiniNode {
    node.remove();
    const at = before === null ? -1 : this.childNodes.indexOf(before);
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node: MiniNode): MiniNode { return this.insertBefore(node, null); }
  removeChild(node: MiniNode): MiniNode { node.remove(); return node; }
  remove(): void {
    const from = this.parentNode?.childNodes;
    from?.splice(from.indexOf(this), 1);
    this.parentNode = null;
  }

  setAttribute(name: string, value: unknown): void { this.attributes[name] = String(value); }
  removeAttribute(name: string): void { delete this.attributes[name]; }
  select(): void {}
  focus(): void {}
  querySelector(): null { return null; }

  find(name: string, value: string): MiniNode | null {
    if (this.attributes[name] === value) return this;
    for (const child of this.childNodes) {
      const found = child.find(name, value);
      if (found !== null) return found;
    }
    return null;
  }
  /** What typing does: the value changes, then the event. */
  enter(value: string): void {
    this.value = value;
    this.dispatchEvent(new Event('input'));
  }
}

/** Stubs `document` and returns an empty element to render into. */
export function miniHost(): MiniNode {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    createElement: (name: string) => new MiniNode(name),
    createElementNS: (_: string, name: string) => new MiniNode(name),
    createTextNode: (data: string) => Object.assign(new MiniNode('#text'), { data }),
  }));
  return new MiniNode('div');
}
