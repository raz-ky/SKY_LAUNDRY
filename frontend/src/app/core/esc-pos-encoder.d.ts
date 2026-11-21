declare module 'esc-pos-encoder' {
  export default class EscPosEncoder {
    constructor(options?: { columns?: number; language?: 'esc-pos' });
    initialize(): this;
    align(value: 'left' | 'center' | 'right'): this;
    bold(value?: boolean): this;
    size(width: number, height?: number): this;
    line(value: string): this;
    newline(lines?: number): this;
    cut(mode?: 'partial' | 'full'): this;
    encode(): Uint8Array;
  }
}
