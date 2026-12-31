#!/usr/bin/env bash
# Only exact, reviewed database changes may run automatically, after a backup.
set -Eeuo pipefail

PROJECT_DIR="${MOVIX_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.server.yml}"
ENV_FILE="${ENV_FILE:-.env.production}"
REMOTE_NAME="${REMOTE_NAME:-origin}"
UPDATE_BRANCH="${UPDATE_BRANCH:-main}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3340/api/health/ready}"
HEALTH_RETRIES="${HEALTH_RETRIES:-30}"

# Approval is content-based, not filename-based. Updating any of these hashes
# requires another review of BOTH the schema transition and the complete SQL.
ROUNDING_SCHEMA_BEFORE=46b5f6786c63a9230f0096238eda6276eca871ef
ROUNDING_SCHEMA_AFTER=2921d82c96c26be648eac0a339886f8f9df9d2c9
ROUNDING_SQL_BLOB=66d7129ece64fccc60ca8254d2f19ff6be0b4423
ROUNDING_SQL_PATH=apps/api/prisma/migrate-cost-weight-rounding.sql
PRE_INVOICE_SCHEMA_AFTER=a9ebaeee73943b0112ce9350d2b43efc3cf3988f
PRE_INVOICE_SQL_BLOB=ad16c0409b376b5e54dfa0c1762ca0cfe7e3812d
PRE_INVOICE_SQL_PATH=apps/api/prisma/migrate-pre-invoice-recalculation.sql

dc() { docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }
usage() {
  cat <<'EOF'
用法：bash infra/scripts/update-production.sh [--yes]

可选环境变量：MOVIX_PROJECT_DIR、UPDATE_BRANCH、REMOTE_NAME、BACKUP_DIR、
COMPOSE_FILE、ENV_FILE、HEALTH_URL、HEALTH_RETRIES。

已审查迁移：收费重进位、待供应商账单重算。校验准确内容 -> 备份 -> 构建 -> 事务迁移 -> 启动。
其他 Prisma 目录变化继续拦截；--yes 只跳过确认，不跳过备份或迁移审查。
EOF
}
reject_database_change() {
  echo "错误：数据库变更不在已审查白名单内，本次未部署。" >&2
  echo "请审查 schema 与 SQL；禁止自动执行未知 SQL 或 Prisma db push。" >&2
  git diff --name-status --no-renames "$deployed_commit" "$target_commit" -- apps/api/prisma/ >&2
  exit 3
}
assert_no_processing_jobs() {
  local active
  active="$(dc exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT (SELECT count(*) FROM "ShipmentDispatchJob" WHERE status = 'PROCESSING')
     + (SELECT count(*) FROM "Order" WHERE "shipmentStatus" = 'GENERATING');
SQL
)"
  active="${active//[[:space:]]/}"
  if [[ "$active" != 0 ]]; then
    echo "错误：存在处理中/生成中的打单任务（$active）。旧服务保持运行，请等待任务完成后重试。" >&2
    exit 4
  fi
}
rounding_state() {
  dc exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
-- movix_weight_rounding_state: fail closed on incompatible existing columns/constraints.
SELECT CASE
  WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'SupplierCostVersion' AND column_name = 'weightRoundingStepKg') THEN 'missing'
  WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'SupplierCostVersion' AND column_name = 'weightRoundingStepKg' AND data_type = 'numeric' AND numeric_precision = 12 AND numeric_scale = 3 AND is_nullable = 'YES' AND column_default IS NULL) THEN 'incompatible'
  WHEN NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public."SupplierCostVersion"'::regclass AND conname = 'SupplierCostVersion_weightRoundingStepKg_check') THEN 'missing'
  WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public."SupplierCostVersion"'::regclass AND conname = 'SupplierCostVersion_weightRoundingStepKg_check' AND contype = 'c' AND convalidated AND NOT connoinherit AND replace(regexp_replace(pg_get_expr(conbin, conrelid), '[[:space:]()]', '', 'g'), '::numeric', '') = '"weightRoundingStepKg">0') THEN 'ready'
  ELSE 'incompatible'
