import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '../..');
const bash = process.env.MOVIX_TEST_BASH ?? (process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const original = (path) => Buffer.from(readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n'));
const schemaPath = 'apps/api/prisma/schema.prisma';
const sqlPath = 'apps/api/prisma/migrate-cost-weight-rounding.sql';
const preInvoiceSqlPath = 'apps/api/prisma/migrate-pre-invoice-recalculation.sql';
const script = readFileSync(join(root, 'infra/scripts/update-production.sh'), 'utf8').replaceAll('\r\n', '\n');
const backup = readFileSync(join(root, 'infra/scripts/backup-production.sh'), 'utf8').replaceAll('\r\n', '\n');
const preInvoiceSchema = original(schemaPath).toString();
const roundingSchema = preInvoiceSchema.replace(/model OrderPriceRecalculation \{[\s\S]*?\n\}/, (model) =>
  model.replace('reconciliationId      String?', 'reconciliationId      String')
    .replace('OrderReconciliation? @relation', 'OrderReconciliation @relation'),
);
const baselineSchema = roundingSchema.replace('  /// Null keeps the existing weight calculation. Positive values round up in kg.\n  weightRoundingStepKg Decimal?    @db.Decimal(12, 3)\n', '');

function fixture({ change = 'approved', migration = 'rounding', skipRoundingRelease = false,
  database = migration === 'pre-invoice' && !skipRoundingRelease ? 'ready' : 'missing',
  preInvoiceDatabase = 'missing', equal = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'movix-update-'));
  const repo = join(dir, 'repo'); const remote = join(dir, 'origin.git'); const bin = join(dir, 'bin');
  mkdirSync(repo); mkdirSync(bin); mkdirSync(join(repo, 'infra/scripts'), { recursive: true }); mkdirSync(join(repo, 'apps/api/prisma'), { recursive: true });
  git(dir, 'init', '--bare', remote); git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'qa@example.invalid'); git(repo, 'config', 'user.name', 'QA'); git(repo, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(repo, '.gitignore'), '.env.production\nbackups/\n');
  writeFileSync(join(repo, '.env.production'), 'POSTGRES_USER=qa\nPOSTGRES_DB=qa\n');
  writeFileSync(join(repo, 'docker-compose.server.yml'), 'services: {}\n');
  writeFileSync(join(repo, 'infra/scripts/update-production.sh'), script);
  writeFileSync(join(repo, 'infra/scripts/backup-production.sh'), backup);
  const startsAtRounding = migration === 'pre-invoice' && !skipRoundingRelease;
  writeFileSync(join(repo, schemaPath), startsAtRounding ? roundingSchema : baselineSchema);
  if (startsAtRounding) writeFileSync(join(repo, sqlPath), original(sqlPath));
  git(repo, 'add', '.'); git(repo, 'commit', '-m', 'baseline'); const base = git(repo, 'rev-parse', 'HEAD');
  const targetSchema = migration === 'pre-invoice' ? preInvoiceSchema : roundingSchema;
  const reviewedSqlPath = migration === 'pre-invoice' ? preInvoiceSqlPath : sqlPath;
  if (change !== 'ordinary') {
    writeFileSync(join(repo, schemaPath), targetSchema);
    writeFileSync(join(repo, sqlPath), original(sqlPath));
    if (migration === 'pre-invoice') writeFileSync(join(repo, preInvoiceSqlPath), original(preInvoiceSqlPath));
  } else writeFileSync(join(repo, 'app.txt'), 'application change');
  if (change === 'sql-tamper') writeFileSync(join(repo, reviewedSqlPath), Buffer.concat([original(reviewedSqlPath), Buffer.from('SELECT 1;\n')]));
  if (change === 'schema-tamper') writeFileSync(join(repo, schemaPath), targetSchema.replace('weightRoundingStepKg Decimal?', 'weightRoundingStepKg Int?'));
  if (change === 'self-update') writeFileSync(join(repo, 'infra/scripts/update-production.sh'), '# reviewed newer script\n'.repeat(100) + script);
  if (change === 'unknown-file') writeFileSync(join(repo, 'apps/api/prisma/unknown.sql'), 'SELECT 1;');
  git(repo, 'add', '.'); git(repo, 'commit', '-m', 'target'); const target = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'remote', 'add', 'origin', remote); git(repo, 'push', 'origin', 'main');
  if (!equal) git(repo, 'checkout', '--detach', base);
  const events = join(dir, 'events'); const state = join(dir, 'database-state'); const preInvoiceState = join(dir, 'pre-invoice-state');
  writeFileSync(events, ''); writeFileSync(state, database); writeFileSync(preInvoiceState, preInvoiceDatabase);
  const docker = `#!/usr/bin/env bash
set -euo pipefail
args="$*"
case "$args" in
  *"config -q"*) echo config >> "$MOCK_EVENTS" ;;
  *pg_dump*) echo backup >> "$MOCK_EVENTS"; [[ "\${BACKUP_FAIL:-0}" == 0 ]] || exit 1; [[ "\${BACKUP_EMPTY:-0}" == 0 ]] && printf 'mock-dump' || true ;;
  *"exec -T postgres sh -c"*)
    sql="$(cat)"
    if [[ "$sql" == *movix_weight_rounding_state* ]]; then echo check-rounding >> "$MOCK_EVENTS"; cat "$MOCK_STATE"
    elif [[ "$sql" == *movix_pre_invoice_state* ]]; then echo check-pre-invoice >> "$MOCK_EVENTS"; cat "$MOCK_PRE_INVOICE_STATE"
    elif [[ "$sql" == *'ALTER TABLE'* ]]; then
      [[ "$args" == *--single-transaction* && "$args" == *ON_ERROR_STOP=1* && "$args" == *lock_timeout=5s* ]] || exit 99
      echo migrate >> "$MOCK_EVENTS"; [[ "\${MIGRATION_FAIL:-0}" == 0 ]] || exit 1
      if [[ "$sql" == *'"weightRoundingStepKg"'* ]]; then echo apply-rounding >> "$MOCK_EVENTS"; printf ready > "$MOCK_STATE"; fi
      if [[ "$sql" == *'"reconciliationId" DROP NOT NULL'* ]]; then
        echo apply-pre-invoice >> "$MOCK_EVENTS"
        if [[ "\${PRE_INVOICE_POSTCHECK_FAIL:-0}" == 0 ]]; then printf ready > "$MOCK_PRE_INVOICE_STATE"; fi
      fi
    else echo check-jobs >> "$MOCK_EVENTS"; echo "\${ACTIVE_JOBS:-0}"; fi ;;
  *" build"*) echo build >> "$MOCK_EVENTS"; [[ "\${BUILD_FAIL:-0}" == 0 ]] ;;
  *"up -d"*) echo up >> "$MOCK_EVENTS" ;;
  *" ps"*) echo ps >> "$MOCK_EVENTS" ;;
  *"logs "*) echo logs >> "$MOCK_EVENTS" ;;
  *) echo "Unexpected docker command: $args" >&2; exit 98 ;;
esac
`;
  for (const [name, source] of Object.entries({ docker, curl: '#!/usr/bin/env bash\necho health >> "$MOCK_EVENTS"\nexit "${HEALTH_FAIL:-0}"\n', sleep: '#!/usr/bin/env bash\nexit 0\n' })) { const path = join(bin, name); writeFileSync(path, source); chmodSync(path, 0o755); }
  const unixBin = process.platform === 'win32' ? '/' + bin[0].toLowerCase() + bin.slice(2).replaceAll('\\', '/') : bin;
  const run = (extra = {}) => spawnSync(bash, ['-c', 'export PATH="$MOCK_BIN:$PATH"; exec bash infra/scripts/update-production.sh --yes'], { cwd: repo, encoding: 'utf8', timeout: 30000, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, MOCK_BIN: unixBin, MOCK_EVENTS: events, MOCK_STATE: state, MOCK_PRE_INVOICE_STATE: preInvoiceState, BACKUP_DIR: join(repo, 'backups'), HEALTH_RETRIES: '1', ...extra } });
  const log = () => readFileSync(events, 'utf8').trim().split('\n').filter(Boolean);
  return { repo, base, target, run, log, state, preInvoiceState, dir };
}
function success(result) { assert.equal(result.status, 0, result.stdout + result.stderr); }

