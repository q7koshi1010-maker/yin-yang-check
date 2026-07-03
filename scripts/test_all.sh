#!/bin/bash
# Truth Reader 全テスト一括実行。プロジェクトルートから: bash scripts/test_all.sh
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/test_score_engine.mjs
node scripts/test_build_helpers.mjs
node scripts/test_additive_dict.mjs
node scripts/test_dist_sync.mjs
node scripts/test_worker.mjs
echo "test_all: ALL PASS"
