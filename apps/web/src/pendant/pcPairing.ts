import { connect, type Link, type Listener } from '../cloud/pendant/socket.ts';
import { pendantLink } from '../qr/link.ts';
import { qr } from '../qr/matrix.ts';
import { publish } from './publish.ts';
import { guard } from './sessionGuard.ts';

export type PairState =
  | { phase:'compare'; kind:2|3; code:string; answer:(yes:boolean)=>void }
  | { phase:'paired'|'notSaved' }
  | { phase: 'opening' | 'pairing' | 'disconnected' }
  | { phase: 'qr'; matrix: boolean[][]; seconds: number; refused: boolean }
  | { phase: 'connected'; refused: boolean };

interface Options {
  readonly subject: string;
  readonly change: (value: PairState) => void;
  readonly read: Parameters<typeof publish>[0];
  readonly subscribe: Parameters<typeof publish>[2];
}

export function startPairing({ subject, change, read, subscribe }: Options): () => void {
  let publisher: ReturnType<typeof publish>;
  let ended = false;
  let link: Link | undefined;
  let matrix: boolean[][] | undefined;
  let refused = false;
  let connected = false;
  let openRoom = false;
  const until = performance.now() + 120000;
  const cleanups: (() => void)[] = [];
  const end = () => {
    if (ended) return;
    ended = true;
    matrix = undefined;
    cleanups.forEach(clean => clean());
    link?.close();
    change({ phase: 'disconnected' });
  };
  const refresh = () => {
    if (connected) return change({ phase: 'connected', refused });
    const seconds = Math.ceil((until - performance.now()) / 1000);
    if (seconds <= 0) return end();
    if (openRoom && matrix) change({ phase: 'qr', matrix, seconds, refused });
  };
  change({ phase: 'opening' });
  const countdown = setInterval(refresh, 1000);
  cleanups.push(() => clearInterval(countdown));

  const state: Listener['state'] = (...[event]) => {
    if (ended) return;
    if (event === 'closed') return end();
    if (event === 'open') openRoom = true;
    if (event === 'refused') refused = true;
    if (event === 'joined') {
      matrix = undefined;
      change({ phase: 'pairing' });
    }
    if (event === 'ready') {
      connected = true;
      clearInterval(countdown);
      publisher = publish(read, item => link?.send(item), subscribe, end);
      cleanups.push(publisher.stop);
    }
    refresh();
  };

  const open = async () => {
    const key = crypto.getRandomValues(new Uint8Array(32));
    try {
      matrix = qr(pendantLink(location.origin, key));
      link = await connect('pc', key, { state, watch: end, replied: () => publisher.sample() });
      if (ended) link.close();
    } finally {
      key.fill(0);
    }
  };
  cleanups.push(guard(subject, () => { void open().catch(end); }, end));
  return end;
}
