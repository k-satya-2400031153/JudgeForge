#!/usr/bin/env bash
# Builds the three locked-down runner images used by the worker.
set -euo pipefail
cd "$(dirname "$0")/../runners"
for lang in python cpp java; do
  echo ">>> building judgeforge-${lang}:latest"
  docker build -f "${lang}.Dockerfile" -t "judgeforge-${lang}:latest" .
done
echo "Runner images ready:"
docker images --filter "reference=judgeforge-*" --format "  {{.Repository}}:{{.Tag}}  {{.Size}}"
