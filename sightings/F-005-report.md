# WITHDRAWN: Operation result codes are served on the submit path but not on the read path

**Do not file this.** This finding was withdrawn on 20 December 2026 and the withdrawal is
recorded in `corpus/withdrawn.json` as F-005. The claim is about what reading the record costs,
not about a wrong or missing answer: Horizon serves `result_xdr` on the read path and the reason
is in it. A decode is a cost, and a cost is not a defect. This kit grades the difference between
a reader that answers wrongly and a reader that does not claim to answer, and this was the
second.

The text is kept because the withdrawal is part of the record and deleting the claim would hide
what was claimed. It is not a report waiting to be sent. Everything below this line is the
finding as it stood before it was withdrawn.

---

**Where it would have been filed:** https://github.com/stellar/stellar-horizon/issues

Not `stellar/go`. That monorepo was archived on 16 December 2025 and is read-only, and Horizon
was removed from it before the archive; `stellar-deprecated/horizon` points back at the
archived monorepo, so following either one is a loop. Horizon is developed at
`stellar/stellar-horizon`. Worth knowing before filing: Horizon is nearing end of life, and the
Stellar developers now point new work at RPC. That does not make this wrong, since anyone
reading history through Horizon today meets it, but it does bear on how much anyone will care.

---

## Summary

When a transaction is submitted and fails, Horizon returns `extras.result_codes.operations`,
an array of per-operation result codes, and documents it as part of the error response. When
the same failed transaction is read back later from `GET /transactions/{hash}`, those codes are
not there. The transaction resource carries `successful: false` and a base64 `result_xdr`, and
the operation resource carries `transaction_successful: false`, so a client reading history can
see that something failed but not what, without decoding XDR itself.

The information is present in `result_xdr` and the decoded shape already exists in Horizon's
own model. The asymmetry is between the two paths, not in what Horizon knows.

## Reproduction

One transaction, on testnet, where a `change_trust` operation fails with `op_cannot_delete`:
a trustline at zero balance that cannot be closed because a liquidity pool share still stands
on it.

```
b1e716a5d68248aa8b5f2a36af78e630164a3586af5d244d5a11bcfda779f3de
```

### What the ledger says

Decoding the transaction's own result with the canonical decoder:

```
$ stellar xdr decode --type TransactionResult --output json --input single-base64 \
    <<< "AAAAAAAAAGT/////AAAAAQAAAAAAAAAG////+QAAAAA="

{"fee_charged":"100","result":{"tx_failed":[{"op_inner":{"change_trust":"cannot_delete"}}]},"ext":"v0"}
```

The answer is `change_trust: cannot_delete`.

### What Horizon serves

```
$ curl -s https://horizon-testnet.stellar.org/transactions/b1e716a5d68248aa8b5f2a36af78e630164a3586af5d244d5a11bcfda779f3de
```

Fields returned: `_links, id, paging_token, successful, hash, ledger, created_at,
source_account, source_account_sequence, fee_account, fee_charged, max_fee, operation_count,
envelope_xdr, result_xdr, fee_meta_xdr, memo_type, signatures, preconditions`.

`successful` is `false`. There is no `result_codes` field.

```
$ curl -s https://horizon-testnet.stellar.org/transactions/b1e716a5.../operations
```

```json
{
  "id": "26852053930250241",
  "transaction_successful": false,
  "source_account": "GANMI5UI75TJOJTR33B35THBJRSUUZ75ZU6PNFDZEJUBAMUSWY5ENEKJ",
  "type": "change_trust",
  "type_i": 6,
  "asset_type": "credit_alphanum12",
  "asset_code": "POOLED",
  "asset_issuer": "GAQM76AXDU2JCDFZJSI3AHTROGS63UEZLPMAAN4JPNTCCVMIIDW7OLUH",
  "limit": "0.0000000",
  "trustee": "GAQM76AXDU2JCDFZJSI3AHTROGS63UEZLPMAAN4JPNTCCVMIIDW7OLUH",
  "trustor": "GANMI5UI75TJOJTR33B35THBJRSUUZ75ZU6PNFDZEJUBAMUSWY5ENEKJ"
}
```

The operation knows the transaction failed. It does not say why.

`/effects` and `/payments` for this transaction both return zero records, which is expected for
a failed transaction and is noted here so it is clear they were checked rather than assumed.

## Why it is worth reporting

Software that reads ledger history and presents a reason for failure has to decode `result_xdr`
to get one, while the same reason is handed to the submitter in JSON. Two consequences follow,
and the second is the one that matters:

1. Every history reader reimplements a decode Horizon already has.
2. A reader that does not reimplement it has no way to distinguish *why* among failures, so it
   either shows nothing or shows something generic. Neither is wrong on the wire, but a reader
   built against the submit path and then pointed at history silently loses a field it had.

## What would resolve it

Either serving the decoded codes on the read path under the name the error response already
uses, or stating in the transaction resource documentation that result codes are a submit-path
field and that history readers are expected to decode `result_xdr`. The second costs nothing
and removes the surprise, which is most of the problem.

## Provenance

Found by Readback, a conformance test kit for software that reads the Stellar ledger, as shape
D5. The expected answer is derived from the canonical decoder rather than from another library.
Three findings against Horizon from the same run were withdrawn after checking `/effects`,
which served what they claimed was missing; this one was checked against `/transactions`,
`/transactions/{hash}/operations`, `/effects` and `/payments` before being written up.

https://github.com/DevofNemo/readback
