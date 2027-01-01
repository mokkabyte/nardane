#!/usr/bin/env bash
# The browser for the tests (test.yml) and for the demo file of a release (image.yml).
set -euo pipefail
npm install --no-save --no-package-lock playwright-core@1.66.1
npx playwright-core install --with-deps --no-shell chromium
sudo apt-get install --yes fonts-dejavu-core # two layout tests fail with narrower fonts
# Make sure the browser is found, otherwise its tests would be skipped
node -e 'import("./test/helfer/browser.mjs").then(async m => { const b = await m.launch(); if (!b) process.exit(1); await b.close(); })'
