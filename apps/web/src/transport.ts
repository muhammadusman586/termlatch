export type TransportEvents = {
  open(): void;
  text(message: string): void;
  binary(data: Uint8Array): void;
  close(): void;
};

export interface Transport {
  send(data: string | Uint8Array<ArrayBuffer>): boolean;
  close(): void;
}

export type Connect = (events: TransportEvents) => Transport;
