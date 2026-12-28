/**
 * `gcode.worker` (RUN_PLAN §5.4, ROADMAP TB-03): parses, sanitises and
 * interprets a G-code file off the main thread for the preview. It has no
 * transport and cannot reach a machine. Cancel is `terminate()` from the page.
 */
import { prepareReportWork, type ReportWork } from '../report/preparation.ts';
import { draw, type DrawingRequest } from './drawing.ts';
import { createGcodeHandler } from './handler.ts';
import type { FromGcodeWorker, ToGcodeWorker } from './protocol.ts';

type Request = ToGcodeWorker | DrawingRequest | { type: 'report'; work: ReportWork };

/** The part of the dedicated worker scope this worker uses. */
interface GcodeWorkerScope {
  postMessage(message: FromGcodeWorker, transfer: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<Request>) => void): void;
}

const handle = createGcodeHandler((message, transfer) => { (globalThis as unknown as GcodeWorkerScope).postMessage(message, transfer ?? []); });
(globalThis as unknown as GcodeWorkerScope).addEventListener('message', (event) => {
  const { data } = event;
  const port = event.ports[0];
  if (data.type === 'topView' || data.type === 'outline') {
    if (port) void draw(data).then(reply => port.postMessage(reply), () => port.postMessage(null));
  } else if (data.type === 'report') {
    if (port) void prepareReportWork(data.work).then(reply => port.postMessage(reply), () => port.postMessage(null));
  } else {
    void handle(data);
  }
});
