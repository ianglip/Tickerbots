/**
 * One-step Alpaca key setup:  npm run setup:alpaca
 *
 * Captures the paper account's Key ID and Secret as you click the copy buttons
 * on Alpaca's dashboard (or paste them here and press Enter), writes them to
 * .env with mode 600, clears the secret from the clipboard, and checks the keys
 * with two read-only calls. Secrets are never printed.
 *
 * Sealed handoff (for an assistant driving the browser, so the keys never pass
 * through its transcript):
 *   npm run setup:alpaca -- box          make a one-time RSA key pair; print the public key
 *   (the dashboard page encrypts {k, s} to that public key with WebCrypto RSA-OAEP-256)
 *   npm run setup:alpaca -- unbox <b64>  decrypt locally, write .env, delete the private key
 */
import { execFile, spawn } from 'node:child_process';
import { constants, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AlpacaHttp, AlpacaHttpError, getClock, type RawTrade, REPO_ROOT } from '@tb/marketdata';

const ENV_FILE = join(REPO_ROOT, '.env');
const BOX_DIR = join(REPO_ROOT, 'data', '.keybox');
const BOX_KEY = join(BOX_DIR, 'private.pem');
const TEMPLATE = join(REPO_ROOT, '.env.example');
const POLL_MS = 400;
const TIMEOUT_MS = 60 * 60_000;
/** Bracketed-paste markers and other terminal escape sequences. */
const ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[~A-Za-z]`, 'g');

type Kind = 'key' | 'secret';

/** Key IDs are short and upper-case (PK… for paper, AK… for live); secrets are long and mixed-case. */
function classify(v: string): Kind | null {
  if (/^[A-Z0-9]{16,30}$/.test(v) && /^[A-Z]/.test(v)) return 'key';
  if (/^[A-Za-z0-9/+=_-]{32,128}$/.test(v)) return 'secret';
  return null;
}

function clipboardCommand(): { read: [string, string[]]; clear: [string, string[]] } | null {
  if (process.env.WAYLAND_DISPLAY) {
    return { read: ['wl-paste', ['--no-newline']], clear: ['wl-copy', ['--clear']] };
  }
  if (process.env.DISPLAY) {
    return {
      read: ['xclip', ['-o', '-selection', 'clipboard']],
      clear: ['xclip', ['-i', '-selection', 'clipboard']],
    };
  }
  return null;
}

function readClipboard(cmd: [string, string[]]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd[0], cmd[1], { timeout: 1_000, maxBuffer: 64 * 1024 }, (err, stdout) => {
      resolve(err ? '' : String(stdout).trim());
    });
  });
}

function clearClipboard(cmd: [string, string[]]): Promise<void> {
  return new Promise((resolve) => {
    const p = spawn(cmd[0], cmd[1], { stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('error', () => resolve());
    p.on('close', () => resolve());
    p.stdin?.end('');
  });
}

function writeEnv(keyId: string, secret: string): void {
  const base = existsSync(ENV_FILE)
    ? readFileSync(ENV_FILE, 'utf8')
    : existsSync(TEMPLATE)
      ? readFileSync(TEMPLATE, 'utf8')
      : '';
  let text = base;
  for (const [name, value] of [
    ['ALPACA_KEY_ID', keyId],
    ['ALPACA_SECRET_KEY', secret],
  ] as const) {
    const line = new RegExp(`^${name}=.*$`, 'm');
    text = line.test(text)
      ? text.replace(line, `${name}=${value}`)
      : `${text}${text.endsWith('\n') || text === '' ? '' : '\n'}${name}=${value}\n`;
  }
  const tmp = `${ENV_FILE}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, ENV_FILE);
  chmodSync(ENV_FILE, 0o600);
}

function etTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false });
}

async function verify(keyId: string, secretKey: string): Promise<boolean> {
  const http = new AlpacaHttp({ keyId, secretKey, maxRetries: 2 });
  try {
    const clock = await getClock(http);
    const latest = await http.data<{ trade?: RawTrade }>('/v2/stocks/SPY/trades/latest', { feed: 'iex' });
    console.log('\nKeys work.');
    console.log(
      clock.is_open
        ? `  Market is open; it closes at ${etTime(clock.next_close)} ET.`
        : `  Market is closed; it opens ${new Date(clock.next_open).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET.`,
    );
    if (latest.trade) {
      console.log(
        `  Latest SPY trade on IEX: $${latest.trade.p.toFixed(2)} at ${etTime(latest.trade.t)} ET.`,
      );
    }
    return true;
  } catch (err) {
    if (err instanceof AlpacaHttpError && (err.status === 401 || err.status === 403)) {
      console.error(
        `\nAlpaca rejected these keys (${err.status}). If you regenerated them, only the newest pair works: copy that pair and run this again.`,
      );
    } else {
      console.error(`\nCould not check the keys: ${(err as Error).message}`);
    }
    return false;
  }
}

