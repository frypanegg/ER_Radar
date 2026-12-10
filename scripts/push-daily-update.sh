#!/usr/bin/env bash
set -euo pipefail
# This runs only in the isolated Actions checkout, after its generated files are committed.
# A conflicting rebase must never leave conflict markers for deployment/reporting.
if ! git pull --rebase origin main; then
  if test -d "$(git rev-parse --git-path rebase-merge)" || test -d "$(git rev-parse --git-path rebase-apply)"; then
    git rebase --abort
  fi
  echo '::error::원격 변경과 충돌하여 게시를 중단했습니다. 로컬 수집 커밋은 보존했고 배포하지 않습니다.'
  exit 1
fi
git push origin HEAD:main
