# Running Readback

Instructions for a person or a tool that has to run this repository.

## The one command

Needs Node 22.12 or newer, git and a network connection. No account, no key, no environment
variables.

```
git clone https://github.com/DevofNemo/readback && cd readback && npm ci && npm run run
```

It puts all 54 shapes to `horizon` and `js-sdk`. The last lines should say `handled 100`, `wrong 0`,
`crashed 0` and `not covered 8`, and the exit code is 0. The other four readers are listed as skipped
because they need a build.

Without a network, `horizon` is reported as not measured and `js-sdk` still runs.

## More checks

```
npm run verify                          # read this run's hash back from Stellar testnet
node scripts/check-claims.mjs           # published figures against the files that measure them
npm run check:hashes                    # every stored envelope against its transaction hash
npm test                                # the kit's own tests
```

Run `node generate/attest.mjs --verify docs/result.json` in place of `npm run verify` after
`npm run report`. A run with two readers is a different run, and the contract does not hold it.

## With more tools installed

```
npm run build:readers                   # Rust and Go: go-sdk, rust-xdr, ingest-sdk
npm run build:wallet-backend            # Go: clones wallet-backend and builds its reader
npm run report                          # all six readers, then out/index.html
npm run check:truth                     # Stellar CLI 30 or newer: derives every answer again
npm run check:contract                  # Stellar CLI and Rust 1.97.0 with wasm32v1-none
```

## Changing something

- Never edit `corpus/fixtures/`, `docs/*.html`, `docs/result.json` or a file that says it is generated.
- Never put a secret key in the repository.
- Text in the repository is in English.
- Changing an adapter, a fixture or a graded key changes the run id, and the run has to be recorded
  again. [CONTRIBUTING.md](CONTRIBUTING.md) explains it.
