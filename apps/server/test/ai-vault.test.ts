import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../../../packages/marketdata/test/helpers.ts';
import { KeyVault, VaultError } from '../src/ai/vault.ts';

// Made up for these tests: no provider issued them.
const KEY = 'test-key-not-real-0123456789-WXYZ';
const OTHER_KEY = 'test-key-not-real-9876543210-QRST';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function dataDir(): string {
  const t = tempDir('tb-vault-');
  cleanups.push(t.cleanup);
  return t.dir;
}

const mode = (path: string): number => statSync(path).mode & 0o777;

describe('key vault', () => {
  it('has no keys and writes nothing until one is stored', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    expect(vault.hasKey('openai')).toBe(false);
    expect(vault.getKey('openai')).toBeNull();
    expect(vault.last4('openai')).toBe('');
    expect(vault.endings().size).toBe(0);
    expect(vault.deleteKey('openai')).toBe(false);
    expect(existsSync(join(dir, 'vault'))).toBe(false);
  });

  it('stores a key and reads it back from a new vault on the same folder', () => {
    const dir = dataDir();
    new KeyVault(dir).setKey('openai', KEY);
    const vault = new KeyVault(dir);
    expect(vault.getKey('openai')).toBe(KEY);
    expect(vault.hasKey('openai')).toBe(true);
    expect(vault.hasKey('anthropic')).toBe(false);
    expect(vault.getKey('anthropic')).toBeNull();
  });

  it('creates the data folder when it is not there yet', () => {
    const dir = join(dataDir(), 'not', 'made', 'yet');
    new KeyVault(dir).setKey('openai', KEY);
    expect(new KeyVault(dir).getKey('openai')).toBe(KEY);
    expect(mode(join(dir, 'vault'))).toBe(0o700);
  });

  it('keeps the folder and both files to this user alone', () => {
    const dir = dataDir();
    new KeyVault(dir).setKey('openai', KEY);
    expect(mode(join(dir, 'vault'))).toBe(0o700);
    expect(mode(join(dir, 'vault', 'master.key'))).toBe(0o600);
    expect(mode(join(dir, 'vault', 'keys.json'))).toBe(0o600);
    expect(readFileSync(join(dir, 'vault', 'master.key'))).toHaveLength(32);
  });

  it('tightens a vault that was left open', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    chmodSync(join(dir, 'vault'), 0o755);
    chmodSync(join(dir, 'vault', 'master.key'), 0o644);
    chmodSync(join(dir, 'vault', 'keys.json'), 0o644);
    vault.setKey('anthropic', OTHER_KEY);
    expect(mode(join(dir, 'vault'))).toBe(0o700);
    expect(mode(join(dir, 'vault', 'master.key'))).toBe(0o600);
    expect(mode(join(dir, 'vault', 'keys.json'))).toBe(0o600);
  });

  it('leaves nothing readable on disk: not the key, not which provider it is for', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    vault.setKey('anthropic', OTHER_KEY);
    const sealed = readFileSync(join(dir, 'vault', 'keys.json'), 'utf8');
    expect(Object.keys(JSON.parse(sealed) as object).sort()).toEqual(['data', 'iv', 'tag', 'v']);
    for (const file of readdirSync(join(dir, 'vault'))) {
      const raw = readFileSync(join(dir, 'vault', file));
      for (const secret of [KEY, OTHER_KEY, KEY.slice(-8), 'openai', 'anthropic']) {
        expect(raw.includes(secret)).toBe(false);
        expect(raw.includes(Buffer.from(secret).toString('base64').replace(/=+$/, ''))).toBe(false);
      }
    }
  });

  it('seals every write under a new nonce', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    const read = () =>
      JSON.parse(readFileSync(join(dir, 'vault', 'keys.json'), 'utf8')) as { iv: string; data: string };
    vault.setKey('openai', KEY);
    const first = read();
    vault.setKey('openai', KEY);
    const second = read();
    expect(Buffer.from(first.iv, 'base64')).toHaveLength(12);
    expect(second.iv).not.toBe(first.iv);
    expect(second.data).not.toBe(first.data);
  });

  it('leaves no temporary files behind', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    vault.setKey('anthropic', OTHER_KEY);
    vault.deleteKey('openai');
    expect(readdirSync(join(dir, 'vault')).sort()).toEqual(['keys.json', 'master.key']);
  });

  it('never replaces the master key', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    const master = readFileSync(join(dir, 'vault', 'master.key'));
    vault.setKey('anthropic', OTHER_KEY);
    vault.deleteKey('openai');
    new KeyVault(dir).setKey('xai', KEY);
    expect(readFileSync(join(dir, 'vault', 'master.key')).equals(master)).toBe(true);
  });

  it('shows the last four characters of a key, and nothing of a short one', () => {
    const vault = new KeyVault(dataDir());
    vault.setKey('openai', KEY);
    vault.setKey('mistral', 'twelve-chars');
    vault.setKey('xai', 'eleven-char');
    expect(vault.last4('openai')).toBe('WXYZ');
    expect(vault.last4('mistral')).toBe('hars');
    expect(vault.last4('xai')).toBe('');
    expect(vault.last4('google')).toBe('');
    expect([...vault.endings()].sort()).toEqual([
      ['mistral', 'hars'],
      ['openai', 'WXYZ'],
      ['xai', ''],
    ]);
  });

  it('replaces a key, and deletes one without touching the others', () => {
    const vault = new KeyVault(dataDir());
    vault.setKey('openai', KEY);
    vault.setKey('anthropic', OTHER_KEY);
    vault.setKey('openai', OTHER_KEY);
    expect(vault.getKey('openai')).toBe(OTHER_KEY);
    expect(vault.deleteKey('openai')).toBe(true);
    expect(vault.deleteKey('openai')).toBe(false);
    expect(vault.hasKey('openai')).toBe(false);
    expect(vault.getKey('anthropic')).toBe(OTHER_KEY);
  });

  it('refuses a file that was tampered with, and leaves it as it is', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    const path = join(dir, 'vault', 'keys.json');
    const sealed = JSON.parse(readFileSync(path, 'utf8')) as { data: string };
    const data = Buffer.from(sealed.data, 'base64');
    data[0] ^= 1;
    const tampered = JSON.stringify({ ...sealed, data: data.toString('base64') });
    writeFileSync(path, tampered);

    expect(() => vault.getKey('openai')).toThrow(VaultError);
    expect(() => vault.hasKey('openai')).toThrow(VaultError);
    expect(() => vault.endings()).toThrow(VaultError);
    expect(() => vault.setKey('openai', OTHER_KEY)).toThrow(
      'The key vault cannot be read. Delete the vault folder and add your keys again.',
    );
    expect(() => vault.deleteKey('openai')).toThrow(VaultError);
    expect(readFileSync(path, 'utf8')).toBe(tampered);
  });

  it.each(['not json', '{}', '[]', 'null', '{"v":2,"iv":"","tag":"","data":""}'])(
    'refuses a keys file that is not ours: %s',
    (content) => {
      const dir = dataDir();
      const vault = new KeyVault(dir);
      vault.setKey('openai', KEY);
      writeFileSync(join(dir, 'vault', 'keys.json'), content);
      expect(() => vault.getKey('openai')).toThrow(VaultError);
    },
  );

  it('cannot be opened with another master key', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    writeFileSync(join(dir, 'vault', 'master.key'), randomBytes(32));
    expect(() => vault.getKey('openai')).toThrow(VaultError);
  });

  it('does not make a new master key over keys it can no longer open', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    rmSync(join(dir, 'vault', 'master.key'));
    expect(() => vault.getKey('openai')).toThrow(
      'The key vault cannot be opened: its master key is missing.',
    );
    expect(() => vault.setKey('openai', OTHER_KEY)).toThrow(VaultError);
    expect(existsSync(join(dir, 'vault', 'master.key'))).toBe(false);
  });

  it('refuses a master key of the wrong length', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    writeFileSync(join(dir, 'vault', 'master.key'), randomBytes(16));
    expect(() => vault.getKey('openai')).toThrow(
      'The key vault cannot be opened: its master key is damaged.',
    );
    expect(() => vault.setKey('anthropic', OTHER_KEY)).toThrow(VaultError);
  });

  it('never puts a key in an error', () => {
    const dir = dataDir();
    const vault = new KeyVault(dir);
    vault.setKey('openai', KEY);
    writeFileSync(join(dir, 'vault', 'keys.json'), 'not json');
    try {
      vault.setKey('openai', OTHER_KEY);
      expect.unreachable();
    } catch (err) {
      expect(String((err as Error).message)).not.toContain(OTHER_KEY);
      expect(String((err as Error).stack)).not.toContain(OTHER_KEY);
    }
  });
});
