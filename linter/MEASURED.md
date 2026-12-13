# What this linter was measured against

A linter is worth exactly its false-positive rate. One that reports a hundred things
teaches its operator to ignore all of them, and a check nobody reads finds nothing. So
this was not written and shipped. It was written, pointed at a real indexer, and then
corrected twice because the real indexer showed it was wrong.

Everything below is reproducible:

```
git clone --depth 1 https://github.com/stellar/wallet-backend /tmp/wallet-backend
cd linter && go build -o readback-lint . && ./readback-lint /tmp/wallet-backend
```

## The three runs

| | findings | what changed |
| --- | --- | --- |
| First | 136 | as first written |
| Second | 130 | the discriminant is not always called `Type` |
| Third | 29 | a package constructor is not a union read; a guard on an ancestor counts |

219 Go files scanned, none unparseable.

**The first correction.** Stellar's XDR does not spell its discriminant one way. Most
unions carry `Type`, the versioned transaction metas carry `V`. The check knew only
`Type`, so every guarded read of a `TransactionMeta` in the indexer came back as suspect,
including this, which is correct:

```go
switch tx.UnsafeMeta.V {
case 1:
    meta := tx.UnsafeMeta.MustV1()
```

**The second correction, which was two mistakes.** `xdr.MustAddress("G...")` is a
constructor that panics on bad input, not a union arm read; its receiver is a package, not
a value. And a guard written on an ancestor of the subject counts, which real code does
constantly:

```go
if change.Type != xdr.LedgerEntryTypeAccount {
    continue
}
beforeAccount := change.Pre.Data.MustAccount()
```

The test names `change`; the read names `change.Pre.Data`. Requiring the two to be spelled
identically reported working code throughout the processors.

## What the 29 are

Two are the `participants-from-envelope` check, on functions named
`GetOperationsParticipants` and `GetOperationParticipants`. That is the check doing exactly
what it is for, on the file where it matters.

The other 27 are `unvalidated-field`, and they fall into two kinds, which the output
distinguishes for the reader rather than for the count.

Most are a `Must` accessor whose guard is in the caller, typically a dispatcher that
switches on the operation type before calling the handler. That is correct code, and no
check that reads one function at a time can see it. Each finding says so in its own words.

Some are worth the reader's time. The sharpest found so far is this, and its own comment
is the evidence:

```go
// SDK's ContractBalanceFromContractData already validated: map[0]=amount(i128), ...
entries := *val.MustMap()
return amount.String128(entries[0].Val.MustI128()), entries[1].Val.MustB(), entries[2].Val.MustB()
```

Three arm reads and three fixed indices, resting on a validation performed somewhere else.
The author knew: the comment is there to say so. It is not a defect today. It is a place
where correctness depends on an assumption that nothing in this function enforces, which
is the whole of what the RFP calls trusting unvalidated fields.

## What it still cannot see

Found while reading those results, recorded rather than quietly fixed: the example above
also indexes `entries[0]`, `[1]` and `[2]` with no length test, and an SCMap arriving with
fewer entries would panic before any arm check mattered. Indexing a decoded sequence
without a length test is the same mistake as reading an arm without a discriminant test,
and this tool does not look for it. It belongs in the next version rather than in a
hurried fourth check with no measurements behind it.

## Not a defect report

Nothing here has been reported to the wallet-backend maintainers, and nothing here should
be, in this form. These are the output of a tool reading one function at a time with no
type information. Confirming any of them means reading the callers, and this project does
not publish a finding it has not confirmed.
