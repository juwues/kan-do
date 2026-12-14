// The gate CLI fetches the E2E coverage record of `main` through `gh` (#1241, scripts/e2e-coverage.mjs). No unit test
// may reach the network or the shared cache in `.git/e2e-coverage/`: every gate process a test starts inherits this, and
// a test that needs a record passes its own file as `E2E_COVERAGE_RECORD`.
process.env.E2E_COVERAGE_RECORD = 'off'