/** Make a one-time key pair; only the public half leaves this machine. */
function boxInit(): number {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  mkdirSync(BOX_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(BOX_KEY, privateKey, { mode: 0o600 });
  console.log(`PUBLIC_KEY=${Buffer.from(publicKey).toString('base64')}`);
  return 0;
}

/** Decrypt the sealed {k, s} with the one-time private key, save .env, and destroy the key. */
async function boxOpen(sealed: string | undefined): Promise<number> {
  if (!sealed) throw new Error('usage: npm run setup:alpaca -- unbox <base64 ciphertext>');
  if (!existsSync(BOX_KEY)) throw new Error('no sealed-box key: run `npm run setup:alpaca -- box` first');
  let keyId = '';
  let secret = '';
  try {
    const plain = privateDecrypt(
      { key: readFileSync(BOX_KEY, 'utf8'), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(sealed, 'base64'),
    );
    const v = JSON.parse(plain.toString('utf8')) as { k?: unknown; s?: unknown };
    keyId = typeof v.k === 'string' ? v.k.trim() : '';
    secret = typeof v.s === 'string' ? v.s.trim() : '';
  } finally {
    rmSync(BOX_DIR, { recursive: true, force: true });
  }
  if (classify(keyId) !== 'key' || classify(secret) !== 'secret') {
    console.error(
      `The sealed values do not look like an Alpaca key pair (${keyId.length} and ${secret.length} characters).`,
    );
    return 1;
  }
  if (keyId.startsWith('AK')) {
    console.error('That is a live-trading key. Generate the keys on the Paper account instead.');
    return 1;
  }
  writeEnv(keyId, secret);
  console.log(`Saved to ${ENV_FILE} (readable only by you); the one-time private key is deleted.`);
  return (await verify(keyId, secret)) ? 0 : 1;
}

async function main(): Promise<number> {
  const [mode, arg] = process.argv.slice(2);
  if (mode === 'box') return boxInit();
  if (mode === 'unbox') return boxOpen(arg);
  const clip = clipboardCommand();
  const got: Partial<Record<Kind, string>> = {};
  let done: (ok: boolean) => void = () => {};
  const finished = new Promise<boolean>((resolve) => {
    done = resolve;
  });

  const offer = (raw: string, how: string): void => {
    const v = raw.trim();
    let kind = classify(v);
    if (!kind && how === 'pasted' && v.length >= 16 && !/\s/.test(v)) kind = got.key ? 'secret' : 'key';
    if (!kind || got[kind] === v) return;
    if (kind === 'key' && v.startsWith('AK')) {
      console.log(
        '\nThat Key ID belongs to a live-trading account. Switch the dashboard to your Paper account and copy its keys instead: paper keys cannot touch real money.',
      );
      return;
    }
    got[kind] = v;
    console.log(
      kind === 'key'
        ? `  Key ID ${how} (${v.length} characters)`
        : `  Secret ${how} (${v.length} characters)`,
    );
    if (got.key && got.secret) done(true);
  };

  console.log('Alpaca key setup for Tickerbots (market data only; nothing here can place an order).\n');
  console.log(
    clip
      ? 'On the Alpaca dashboard, click the copy button next to the API Key, then the one next to the Secret.\nOr paste each one here and press Enter.\n'
      : 'Paste the API Key, press Enter, then paste the Secret and press Enter.\n',
  );

  let timer: NodeJS.Timeout | undefined;
  if (clip) {
    let last = await readClipboard(clip.read);
    timer = setInterval(async () => {
      const v = await readClipboard(clip.read);
      if (v && v !== last) {
        last = v;
        offer(v, 'captured from the clipboard');
      }
    }, POLL_MS);
  }

  const stdin = process.stdin;
  if (stdin.isTTY) {
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    let buf = '';
    stdin.on('data', (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\u0003') done(false);
        else if (ch === '\r' || ch === '\n') {
          const v = buf.replace(ESCAPES, '').trim();
          buf = '';
          if (v) offer(v, 'pasted');
        } else if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
        else buf += ch;
      }
    });
    stdin.resume();
  }

  const timeout = setTimeout(() => {
    console.log('\nStopped waiting after an hour. Run `npm run setup:alpaca` again when ready.');
    done(false);
  }, TIMEOUT_MS);

  const ok = await finished;
  clearTimeout(timeout);
  if (timer) clearInterval(timer);
  if (stdin.isTTY) {
    stdin.setRawMode(false);
    stdin.pause();
  }
  if (!ok || !got.key || !got.secret) return 1;

  writeEnv(got.key, got.secret);
  if (clip) {
    const now = await readClipboard(clip.read);
    if (now === got.secret) await clearClipboard(clip.clear);
  }
  console.log(
    `\nSaved to ${ENV_FILE} (readable only by you)${clip ? '; the secret was cleared from the clipboard' : ''}.`,
  );
  return (await verify(got.key, got.secret)) ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: Error) => {
    console.error(`error: ${err.message}`);
    process.exitCode = 1;
  },
);
