export interface TrackedRequest {
  method: string;
  path: string;
}

/**
 * Follows HTTP/1.1 requests in the bytes of one connection, so the proxy knows
 * when a request starts and when all of it has been sent.
 *
 * Supports bodies with a content-length, which is what browsers send for normal
 * fetch and form requests. It does not support pipelining or chunked uploads.
 */
export class RequestTracker {
  #head = '';
  #bodyRemaining = 0;
  #request: TrackedRequest | undefined;

  feed(chunk: Buffer): { started?: TrackedRequest; completed?: TrackedRequest } {
    let started: TrackedRequest | undefined;

    if (this.#bodyRemaining > 0) {
      this.#bodyRemaining -= chunk.length;
    } else {
      this.#head += chunk.toString('latin1');
      if (!this.#request) {
        const line = /^([A-Z]+) (\S+) HTTP\/1\.[01]\r\n/.exec(this.#head);
        if (line) started = this.#request = { method: line[1]!, path: line[2]! };
      }
      const headEnd = this.#head.indexOf('\r\n\r\n');
      if (headEnd === -1) return { started };
      const length = /\r\ncontent-length: *(\d+)/i.exec(this.#head.slice(0, headEnd));
      this.#bodyRemaining = Number(length?.[1] ?? 0) - (this.#head.length - headEnd - 4);
      this.#head = '';
    }

    if (this.#bodyRemaining > 0) return { started };
    const completed = this.#request;
    this.#request = undefined;
    this.#bodyRemaining = 0;
    return { started, completed };
  }
}
