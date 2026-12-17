# What v30.0 added

Union arms declared in the XDR at v28.0, against the schema this corpus is
built on. A corpus is a photograph; this is how it finds out what moved.

| what | value |
| --- | --- |
| from | v28.0 |
| to | v30.0 |
| arms before | 581 |
| arms after | 583 |
| added | 2 |
| added and reachable from a transaction | 2 |
| of those, reached by this corpus | 1 |

## Where the denominator comes from

Every coverage number this project publishes is computed from the `.x` files
vendored in `schema-xdr/`. Against `v30.0`:

every file is present and byte for byte identical.

## Arms added, and whether anything here meets them

| arm | carries | reached |
| --- | --- | --- |
| `Stellar-ledger.x:StellarValue.ext::STELLAR_VALUE_SIGNED_MS` | `signedMsValue` | yes |
| `Stellar-ledger.x:StellarValue.ext::STELLAR_VALUE_EMPTY_TX_SET_MS` | `proposedMsValue` | no |

An arm nothing reaches is a shape this corpus could be given. It is not a defect
in anybody's software, and it will not become one until somebody measures it.

