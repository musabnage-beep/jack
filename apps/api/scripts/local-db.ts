/**
 * Local Postgres for machines without Docker.
 *
 * `pnpm db:local start` boots a self-contained Postgres 18 into apps/api/.pgdata
 * and prints the DATABASE_URL to use. It is a development convenience only -
 * CI and production use the real Postgres service in infra/docker-compose.yml.
 */

import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import EmbeddedPostgres from 'embedded-postgres';

const dataDir = join(__dirname, '..', '.pgdata');

/**
 * The slice of the Postgres client this script actually uses.
 *
 * `getPgClient()` hands back a `pg.Client`, and `pg` reaches this workspace only
 * as a transitive dependency of the embedded server, so its types are not
 * installed. Naming the three methods called here is cheaper, and more honest,
 * than adding a type-only dependency for a development convenience.
 */
type PgClient = {
  connect(): Promise<void>;
  query(text: string, values?: unknown[]): Promise<{ rowCount: number | null }>;
  end(): Promise<void>;
};

const PORT = Number(process.env.LOCAL_DB_PORT ?? 5433);
const USER = 'jack';
const PASSWORD = 'jack_dev_password';
const DATABASE = 'jack_market';

function createInstance(): EmbeddedPostgres {
  return new EmbeddedPostgres({
    databaseDir: dataDir,
    user: USER,
    password: PASSWORD,
    port: PORT,
    persistent: true,
    // initdb on a Windows host defaults to the OS code page (WIN1252 here), which
    // cannot store Arabic. The catalogue is bilingual, so the cluster must be UTF8.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {
      // Postgres is chatty on startup; failures still surface as thrown errors.
    },
  });
}

async function start(): Promise<void> {
  const pg = createInstance();

  if (!existsSync(dataDir)) {
    console.log('Initialising a new cluster...');
    await pg.initialise();
  }

  await pg.start();

  const existing = (await pg.getPgClient()) as PgClient;
  await existing.connect();
  const { rowCount } = await existing.query('SELECT 1 FROM pg_database WHERE datname = $1', [
    DATABASE,
  ]);
  if (rowCount === 0) {
    // template0 is required to override the encoding inherited from template1.
    await existing.query(`CREATE DATABASE "${DATABASE}" WITH ENCODING 'UTF8' TEMPLATE template0`);
    console.log(`Created database "${DATABASE}".`);
  }
  await existing.end();

  console.log('\nPostgres is running. Put this in apps/api/.env:\n');
  console.log(
    `DATABASE_URL=postgresql://${USER}:${PASSWORD}@localhost:${PORT}/${DATABASE}?schema=public\n`,
  );
  console.log('Press Ctrl+C to stop.');

  const shutdown = (): void => {
    void pg.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Hold the process open.
  await new Promise<never>(() => {
    /* never resolves */
  });
}

async function reset(): Promise<void> {
  const pg = createInstance();
  try {
    await pg.stop();
  } catch {
    // Not running; nothing to stop.
  }
  if (existsSync(dataDir)) {
    rmSync(dataDir, { recursive: true, force: true });
    console.log('Removed the local cluster.');
  }
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'start';

  if (command === 'start') {
    await start();
  } else if (command === 'reset') {
    await reset();
  } else {
    console.error(`Unknown command "${command}". Use "start" or "reset".`);
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
