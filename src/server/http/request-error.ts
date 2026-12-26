/** Kesalahan yang boleh dijelaskan ke pengguna. */
export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
