import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';

// The server runs migrations with session-level locks on its pgx pool.
const { DATABASE_URL_UNPOOLED: direct } = parseEnv(readFileSync('.env.local', 'utf8'));
const url = direct && URL.parse(direct);
if (!url || !url.hostname.endsWith('.neon.tech') || url.hostname.includes('-pooler') ||
    !['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode'))) {
  throw new Error('Run neon deploy to configure a direct TLS Neon connection in .env.local.');
}
const port = process.env.PORT || '8080';
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== 'demo-init')) {
  throw new Error('Only demo-init or server startup is supported.');
}
const result = spawnSync('./bin/cadence-neon', args, {
  stdio: 'inherit',
  env: {
    ...process.env, DATABASE_URL: direct, DEMO_MODE: 'true', ALLOW_PUBLIC_SIGNUP: 'false',
    PORT: port, PUBLIC_URL: 'http://127.0.0.1:' + port, WEB_DIR: 'frontend/out',
    APP_ENV: 'development', TRUSTED_PROXY: 'false',
  },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
