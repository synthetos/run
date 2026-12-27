/** The byte stream and its controller share a lifetime, ending on cancel or unplug. */
import './marker.ts';

export class SerialInput {
  readonly #onClose: () => void;
  stream: ReadableStream<Uint8Array<ArrayBuffer>> | null = null;
  #controller: ReadableByteStreamController | null = null;

  constructor(onClose: () => void) {
    this.#onClose = onClose;
  }

  open(): ReadableStream<Uint8Array<ArrayBuffer>> {
    this.stream = new ReadableStream({
      type: 'bytes',
      start: (controller: ReadableByteStreamController) => {
        this.#controller = controller;
      },
      cancel: () => {
        this.#closeReadable();
      },
    });
    return this.stream;
  }

  deliver(chunk: Uint8Array): void {
    this.#controller?.enqueue(new Uint8Array(chunk));
  }

  disconnect(): void {
    const controller = this.#controller;
    if (controller !== null) {
      controller.error(new DOMException('The device has been lost.', 'NetworkError'));
      this.#closeReadable();
    }
  }

  #closeReadable(): void {
    this.stream = null;
    this.#controller = null;
    this.#onClose();
  }
}
