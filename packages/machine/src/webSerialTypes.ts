/**
 * Type declarations only. The serial chunk must contain just the transport
 * at runtime (web-serial-transport-type-imports-only).
 */
/** Optional seams: `wait` (for tests) defaults to a timer. */
export interface WebSerialTransportOptions {
  readonly wait?: (ms: number) => Promise<void>;
}

/** What `SerialPort.getInfo()` returns, as read: nothing is trusted to be a number. */
export interface SerialPortInfoLike {
  readonly usbVendorId?: unknown;
  readonly usbProductId?: unknown;
}

/** The exact options this transport passes to `SerialPort.open`: 8N1, no flow control. */
export interface WebSerialOpenOptions {
  readonly baudRate: number;
  readonly dataBits: 8;
  readonly stopBits: 1;
  readonly parity: 'none';
  readonly flowControl: 'none';
  readonly bufferSize: number;
}

export interface SerialReaderLike {
  read(): Promise<{ readonly done: boolean; readonly value?: unknown }>;
  cancel(): Promise<void>;
  releaseLock(): void;
}

interface SerialWriterLike {
  write(chunk: Uint8Array): Promise<void>;
  releaseLock(): void;
}

/**
 * The parts of Web Serial's `SerialPort` this transport uses. Declared here
 * rather than taken from the DOM types, which machine/src does not load.
 */
export interface SerialPortLike {
  open(options: WebSerialOpenOptions): Promise<void>;
  /** Web Serial's output signals; run sets only `requestToSend` (rts.ts), never DTR. */
  setSignals(signals: { readonly requestToSend?: boolean }): Promise<void>;
  close(): Promise<void>;
  readonly readable: { getReader(): SerialReaderLike } | null;
  readonly writable: { readonly locked: boolean; getWriter(): SerialWriterLike; close(): Promise<void> } | null;
  getInfo(): SerialPortInfoLike;
  addEventListener(type: 'disconnect', listener: () => void): void;
}

/** Lists the ports this origin was granted, in grant order (`navigator.serial.getPorts()`). */
export type GrantedPortLister = () => Promise<readonly SerialPortLike[]>;

export type WebSerialRefusalCode =
  | 'refused-port'
  | 'invalid-port-identity'
  | 'capability-required'
  | 'flow-control'
  | 'buffer-size'
  | 'already-opened'
  | 'not-open'
  | 'disconnected'
  | 'invalid-write'
  | 'write-in-progress'
  | 'line-after-write-failure'
  | 'reader-in-use';
