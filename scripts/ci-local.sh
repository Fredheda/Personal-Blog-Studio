#!/usr/bin/env bash
# Needs `poetry install` once in backend/, `npm ci` once in frontend/ and
# `cd frontend && npm run e2e:install` once. A running local Azurite must be
# stopped: the storage contract starts its own on port 10000.
set -euo pipefail
cd "$(dirname "$0")/.."

step() {
  echo
  echo "==> $*"
}

step "workflow-lint"
if command -v actionlint >/dev/null 2>&1; then
  actionlint
else
  docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 -color
fi

step "backend-test"
(cd backend && poetry run pytest -v)

step "backend-lint"
(cd backend && poetry run ruff check . ../scripts/rules && poetry run ruff format --check . ../scripts/rules && poetry run pyright)

step "rules"
scripts/rules/run.sh

step "storage-contract"
docker run -d --rm --name blog-ci-azurite -p 127.0.0.1:10000:10000 mcr.microsoft.com/azure-storage/azurite:3.38.0@sha256:c26024d62bf4a5b88a40968afd217234c00e1fc9a4790dc6105d1ca7979f6eec \
  azurite-blob --blobHost 0.0.0.0 --inMemoryPersistence --skipApiVersionCheck >/dev/null
trap 'docker stop blog-ci-azurite >/dev/null 2>&1 || true' EXIT
timeout 30 sh -c 'until curl -s -o /dev/null http://127.0.0.1:10000; do sleep 1; done'
(cd backend && AZURITE_CONNECTION_STRING=UseDevelopmentStorage=true poetry run pytest -v tests/test_store_contract.py)
docker stop blog-ci-azurite >/dev/null

step "frontend-test"
(cd frontend && npm test)

step "frontend-checks"
(cd frontend && npm run lint && npm run build && npx tsc --noEmit)

step "frontend-e2e"
(cd frontend && npm run e2e)

echo
echo "ci-local: all checks passed."
