# The attestation contract

`src/lib.rs` is the whole of it: `record(run_id, result_hash)` stores a hash and the ledger's time
under a run id and refuses a run id it already holds, and `get(run_id)` reads it back. There is no
administrator, no upgrade and no delete.

```sh
npm run test:contract     # its tests
npm run check:contract    # rebuild it and compare the bytes with the deployed code
```

The rebuild gives the deployed bytes with rustc 1.97.0 and the `wasm32v1-none` target. Another
compiler version gives other bytes from the same source.

## Keeping the record alive

Three ledger entries expire separately: the record, the contract instance and the contract's code.
One command renews all three, for about 174 days unless a number of ledgers is given:

```sh
READBACK_ATTEST_SOURCE=<key name> node generate/attest.mjs --extend
```

An expired entry is archived and not deleted. It can still be read and restored, and its run id
still cannot be recorded again.

## After a testnet reset

Stellar clears testnet from time to time, and the contract and its records go with it.
`npm run verify` then says that the network was reset and falls back on
`corpus/attestation-evidence.json`, which holds the signed transaction, its result and the header
of its ledger. `node generate/attest.mjs --verify --offline` runs that comparison alone. It shows
which account signed which hash. It does not prove that the network accepted the transaction, or
when: that would take the ledger's full transaction set and the validators' signed messages, and
neither is kept here.

A contract's address follows from the network, the deploying account and a salt, so the same
account can put the contract back at the published address. This needs the key of
`GBL5PBR4JJYYDPMJHVKS6I23FTPATYUCRXH4TG3Y5QA4KIEFE6BFBOFF`, here called `deployer`:

```sh
cp corpus/attestation-evidence.json corpus/attestation-evidence-before-reset.json
stellar keys fund deployer --network testnet
(cd contract && stellar contract build)
stellar contract deploy --network testnet --source-account deployer \
  --wasm contract/target/wasm32v1-none/release/attest.wasm \
  --salt 1acefe6f2c5bae53d13c663a2665c48bf1d8239d622deb5137ee717c9be3c19c
```

It has to print `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN`. Then record the
published run again, renew it and put the new figures into the documents:

```sh
READBACK_ATTEST_SOURCE=deployer node generate/attest.mjs docs/result.json
READBACK_ATTEST_SOURCE=deployer node generate/attest.mjs --extend
node scripts/stamp-attestation.mjs
npm run report && npm run docs
```

The new record carries the date of the new recording. Say so wherever the old date was given: the
same steps would let the holder of that key record any hash under this run id after a reset, which
is why a record is only as old as the network it is on.

The corpus does not depend on any of this. Its bytes are in the repository and
`node scripts/check-hashes.mjs` checks them offline. Only the Horizon reader needs the network, and
after a reset its answers are reported as not measured. To have them back, build the transactions
again with `node generate/build.mjs --all`. That gives every one a new hash, and with them the
corpus a new digest and the run a new id.
