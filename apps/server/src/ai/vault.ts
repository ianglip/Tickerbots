/**
 * SAFETY: where a player's own provider keys rest. They live under the
 * git-ignored data directory and nowhere else:
 *
 *   <data>/vault/master.key  32 random bytes, mode 0600, never overwritten
 *   <data>/vault/keys.json   every key, sealed as one AES-256-GCM message
 *
 * The directory is 0700. Files are written to a temporary name and then moved
 * into place, so a crash cannot leave half a file. keys.json holds no readable
 * text at all: not a key, not which providers have one. Nothing is kept in
 * memory between calls, and `getKey` is for the gateway alone: no route
 * returns what it reads.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export class VaultError extends Error {
  override name = 'VaultError';
}

const MASTER_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Bound into every seal, so a file from some other tool or version cannot be passed off as ours. */
const AAD = Buffer.from('tb-vault-v1');
/** Keys shorter than this show no ending: four characters would be too much of them. */
const LAST4_MIN_LENGTH = 12;

interface Sealed {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

function tempName(path: string): string {
  return `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
}

/** Writes `data` under a temporary name with mode 0600 and syncs it to disk. */
function writeTemp(path: string, data: Buffer | string): string {
  const tmp = tempName(path);
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw err;
  }
  closeSync(fd);
  chmodSync(tmp, 0o600);
  return tmp;
}

function writeAtomic(path: string, data: Buffer | string): void {
  const tmp = writeTemp(path, data);
  try {
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export class KeyVault {
  private readonly dir: string;
  private readonly masterPath: string;
  private readonly keysPath: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'vault');
    this.masterPath = join(this.dir, 'master.key');
    this.keysPath = join(this.dir, 'keys.json');
  }

  setKey(provider: string, key: string): void {
    const keys = this.load();
    keys.set(provider, key);
    this.save(keys);
  }

  hasKey(provider: string): boolean {
    return this.load().has(provider);
  }

  /** The last four characters of a stored key, or '' when there is none or it is too short to show. */
  last4(provider: string): string {
    return this.endings().get(provider) ?? '';
  }

  /** Every provider with a stored key, and the ending to show for it ('' when too short). */
  endings(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [provider, key] of this.load()) {
      out.set(provider, key.length >= LAST4_MIN_LENGTH ? key.slice(-4) : '');
    }
    return out;
  }

  /** Returns whether there was a key to delete. */
  deleteKey(provider: string): boolean {
    const keys = this.load();
    if (!keys.delete(provider)) return false;
    this.save(keys);
    return true;
  }

  /** For the gateway only: the key goes into a request header and nowhere else. */
  getKey(provider: string): string | null {
    return this.load().get(provider) ?? null;
  }

  private load(): Map<string, string> {
    if (!existsSync(this.keysPath)) return new Map();
    const master = this.readMaster();
    if (!master) throw new VaultError('The key vault cannot be opened: its master key is missing.');
    let stored: Record<string, unknown>;
    try {
      const sealed = JSON.parse(readFileSync(this.keysPath, 'utf8')) as Partial<Sealed>;
      const iv = Buffer.from(String(sealed.iv), 'base64');
      const tag = Buffer.from(String(sealed.tag), 'base64');
      if (sealed.v !== 1 || iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('format');
      const decipher = createDecipheriv('aes-256-gcm', master, iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(AAD);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([
        decipher.update(Buffer.from(String(sealed.data), 'base64')),
        decipher.final(),
      ]);
      const parsed: unknown = JSON.parse(plain.toString('utf8'));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('format');
      stored = parsed as Record<string, unknown>;
    } catch {
      // Not ours, damaged, or sealed with another master key. Left as it is: nothing here overwrites it.
      throw new VaultError('The key vault cannot be read. Delete the vault folder and add your keys again.');
    }
    const keys = new Map<string, string>();
    for (const [provider, key] of Object.entries(stored)) {
      if (typeof key === 'string' && key !== '') keys.set(provider, key);
    }
    return keys;
  }

  private save(keys: Map<string, string>): void {
    mkdirSync(dirname(this.dir), { recursive: true });
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    // An older or hand-made vault may be looser than it should be: tighten it on every write.
    chmodSync(this.dir, 0o700);
    if (existsSync(this.masterPath)) chmodSync(this.masterPath, 0o600);
    const master = this.readMaster() ?? this.createMaster();
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', master, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(AAD);
    const data = Buffer.concat([
      cipher.update(JSON.stringify(Object.fromEntries(keys)), 'utf8'),
      cipher.final(),
    ]);
    const sealed: Sealed = {
      v: 1,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };
    writeAtomic(this.keysPath, JSON.stringify(sealed));
  }

  private readMaster(): Buffer | null {
    if (!existsSync(this.masterPath)) return null;
    const master = readFileSync(this.masterPath);
    if (master.length !== MASTER_BYTES)
      throw new VaultError('The key vault cannot be opened: its master key is damaged.');
    return master;
  }

  /**
   * A new master key is linked into place rather than renamed, so two processes
   * starting at once cannot replace each other's: the second one finds the name
   * taken and reads the first one's key. Where the filesystem has no hard
   * links, it is renamed into place instead.
   */
  private createMaster(): Buffer {
    const tmp = writeTemp(this.masterPath, randomBytes(MASTER_BYTES));
    try {
      linkSync(tmp, this.masterPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') renameSync(tmp, this.masterPath);
    } finally {
      rmSync(tmp, { force: true });
    }
    const master = this.readMaster();
    if (!master) throw new VaultError('The key vault cannot be opened: its master key is missing.');
    return master;
  }
}