END;
SQL
}
pre_invoice_state() {
  dc exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
-- movix_pre_invoice_state: only accept the expected column and existing FK.
SELECT COALESCE((
  SELECT CASE WHEN column_info.attnotnull THEN 'missing' ELSE 'ready' END
  FROM pg_attribute column_info
  WHERE column_info.attrelid = to_regclass('public."OrderPriceRecalculation"')
    AND column_info.attname = 'reconciliationId' AND NOT column_info.attisdropped
    AND column_info.atttypid = 'text'::regtype AND NOT column_info.atthasdef
    AND EXISTS (
      SELECT 1 FROM pg_constraint fk
      JOIN pg_attribute referenced ON referenced.attrelid = fk.confrelid AND referenced.attname = 'id' AND NOT referenced.attisdropped
      WHERE fk.conrelid = column_info.attrelid AND fk.conkey = ARRAY[column_info.attnum]
        AND fk.confrelid = to_regclass('public."OrderReconciliation"') AND fk.confkey = ARRAY[referenced.attnum]
        AND fk.contype = 'f' AND fk.convalidated AND fk.confdeltype = 'r' AND fk.confupdtype = 'c'
    )
), 'incompatible');
SQL
}
plan_reviewed_migration() {
  local path="$1" blob="$2" state_check="$3" state
  state="$("$state_check")"; state="${state//[[:space:]]/}"
  case "$state" in
    ready) echo "已审查迁移已生效，无需重复执行：$path" ;;
    missing)
      migration_paths+=("$path")
      migration_blobs+=("$blob")
      migration_checks+=("$state_check")
      ;;
    *) echo "错误：数据库字段或约束不兼容，未自动修改：$path" >&2; exit 3 ;;
  esac
}
write_deployed_commit() {
  printf '%s\n' "$1" > "$state_file.tmp"
  mv "$state_file.tmp" "$state_file"
}

# Parse the full deployment body before git merge can replace this script.
main() {
assume_yes=false
case "${1:-}" in
  "") ;;
  --yes) assume_yes=true ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
[[ $# -le 1 ]] || { usage >&2; exit 2; }
cd "$PROJECT_DIR"
PROJECT_DIR="$(pwd)"
for required in "$COMPOSE_FILE" "$ENV_FILE"; do
  [[ -f "$required" ]] || { echo "错误：找不到 $required" >&2; exit 1; }
done
for command in docker git curl mktemp; do
  command -v "$command" >/dev/null || { echo "错误：需要 $command" >&2; exit 1; }
done
[[ -z "$(git status --porcelain)" ]] || { echo "错误：仓库存在未提交改动。" >&2; git status --short >&2; exit 1; }
dc config -q
echo "获取 $REMOTE_NAME/$UPDATE_BRANCH 最新提交..."
git fetch "$REMOTE_NAME" "$UPDATE_BRANCH"
# Never pull/fetch again after review: build and migrate exactly this commit.
target_commit="$(git rev-parse 'FETCH_HEAD^{commit}')"
head_commit="$(git rev-parse HEAD)"
state_file="$(git rev-parse --git-path movix-production-deployed)"
deployed_commit="$head_commit"
if [[ -f "$state_file" ]]; then
  read -r deployed_commit < "$state_file"
  [[ "$deployed_commit" =~ ^[0-9a-f]{40}$ ]] || { echo "错误：部署记录无效" >&2; exit 1; }
  git cat-file -e "$deployed_commit^{commit}"
  git merge-base --is-ancestor "$deployed_commit" "$head_commit"
fi
git merge-base --is-ancestor "$head_commit" "$target_commit" || { echo "错误：目标不能快进合并，请先核查分支。" >&2; exit 1; }

rounding_applicable=false
pre_invoice_applicable=false
migration_paths=()
migration_blobs=()
migration_checks=()
schema_after="$(git rev-parse "$target_commit:apps/api/prisma/schema.prisma")"
rounding_sql="$(git rev-parse --verify "$target_commit:$ROUNDING_SQL_PATH" 2>/dev/null || true)"
pre_invoice_sql="$(git rev-parse --verify "$target_commit:$PRE_INVOICE_SQL_PATH" 2>/dev/null || true)"
if [[ "$rounding_sql" == "$ROUNDING_SQL_BLOB" ]]; then
  if [[ "$schema_after" == "$ROUNDING_SCHEMA_AFTER" && -z "$pre_invoice_sql" ]]; then
    rounding_applicable=true
  elif [[ "$schema_after" == "$PRE_INVOICE_SCHEMA_AFTER" && "$pre_invoice_sql" == "$PRE_INVOICE_SQL_BLOB" ]]; then
    rounding_applicable=true
    pre_invoice_applicable=true
  fi
fi
if ! git diff --quiet "$deployed_commit" "$target_commit" -- apps/api/prisma/; then
  [[ "$rounding_applicable" == true ]] || reject_database_change
  schema_before="$(git rev-parse "$deployed_commit:apps/api/prisma/schema.prisma")"
  if [[ "$schema_before" != "$ROUNDING_SCHEMA_BEFORE" && "$schema_before" != "$ROUNDING_SCHEMA_AFTER" ]]; then
    [[ "$pre_invoice_applicable" == true && "$schema_before" == "$PRE_INVOICE_SCHEMA_AFTER" ]] || reject_database_change
  fi
  while IFS=$'\t' read -r status path; do
    case "$status:$path" in
      M:apps/api/prisma/schema.prisma|A:"$ROUNDING_SQL_PATH") ;;
      A:"$PRE_INVOICE_SQL_PATH") [[ "$pre_invoice_applicable" == true ]] || reject_database_change ;;
      *) reject_database_change ;;
    esac
  done < <(git diff --name-status --no-renames "$deployed_commit" "$target_commit" -- apps/api/prisma/)
