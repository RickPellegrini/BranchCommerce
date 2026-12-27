#!/usr/bin/env bash
# Transitional build: keep the deployed UI and add the authenticated download route.
set -euo pipefail
: "${1:?Informe um diretório novo para a compilação de transição}"
base_tree=9a83dcd827a38af0b77443735457b73388414edb
git cat-file -e "$base_tree^{tree}"
mkdir "$1"
git archive "$base_tree" | tar -x -C "$1"
# The dependency update needs both the compatible catalog parser and jsdom test imports.
for source in package.json package-lock.json proxy.ts app/api/files/route.ts \
  lib/administrativo/private-files.ts lib/administrativo/ops-files.ts lib/administrativo/private-files.test.ts \
  app/api/ml/catalog-offers/route.ts lib/branch-hunter/{calculator-connection,freight-extension,offer-logistics-dom,shipping-records,shipping-selected}.test.ts; do
  mkdir -p "$1/$(dirname "$source")"
  cp "$source" "$1/$source"
done
