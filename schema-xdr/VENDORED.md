# These XDR definitions are not this project's code

The 13 `.x` files in this directory are the Stellar XDR definitions, copied unchanged from
https://github.com/stellar/stellar-xdr at tag `v30.0`. They are published by the Stellar Development
Foundation and contributors under the Apache License 2.0. Twelve of the files carry that notice at
the top. `Stellar-contract-config-setting.x` does not carry one upstream either.

Do not edit them. To compare each file with the tagged release:

```
node scripts/protocol-diff.mjs --from v28.0 --to v30.0 --verify
```