test('approved migration: backup precedes SQL; single transaction and post-check precede restart; second run does not repeat', () => {
  const f = fixture(); success(f.run()); const events = f.log();
  assert.ok(events.indexOf('backup') < events.indexOf('build'));
  assert.ok(events.indexOf('build') < events.indexOf('migrate'));
  assert.ok(events.indexOf('migrate') < events.indexOf('up'));
  assert.equal(readFileSync(join(f.repo, '.git/movix-production-deployed'), 'utf8').trim(), f.target);
  assert.equal(existsSync(join(f.repo, '.git/movix-production-deployed.pending')), false);
  success(f.run()); assert.equal(f.log().filter(e => e === 'migrate').length, 1); assert.equal(f.log().filter(e => e === 'backup').length, 1);
});
test('SQL tampering, unapproved schema and unknown Prisma files stop before backup/build/migration even with --yes', () => {
  for (const change of ['sql-tamper', 'schema-tamper', 'unknown-file']) { const f = fixture({ change }); const result = f.run(); assert.equal(result.status, 3, result.stdout + result.stderr); assert.deepEqual(f.log(), ['config']); assert.equal(git(f.repo, 'rev-parse', 'HEAD'), f.base); }
});
test('failed or empty backups never advance checkout or run SQL', () => {
  for (const flag of ['BACKUP_FAIL', 'BACKUP_EMPTY']) { const f = fixture(); const result = f.run({ [flag]: '1' }); assert.notEqual(result.status, 0); assert.ok(!f.log().includes('build')); assert.ok(!f.log().includes('migrate')); assert.equal(git(f.repo, 'rev-parse', 'HEAD'), f.base); }
});
test('failed SQL never restarts services; retry after advanced checkout resumes and records success', () => {
  const f = fixture(); assert.equal(f.run({ MIGRATION_FAIL: '1' }).status, 6); assert.ok(!f.log().includes('up')); assert.equal(readFileSync(f.state, 'utf8'), 'missing'); assert.equal(git(f.repo, 'rev-parse', 'HEAD'), f.target);
  success(f.run()); assert.equal(f.log().filter(e => e === 'migrate').length, 2); assert.equal(f.log().filter(e => e === 'up').length, 1);
});
test('existing migration is verified and skipped; incompatible database is blocked', () => {
  const ready = fixture({ database: 'ready' }); success(ready.run()); assert.ok(!ready.log().includes('migrate')); assert.ok(ready.log().includes('up'));
  const bad = fixture({ database: 'incompatible' }); assert.equal(bad.run().status, 3); assert.ok(!bad.log().includes('backup'));
});
test('ordinary updates still back up and deploy, processing jobs prevent changes', () => {
  const f = fixture({ change: 'ordinary' }); success(f.run()); assert.ok(f.log().includes('backup')); assert.ok(!f.log().includes('migrate')); assert.ok(f.log().includes('up'));
  const busy = fixture(); assert.equal(busy.run({ ACTIVE_JOBS: '1' }).status, 4); assert.ok(!busy.log().includes('backup'));
});
test('same-code missing migration is repaired, build/health failures remain retryable', () => {
  const same = fixture({ equal: true }); success(same.run()); assert.ok(same.log().includes('migrate'));
  for (const flag of ['BUILD_FAIL', 'HEALTH_FAIL']) { const f = fixture(); assert.notEqual(f.run({ [flag]: '1' }).status, 0); success(f.run()); assert.equal(readFileSync(join(f.repo, '.git/movix-production-deployed'), 'utf8').trim(), f.target); }
});

