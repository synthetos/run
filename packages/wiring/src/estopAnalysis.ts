import { boardPins, type WiringBoard } from './board.ts';
import { COMPONENTS } from './components.ts';
import { Netlist, boardEp, type Diagram, type Part } from './diagram.ts';

const ep = (part: Part, pin: string): string => `${part.id}:${pin}`;

interface Edge {
  readonly a: string;
  readonly b: string;
  readonly kind: 'estop' | 'contactor' | 'relay' | 'psu';
  readonly part: Part;
}

function powerPaths(diagram: Diagram, nl: Netlist) {
  const edges: Edge[] = [];
  const roots = new Set<string>();
  for (const part of diagram.parts) {
    for (const [a, b] of COMPONENTS[part.kind].contacts) {
      edges.push({ a: nl.net(ep(part, a)), b: nl.net(ep(part, b)), kind: part.kind === 'estop' ? 'estop' : part.kind === 'contactor' ? 'contactor' : 'relay', part });
    }
    if (part.kind === 'mains') roots.add(nl.net(ep(part, 'L')));
    if (part.kind === 'psu') {
      if (nl.wired(ep(part, 'L'))) edges.push({ a: nl.net(ep(part, 'L')), b: nl.net(ep(part, '+v')), kind: 'psu', part });
      else roots.add(nl.net(ep(part, '+v')));
    }
  }
  return { edges, roots };
}

/** Power paths for the E-stop rule: which loads an E-stop (directly or through a contactor it controls) disconnects. */
export function estopAnalysis(diagram: Diagram, board: WiringBoard): { readonly hasEstop: boolean; readonly loads: readonly { readonly name: string; readonly endpoint: string; readonly broken: boolean }[]; readonly vmotBroken: boolean } {
  const pins = boardPins(board);
  const nl = new Netlist(diagram, pins);
  const { edges, roots } = powerPaths(diagram, nl);
  const reach = (target: string, skip: (e: Edge) => boolean): boolean => {
    const t = nl.net(target);
    const seen = new Set(roots);
    const queue = [...roots];
    while (queue.length > 0) {
      const n = queue.shift() as string;
      if (n === t) return true;
      for (const e of edges) {
        if (skip(e)) continue;
        // A PSU passes power from its input to its output only.
        const next = e.a === n ? e.b : e.kind !== 'psu' && e.b === n ? e.a : undefined;
        if (next !== undefined && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return false;
  };
  const isEstop = (e: Edge): boolean => e.kind === 'estop';
  const controlled = new Set(
    diagram.parts.filter((p) => p.kind === 'contactor' && reach(ep(p, 'a1'), () => false) && !reach(ep(p, 'a1'), isEstop)).map((p) => p.id),
  );
  const cut = (e: Edge): boolean => e.kind === 'estop' || (e.kind === 'contactor' && controlled.has(e.part.id));
  const loads: { name: string; endpoint: string; broken: boolean }[] = [];
  const hasVmot = pins.some((p) => p.role === 'motor-supply');
  if (hasVmot) loads.push({ name: 'motor power (Vmot)', endpoint: boardEp('#VMOT'), broken: false });
  const hasVfd = diagram.parts.some((p) => p.kind === 'vfd');
  for (const p of diagram.parts) {
    if (p.kind === 'vfd') loads.push({ name: `${p.label || p.id} supply`, endpoint: ep(p, 'L'), broken: false });
    if (p.kind === 'spindle' && !(p.props['type'] === 'vfd-spindle' && hasVfd)) loads.push({ name: `${p.label || p.id} supply`, endpoint: ep(p, 'm1'), broken: false });
  }
  const done = loads.map((l) => ({ ...l, broken: reach(l.endpoint, () => false) && !reach(l.endpoint, cut) }));
  return {
    hasEstop: diagram.parts.some((p) => p.kind === 'estop'),
    loads: done,
    vmotBroken: done.some((l) => l.endpoint === boardEp('#VMOT') && l.broken),
  };
}
