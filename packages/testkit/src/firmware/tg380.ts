/** Read-only v8 capture replay for connection and firmware-update tests.
 * Deliberately no motion parser and no implied support for other builds.
 */
import '../marker.ts';
import type { DeviceIo, SimDevice } from '../device.ts';
import { ModelGapError, type TinyGModelOptions } from './common.ts';
import { capturedReads } from './tg380Reads.ts';
import { checksum440 } from './tgDefinitions.ts';

export class Stock380Model implements SimDevice {
  readonly usb = { vendorId: 0x0403, productId: 0x6015 };
  readonly baudRate = 115200;
  readonly #options: TinyGModelOptions;
  #io!: DeviceIo;
  #line = '';
  #delay = 0;
  constructor(options: TinyGModelOptions) { this.#options = options; }

  attach(io: DeviceIo) {
    this.#io = io;
    if (this.#options.start === 'boot') this.resetBoard();
  }

  setBannerDelay(ms: number) { this.#delay = ms; }
  injectLimitSwitch() { throw new ModelGapError('380.08 limit input'); }
  setReportSuppression() { throw new ModelGapError('380.08 status suppression'); }

  resetBoard() {
    const ms = this.#delay + (this.#options.bootMs ?? 100);
    this.#io.clock.setTimeout(() => {
      this.#reply('"fb":380.08,"fv":0.960,"hv":8,"id":"@id","msg":"SYSTEM READY"', 0);
      this.#send('tinyg [mm] ok> \n');
    }, ms);
    this.#io.clock.setTimeout(() => {
      this.#send('line:0,posx:0.000,posy:0.000,posz:0.000,posa:0.000,feed:0.000,vel:0.000,unit:1,coor:1,dist:0,frmo:0,momo:0,stat:1\n');
    }, ms + 222);
  }

  receive(byte: number) {
    if (byte !== 10) { this.#line += String.fromCharCode(byte); return; }
    const line = this.#line;
    this.#line = '';
    if (line === '\x1bS') return this.#send('tinyg [mm] err: Bad number format: \x1bS \n');
    if (line === '{sr:null}') {
      this.#send('{"r":{"f":[1,');
      this.#io.clock.setTimeout(() => this.#send('48,10,3271]}}\n'), 16);
      return;
    }
    if (line === '{"boot":1}' && this.#options.onBootRequest) {
      this.#io.transmit(Uint8Array.of(123, 255));
      this.#io.clock.setTimeout(this.#options.onBootRequest, 5);
      return;
    }
    const key = /^\{"([a-z0-9]+)":null\}$/.exec(line)?.[1];
    const body = key && Object.hasOwn(capturedReads, key) ? capturedReads[key] : undefined;
    if (body === undefined) throw new ModelGapError('380.08 ' + line);
    this.#reply(body, line.length + 1);
  }

  #reply(body: string, length: number) {
    const id = JSON.stringify(this.#options.id ?? 'SIM-380-01');
    const head = '{"r":{' + body.replace('"@id"', () => id) + ',"f":[1,0,' + length;
    this.#send(head + ',' + checksum440(head) + ']}}\n');
  }

  #send(s: string) { this.#io.transmit(new TextEncoder().encode(s)); }
}
