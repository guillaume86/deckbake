import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface AsciicastEvent {
  readonly time: number;
  readonly type: 'o' | 'i';
  readonly data: string;
}

export interface AsciicastHeader {
  readonly width: number;
  readonly height: number;
  readonly timestamp?: number;
  readonly title?: string;
  readonly env?: Readonly<Record<string, string>>;
}

// asciicast v2: https://docs.asciinema.org/manual/asciicast/v2/
// Line 1: JSON header { version: 2, width, height, timestamp, env? }
// Lines 2..N: [time_seconds, "o" | "i", data]
export class AsciicastWriter {
  private readonly stream: WriteStream;
  private readonly startMs: number;
  private bytesWritten = 0;
  private closed = false;

  private constructor(stream: WriteStream, startMs: number) {
    this.stream = stream;
    this.startMs = startMs;
  }

  static async open(
    path: string,
    header: AsciicastHeader,
  ): Promise<AsciicastWriter> {
    await mkdir(dirname(path), { recursive: true });
    const stream = createWriteStream(path, { encoding: 'utf8' });
    const writer = new AsciicastWriter(stream, Date.now());
    const headerLine = {
      version: 2,
      width: header.width,
      height: header.height,
      timestamp: header.timestamp ?? Math.floor(writer.startMs / 1000),
      ...(header.title !== undefined ? { title: header.title } : {}),
      ...(header.env !== undefined ? { env: header.env } : {}),
    };
    writer.writeLine(JSON.stringify(headerLine));
    return writer;
  }

  writeOutput(data: string, atMs: number = Date.now()): void {
    const t = (atMs - this.startMs) / 1000;
    this.writeLine(JSON.stringify([t, 'o', data]));
  }

  writeInput(data: string, atMs: number = Date.now()): void {
    const t = (atMs - this.startMs) / 1000;
    this.writeLine(JSON.stringify([t, 'i', data]));
  }

  writeMarker(label: string, atMs: number = Date.now()): void {
    const t = (atMs - this.startMs) / 1000;
    this.writeLine(JSON.stringify([t, 'm', label]));
  }

  get bytes(): number {
    return this.bytesWritten;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await new Promise<void>((resolve, reject) => {
      this.stream.end((err?: Error | null) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  private writeLine(line: string): void {
    const data = `${line}\n`;
    this.stream.write(data);
    this.bytesWritten += Buffer.byteLength(data, 'utf8');
  }
}