test('updating the script itself is safe; same-code health failure is retried after SQL already committed', () => {
  const self = fixture({ change: 'self-update' }); success(self.run());
  const same = fixture({ equal: true }); assert.equal(same.run({ HEALTH_FAIL: '1' }).status, 5); success(same.run());
  assert.equal(same.log().filter(e => e === 'migrate').length, 1);
  assert.equal(same.log().filter(e => e === 'up').length, 2);
});

test('pre-invoice deployment applies only its migration and verifies it before restart', () => {
  const f = fixture({ migration: 'pre-invoice', change: 'self-update' });
  success(f.run());
  assert.deepEqual(f.log(), [
    'config', 'check-rounding', 'check-pre-invoice', 'check-jobs', 'backup', 'build', 'check-jobs',
    'migrate', 'apply-pre-invoice', 'check-pre-invoice', 'check-jobs', 'up', 'health', 'ps',
  ]);
  success(f.run());
  assert.equal(f.log().filter(event => event === 'migrate').length, 1);
});

test('skipping the rounding release applies both reviewed migrations in one transaction', () => {
  const f = fixture({ migration: 'pre-invoice', skipRoundingRelease: true });
  success(f.run());
  assert.deepEqual(f.log().filter(event => event === 'migrate' || event.startsWith('apply-')), [
    'migrate', 'apply-rounding', 'apply-pre-invoice',
  ]);
});

test('tampered pre-invoice SQL or unexpected schema changes are rejected before backup', () => {
  for (const change of ['sql-tamper', 'schema-tamper', 'unknown-file']) {
    const f = fixture({ migration: 'pre-invoice', change });
    const result = f.run();
    assert.equal(result.status, 3, result.stdout + result.stderr);
    assert.deepEqual(f.log(), ['config']);
    assert.equal(git(f.repo, 'rev-parse', 'HEAD'), f.base);
  }
});

test('pre-invoice migration guards incompatible columns and can retry a failed verification', () => {
  const incompatible = fixture({ migration: 'pre-invoice', preInvoiceDatabase: 'incompatible' });
  assert.equal(incompatible.run().status, 3);
  assert.ok(!incompatible.log().includes('backup'));
  const f = fixture({ migration: 'pre-invoice' });
  const result = f.run({ PRE_INVOICE_POSTCHECK_FAIL: '1' });
  assert.equal(result.status, 6, result.stdout + result.stderr);
  assert.ok(!f.log().includes('up'));
  assert.equal(readFileSync(join(f.repo, '.git/movix-production-deployed'), 'utf8').trim(), f.base);
  success(f.run());
  assert.equal(f.log().filter(event => event === 'up').length, 1);
});
