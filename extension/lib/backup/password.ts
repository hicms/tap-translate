import { BackupError } from './errors';

const encoder = new TextEncoder();

/** One password rule for every feature that derives an encryption key from a user password. */
export function checkPassword(password: string): void {
  if ([...password].length < 8 || encoder.encode(password).length > 1024) throw new BackupError('PASSWORD_LENGTH');
}
