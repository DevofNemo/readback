# What this linter was measured against

A linter is worth exactly its false-positive rate. One that reports a hundred things
teaches its operator to ignore all of them, and a check nobody reads finds nothing. So
this was not written and shipped. It was written, pointed at a real indexer, and then
corrected three times because the real indexer showed it was wrong.

Everything below is reproducible:

```
git clone --depth 1 https://github.com/stellar/wallet-backend /tmp/wallet-backend
cd linter && go build -o readback-lint . && ./readback-lint /tmp/wallet-backend
```

## The six runs

| | findings | what changed |
| --- | --- | --- |
| First | 136 | as first written |
| Second | 130 | the discriminant is not always called `Type` |
| Third | 29 | a package constructor is not a union read; a guard on an ancestor counts |
| Fourth | 27 | a function that tests the outcome, or that only enumerates and delegates, is not deriving participants from the envelope |
| Fifth | 18 | the arm can be established by whoever calls the function, not only inside it |
| Sixth | 10 | a guard clause establishes it as firmly as a switch case, and the arm match has to ignore case |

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

## The third correction, which is the one worth reading

The second run flagged two functions in `internal/indexer/processors/participants.go`,
named `GetOperationsParticipants` and `GetOperationParticipants`. That looked like the check
doing exactly what it is for, on exactly the file where it would matter.

It was wrong, and the way it was wrong is the useful part.

Reading the history of that file turned up a commit from 2026-09-25, `9538b3c`, whose
subject is `fix(indexer): derive Soroban participants from executed meta, not the auth
tree`. Its message describes the defect better than any linter could:

> The declared authorization tree is submitter input. The host never checks entries that no
> require_auth call matched, so any address in it can be planted in a victim's history for a
> fraction of a cent.

and, further down, the other half:

> A failed transaction changes no state beyond its fee, but operation participants were
> still read from the envelope, so a failed payment or RevokeSponsorship attributed any
> named account at base-fee cost.

So the mistake the RFP names was real in this indexer, was found by its own maintainers, and
was fixed three months before this tool existed. The current code carries the reasoning in a
comment and attributes only the source and the fee-bump source when a transaction failed.
The two findings were against the fix.

The check now stands down on two signals, both learned from that code. A function that
distinguishes a failed transaction from a successful one has engaged with the exact
question, because the mistake is attributing what the envelope names whatever the outcome.
And a function that enumerates the operations and hands each to another is not the one
deciding anything: reading the envelope to find out which operations exist is not optional.

One detail of that correction is worth keeping. The first attempt watched only for a method
call, which is how the real indexer writes its delegation, and so it still flagged a fixture
that delegated to a plain function. Go writes the same thing two ways and the check has to
know both.

## What the 10 are

Most of what this check used to report was correct code it could not see the guard for.

**The fifth correction.** A `Must` accessor whose arm is established by the caller, typically
a dispatcher switching on the operation type before calling a handler, is correct code, and a
check reading one function at a time cannot tell it from an unguarded read. The check now
follows the call site: when every call of a function sits inside a switch case naming the arm
that function reads, the arm is established. Nine findings went, all of them dispatch tables.

**The sixth correction.** The other way real code filters a mixed stream is a guard clause:
a loop over ledger entry changes rejects every type but one and then calls a helper. The
check reads that now too, at a call site and inside a function itself. Eight more went.

Two of those eight were hidden by one letter. The accessor is `MustTrustLine` and the
constant is `LedgerEntryTypeTrustline`, with the L capitalised in one and not the other,
which is how the generated names actually are. An exact comparison walked past every
trustline guard in this repository over that, so the arm match ignores case.

Suppression never rests on the shape of a dispatch or a guard alone. The case or the
condition has to name the arm being read, so a dispatch table whose branches and reads are
swapped, and a guard naming one type while the helper reads another, are both still
reported. There is a test fixture for each, in the suite that asserts the check fires on its
own mistakes.

The ten that remain fall into two kinds, which the output distinguishes for the reader
rather than for the count. Most are an arm established somewhere the shape of the code does
not show: a value coming back from a helper that filters on type, or a validation that a
comment names and the code does not. Each finding says so in its own words.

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

## Running it without installing it

Deciding to install a linter in order to find out whether it is worth installing is a
circle most people do not walk round. The same checks are compiled to WebAssembly and
served on [the try page](try.html): drop a Go file on it, or paste one, and read what it
says. The file is parsed inside the page and is not sent anywhere, because there is
nothing there to send it to.

It is the same code. `linter/wasm.go` replaces the command line entry point and nothing
else changes, and `npm run check:browser` runs both over the same fixtures and fails if
their findings differ by so much as a line number.

## Reading the findings where the code is

A linter that prints to a terminal is run once by whoever installed it. The same findings
in SARIF appear on the pull request that introduced the line, beside the line, for everyone
on the team, without anybody installing anything or learning a new tool.

```
readback-lint --sarif ./path/to/your/indexer > readback.sarif
```

Run it from the root of the repository being scanned, so the paths in the file line up with
the ones code scanning knows about. In a workflow it is two steps: produce the file, then
hand it to `github/codeql-action/upload-sarif`.

Every finding is emitted at level `note` rather than `warning`, and that is a decision
rather than modesty. This tool cannot know a program is wrong. It knows that correctness
there rests on an assumption it cannot see established. Shipping these as warnings would
put a red mark on correct code in somebody else's repository, and a linter that does that
is switched off, after which it finds nothing at all. The help text on every rule carries
what that check cannot see, so a reviewer who meets a finding meets its limits in the same
breath.

Each finding carries a fingerprint built from the check, the file and the text of the line
rather than from the line number, so inserting something above a finding does not make code
scanning report it as new.

## Not a defect report

Two defects in this repository are reproduced rather than read: `D7` and `G6` run the same
adapter against the commit before each fix and against the fix itself, for
`wallet-backend#716`/`#729` and `#731`. That is a separate exercise from this linter and is
described in the sightings catalogue.

Nothing here has been reported to the wallet-backend maintainers, and nothing here should
be, in this form. The one finding that did look like a real defect turned out to be a
reading of their fix, which is the clearest argument available for the rule. These are the output of a tool reading one function at a time with no
type information. Confirming any of them means reading the callers, and this project does
not publish a finding it has not confirmed.