fi
if [[ "$rounding_applicable" == true ]]; then
  plan_reviewed_migration "$ROUNDING_SQL_PATH" "$ROUNDING_SQL_BLOB" rounding_state
fi
if [[ "$pre_invoice_applicable" == true ]]; then
  plan_reviewed_migration "$PRE_INVOICE_SQL_PATH" "$PRE_INVOICE_SQL_BLOB" pre_invoice_state
fi
if [[ "$deployed_commit" == "$target_commit" && "${#migration_paths[@]}" == 0 && ! -f "$state_file.pending" ]]; then
  echo "代码及已审查数据库迁移均已是最新状态。"; exit 0
fi
echo "待部署提交：$target_commit"
git log --oneline "$deployed_commit..$target_commit"
for path in "${migration_paths[@]}"; do echo "将于备份成功后自动执行已审查迁移：$path"; done
assert_no_processing_jobs
if [[ "$assume_yes" != true ]]; then
  read -r -p "将备份并部署以上提交，是否继续？[y/N] " confirmation
  [[ "$confirmation" =~ ^[Yy]$ ]] || { echo "已取消。"; exit 0; }
fi

echo "执行数据库备份..."
COMPOSE_FILE="$COMPOSE_FILE" ENV_FILE="$ENV_FILE" bash "$PROJECT_DIR/infra/scripts/backup-production.sh"
# Preserve the last successful release if merge/build/migration/health later fails.
[[ -f "$state_file" ]] || write_deployed_commit "$head_commit"
printf '%s\n' "$target_commit" > "$state_file.pending.tmp"
mv "$state_file.pending.tmp" "$state_file.pending"
git merge --ff-only "$target_commit"
echo "构建新镜像..."
dc build
assert_no_processing_jobs
if [[ "${#migration_paths[@]}" != 0 ]]; then
  migration_file="$(mktemp)"
  trap 'rm -f "$migration_file"' EXIT
  for index in "${!migration_paths[@]}"; do
    path="${migration_paths[$index]}"
    [[ "$(git show "$target_commit:$path" | git hash-object --stdin)" == "${migration_blobs[$index]}" ]] || { echo "错误：迁移内容校验失败：$path" >&2; exit 3; }
    git show "$target_commit:$path" >> "$migration_file"
    printf '\n' >> "$migration_file"
  done
  echo "执行已审查迁移（单事务，失败即停止；不重启现有服务）..."
  if ! dc exec -T postgres sh -c 'PGOPTIONS="-c search_path=public -c lock_timeout=5s -c statement_timeout=60s" psql -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$migration_file"; then
    echo "错误：迁移失败并回滚，未启动新版本；修复原因后重跑本脚本。" >&2; exit 6
  fi
  for index in "${!migration_checks[@]}"; do
    state="$("${migration_checks[$index]}")"; state="${state//[[:space:]]/}"
    [[ "$state" == ready ]] || { echo "错误：迁移后核验失败，未启动新版本：${migration_paths[$index]}" >&2; exit 6; }
  done
fi
assert_no_processing_jobs
echo "启动新版本服务..."
dc up -d
for ((attempt = 1; attempt <= HEALTH_RETRIES; attempt++)); do
  if curl --fail --silent --show-error --max-time 5 "$HEALTH_URL"; then
    write_deployed_commit "$target_commit"
    rm -f "$state_file.pending"
    echo; echo "更新完成。"; dc ps; exit 0
  fi
  sleep 2
done
echo "错误：新版本未就绪；部署记录未推进，重跑可重试；不会自动回滚数据库。" >&2
dc logs --tail=120 api worker >&2
exit 5
}
main "$@"
