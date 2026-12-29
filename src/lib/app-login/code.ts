/** Reads the login code from the part of the address after "#", which browsers never send. */
export function readAppLoginCode(hash: string): string | null {
  return /^#code=([0-9]{6})$/.exec(hash)?.[1] ?? null;
}
