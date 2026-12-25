export class RcpPilotError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function failPilot(code: string, message: string): never {
  throw new RcpPilotError(code, message);
}
