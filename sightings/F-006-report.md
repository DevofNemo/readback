# data_sponsorship_removed names the sponsor as the account, not the entry's owner

**Where to file:** https://github.com/stellar/stellar-horizon/issues

Not `stellar/go`. That monorepo was archived on 16 December 2025 and is read-only, and Horizon
was removed from it before the archive; `stellar-deprecated/horizon` points back at the
archived monorepo, so following either one is a loop. Horizon is developed at
`stellar/stellar-horizon`.

---

## Summary

When a sponsorship over a data entry is revoked, Horizon emits one
`data_sponsorship_removed` effect whose `account` and `former_sponsor` are the same address:
the sponsor. The account that owns the data entry, and that now carries the reserve, appears
in no effect for the transaction.

A reader following effects is therefore told two things that are not so. That the released
reserve belongs to the sponsor, and that the entry was sponsored by its own owner.

The equivalent revocation against a trustline is correct: `trustline_sponsorship_removed`
names the owner in `account` and the sponsor in `former_sponsor`, two different addresses. The
asymmetry between the two is why this reads as a defect rather than a modelling choice.

## Reproduction

Two transactions on testnet, one for each entry type. Both are a `revoke_sponsorship`
submitted by the sponsor.

Data entry:

```
81cf3e4b1fa7e66439281a7615695952f5ea9fd67780f63690ff6ceb47eeb4de
```

Trustline, for contrast:

```
7eb13ae47fdf414731eb3b2cd601671202b04d57afa49cf80f30865066ddf37f
```

### What the ledger says

The reserve accounting is in the transaction meta. For the data entry transaction, the owner
`GDSBQN2HPCY7XUWZ3M7DWT7XTKVV7MFPMTCGOD4XA5JCFWWWA7PQGC7Z` has `numSponsored` fall from 1 to
0, and the sponsor `GDPDFC47AU5M5NFM43KJ6QYS6D7O5ONDHXPWIBRPGE36QFJ6WUYYFVNT` has
`numSponsoring` fall from 1 to 0. The owner now carries the reserve.

### What Horizon serves

```
$ curl -s https://horizon-testnet.stellar.org/transactions/81cf3e4b.../effects
```

```json
{
  "type": "data_sponsorship_removed",
  "account": "GDPDFC47AU5M5NFM43KJ6QYS6D7O5ONDHXPWIBRPGE36QFJ6WUYYFVNT",
  "former_sponsor": "GDPDFC47AU5M5NFM43KJ6QYS6D7O5ONDHXPWIBRPGE36QFJ6WUYYFVNT",
  "data_name": "readback.sponsored"
}
```

`account` and `former_sponsor` are the same address. The owner `GDSBQN2H` is absent.

The trustline revocation, served the same way:

```json
{
  "type": "trustline_sponsorship_removed",
  "account": "GBU5LYST4TAEI3F5UWGUHLZNZUHN4CUAEM75GQZR6KUGNYTRMFZJY2EX",
  "former_sponsor": "GBJCCNW4KVMYKWNOEEL6VRZCAV5ZYUVJQPXT6KCHW2UAHK2LMKPMF4YN"
}
```

Owner and sponsor, correctly, and distinct.

### Horizon has the right answer one endpoint away

This is not a limit on what Horizon knows. The same transaction's operation record carries the
owner:

```
$ curl -s https://horizon-testnet.stellar.org/transactions/81cf3e4b.../operations
```

```json
{
  "type": "revoke_sponsorship",
  "data_account_id": "GDSBQN2HPCY7XUWZ3M7DWT7XTKVV7MFPMTCGOD4XA5JCFWWWA7PQGC7Z",
  "data_name": "readback.sponsored"
}
```

So a reader that uses effects gets the sponsor, and a reader that uses operations gets the
owner, for the same entry in the same transaction.

## Where it comes from

`internal/ingest/processors/effects_processor.go`, in `addLedgerEntrySponsorshipEffects`. The
arms that pick the account to attribute the effect to:

```go
case xdr.LedgerEntryTypeAccount:
    a := data.MustAccount().AccountId
    accountID = &a
case xdr.LedgerEntryTypeTrustline:
    tl := data.MustTrustLine()
    accountID = &tl.AccountId
    ...
case xdr.LedgerEntryTypeData:
    muxedAccount = e.operation.SourceAccount()
    details["data_name"] = data.MustData().DataName
```

The account and trustline arms read the account id out of the ledger entry. The data arm takes
the operation's source account instead, which in a revocation is the sponsor, and that is the
address that reaches `account`.

`DataEntry` carries its own owner. From `Stellar-ledger-entries.x`:

```
struct DataEntry
{
    AccountID accountID; // account this data belongs to
    string64 dataName;
    DataValue dataValue;
```

So the data arm appears to want the same shape as the two above it:

```go
case xdr.LedgerEntryTypeData:
    a := data.MustData().AccountId
    accountID = &a
    details["data_name"] = data.MustData().DataName
```

The `LedgerEntryTypeClaimableBalance` arm immediately below also uses
`e.operation.SourceAccount()`. Whether that one is wrong too is a separate question and is not
claimed here. A claimable balance has claimants rather than a single owning account, so the
operation source may well be deliberate there. Only the data entry case was reproduced.

## Why it is worth reporting

Any software that builds a view of reserve ownership from effects, which is the documented way
to follow balance and reserve movement, attributes this reserve to the wrong account. The
error is silent: the effect is present, well formed, and names a real account, so nothing in
the response suggests the value should be doubted. A reader has no way to notice except by
decoding the meta, which is the work effects exist to save.

It also tells the reader something self-contradictory, that an entry was sponsored by its own
owner, which is not a state the protocol produces.

## What would resolve it

Taking the account id from the data entry, as the account and trustline arms do.

## Provenance

Found by Readback, a conformance test kit for software that reads the Stellar ledger, as shape
E2. The expected answer is derived from the canonical decoder rather than from another
library. Reproduced live against horizon-testnet on 22 December 2026, and checked against
`/transactions/{hash}/effects` and `/transactions/{hash}/operations` before being written up.

While preparing this report, one claim in the project's own notes was found to be wrong and
corrected: an earlier note said the owner appeared in no operation record either. It does. The
report says so above, because it changes what the finding is, from Horizon not knowing the
owner to Horizon having it and the effect not using it.

Three other findings against Horizon from the same run were withdrawn after checking
`/effects`, which served what they claimed was missing.

https://github.com/DevofNemo/readback
