#!/bin/bash
# 直下（ソース）→ dist-web（デプロイ用コピー）へ同期する。
# 対象外: manifest.json（start_url が意図的に異なる: 直下=./truth-reader-web.html, dist=./）
#         _worker.js（dist-web/ にのみ存在し、直接編集する）
set -euo pipefail
cd "$(dirname "$0")/.."
cp truth-reader-web.html dist-web/index.html
cp score-engine.js       dist-web/score-engine.js
cp additive-dict.js      dist-web/additive-dict.js
cp additive-levels.json  dist-web/additive-levels.json
cp recommendations.json  dist-web/recommendations.json
cp icon-180.png icon-192.png icon-512.png truth-reader-logo.jpg dist-web/
echo "sync_dist: OK（HTML+JS+JSON+画像を dist-web へコピー）"
