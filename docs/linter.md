# What this linter was measured against

A linter is worth exactly its false-positive rate. One that reports a hundred things
teaches its operator to ignore all of them, and a check nobody reads finds nothing. So
this was not written and shipped. It was written, pointed at a real indexer, and then
corrected nine times, in eight rounds, because it was wrong. The eighth correction came from
the first three repositories it was pointed at that were not that indexer, which is the point of
the section at the end of this file. The ninth came from a two-line test.

The request for proposals asks for a clean run on current wallet-backend. This is not one.

Everything below is reproducible:

```
git clone https://github.com/stellar/wallet-backend /tmp/wallet-backend
git -C /tmp/wallet-backend checkout b6676f8f
cd linter && go build -o readback-lint . && ./readback-lint /tmp/wallet-backend
```

The revision is pinned, and it is the one in `adapters/wallet-backend/REVISION`. The recipe
used to clone main at whatever it happened to be, so the figures below were measured against
a tree that moves. The count published before this one was taken on a day when main held one
more Go file than the pinned revision does, so the figure could not be landed on again, and a
number nobody can reach twice is not a measurement.

## The nine runs

| run | findings | what changed |
| --- | --- | --- |
| First | 136 | as first written |
| Second | 130 | the discriminant is not always called `Type` |
| Third | 29 | a package constructor is not a union read; a guard on an ancestor counts |
| Fourth | 27 | a function that tests the outcome, or that only enumerates and delegates, is not deriving participants from the envelope |
| Fifth | 18 | the arm can be established by whoever calls the function, not only inside it |
| Sixth | 10 | a guard clause establishes it as firmly as a switch case, and the arm match has to ignore case |
| Seventh | 11 | three rules stopped going silent: the pointer half, which had never run; recursion, which any comparison turned off; and participants, which a parameter's type name suppressed |
| Eighth | 11 | a recover wrapper establishes the arm as firmly as a discriminant test; found on stellar-rpc, where it removed 32 findings and changed nothing here |
| Ninth | 16 | a read through a plain variable is reported; before, any bare name was taken for a package |

219 Go files scanned at `b6676f8f`, none unparseable. Nine corrections over eight rows
after the first: the second and third were made in the same round. The eighth left this repository's
figure at 11 and is in the table because it is a correction to the check, which is what this table
records.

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

**The fourth correction.** A function that tests the outcome before it collects, or that
only enumerates and hands the work to something else, is not deriving participants from the
envelope. Both were reported until the indexer showed what they look like in practice. This
is the correction the table counts fourth, and it had no paragraph of its own until now: the
prose ran first, second, third, fifth, sixth, so a reader following the table along could not
map the rows to the text.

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

**The seventh correction.** Three of the published rules did less than they said, and nobody
noticed because each failure was silence rather than noise.

The `unvalidated-field` check has promised since the first release to find "a pointer field
dereferenced with no nil test anywhere in the same function". It never did. The scan collected
the dereferences and the nil tests into two fields and the analysis read neither, so half the
rule the RFP names first existed only as a sentence in the JSON. Implementing it literally
reported 1090 places in this indexer, because dereferencing a pointer field is ordinary Go; it
is now restricted to values the function was handed from the `xdr` and `ingest` packages, where
an empty optional field is the sender's choice rather than the programmer's. That finds one
place here, in a test helper that reads `tx.Envelope.V1` without asking which envelope version
it has.

`uncapped-recursion` treated any comparison at all as a bound, so `for i := 0; i < len(entries);
i++`, which is how anybody walks an `ScVec`, turned the check off, and so did looking at the data
with `v.I128.Hi > 0`. A bound now has to name a size or a budget and must not be a loop's own
condition: a loop bounds one level's breadth, not the depth the sender chose.

`participants-from-envelope` scanned the whole function declaration including its parameter
list, so a function that took an `xdr.LedgerCloseMeta` and never opened it counted as touching
the meta. It also treated writing the answer into a `Participants` field as delegating to
somebody else. Both are what the mistake looks like when real code makes it. The scan reads the
body now, delegation means a call, and the promised "name or result" finally reads the result.

Two smaller ones came with them. Reading a discriminant, or assigning to it, used to count as
testing it, so a `fmt.Println(change.Type)` above an unguarded read silenced the finding; only a
comparison or a switch establishes an arm now. And a `Must...` method that takes an argument is
not an XDR arm accessor, so `db.MustGetString(key)` no longer produces a finding whose text
asserts a union and a discriminant that do not exist in the code it points at.

**The ninth correction.** The check told a package from a value by spelling alone: a lower-case
name with no field path was a package. That is right for `xdr.MustAddress("G...")` and wrong for the
plainest form of the mistake, which it passed over without a word:

```go
func amount(v xdr.ScVal) int64 { return int64(v.MustI64()) }
```

A name that the function or the file declares is a value now, whether it is a parameter, a
receiver, a local, a range variable or a package-level variable. Three more guards had to be
recognised with it, or correct code would have been reported in the same breath: a result union is
tagged by `Code` and not by `Type`, a switch may convert its tag as in
`switch xdr.MemoType(memo.Type)`, and `MustType()` on a view reads the discriminant itself. Five
more findings came with it here, and none went.

What it still misses is a package-level variable declared in another file, because this tool reads
one file at a time.

## What the 16 are

Most of what this check used to report was correct code it could not see the guard for.
These sixteen are what is left after nine corrections, at `b6676f8f`:

| where | what is read |
| --- | --- |
| `accounts.go:161` | `change.Pre.Data.MustAccount()` |
| `accounts.go:162` | `change.Post.Data.MustAccount()` |
| `effects.go:303` | `prevLedgerEntryState.Data.MustTrustLine()` |
| `effects.go:475` | `prevLedgerEntryState.Data.MustAccount()` |
| `effects.go:527` | `prevLedgerEntryState.Data.MustData()` |
| `effects.go:586` | `prevLedgerEntryState.Data.MustAccount()` |
| `effects.go:617` | `prevLedgerEntryState.Data.MustAccount()` |
| `processors_test_utils.go:358` | `*tx.Envelope.V1` |
| `sac_balances.go:143` | `val.MustMap()` |
| `sac_balances.go:144` | `entries.Val.MustI128()` |
| `sac_balances.go:144` | `entries.Val.MustB()` |
| `sac_balances.go:144` | `entries.Val.MustB()` |
| `transaction_operation_wrapper.go:216` | `c.MustV0()` |
| `contract_deployment.go:226` | `preimage.MustFromAddress()` |
| `helpers.go:220` | `txMeta.MustV4()` |
| `rpc_service.go:303` | `ledgerEntryData.MustAccount()` |

The eighth is the one the pointer half found, and it is the mildest of them: a test helper
reaching into `Envelope.V1` without asking which envelope version it was handed. The three
on one line of `sac_balances.go` are three reads in one expression, and the line above them opens
the map they come from. `c.MustV0()` reads a claimant, a union with one arm today. Two are in
integration test helpers. `rpc_service.go` reads the account arm of an entry an RPC server sent
back, which is right as long as the server answers with the entry it was asked for.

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
served on [the try page](https://devofnemo.github.io/readback/try.html): drop a Go file on it, or paste one, and read what it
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

## Pointed at three repositories that are not wallet-backend

A false-positive rate measured against one repository is a rate measured against one
author's habits. So the check was pointed at three more, each of them Go that reads the
Stellar ledger, each of them code it had never seen:

```
for r in stellar-rpc stellar-etl go; do git clone https://github.com/stellar/$r /tmp/lint/$r; done
git -C /tmp/lint/stellar-rpc checkout 0951cf8b
git -C /tmp/lint/stellar-etl checkout 7e3fc9af
git -C /tmp/lint/go checkout aab2ea4a
cd linter && go build -o readback-lint .
for r in stellar-rpc stellar-etl go; do (cd /tmp/lint/$r && /path/to/readback-lint .); done
```

Each figure is a count at that revision.

| repository | files scanned | findings, before the eighth correction | after the eighth | after the ninth |
| --- | --- | --- | --- | --- |
| stellar/stellar-rpc | 255 | 32 | 0 | 0 |
| stellar/stellar-etl | 60 | 29 | 29 | 35 |
| stellar/go | 381 | 23 | 23 | 38 |
| stellar/wallet-backend | 219 | 11 | 11 | 16 |

**The eighth correction.** All 32 of stellar-rpc's findings were
one idiom. The Go SDK offers `xdr.Try` and `xdr.TryVoid`, which run a closure and convert a
panic into an error, and stellar-rpc wraps its blocks of `Must` calls in them:

```go
return xdr.Try(func() protocol.GetLatestLedgerResponse {
    header := headerEntry.MustHeader()
    return protocol.GetLatestLedgerResponse{
        Hash:            hex.EncodeToString(headerEntry.MustHash().MustRaw()),
        ProtocolVersion: header.MustLedgerVersion().MustValue(),
        ...
```

Nothing downstream can see a value read off the wrong arm, because there is no value: the
panic comes back as an error and the next line checks it. That is as firm a guarantee as a
discriminant test and a different shape, which is why the guard pass walked past it. The
check now recognises those two helpers by name and nothing else: a project that writes its
own recover helper still gets a finding until this list names it, because treating any
enclosing closure as a wrapper would silence every `Must` call written inside one.

**The 73 that remain in the other three are not confirmed, and most of them are two shapes.** Nothing here has been
reported to anybody, for the same reason as the wallet-backend findings: confirming one
means reading the callers, and this project does not publish a finding it has not
confirmed. What can be said is which kind each looks like.

The first shape is a union with one arm today. `internal/transform/claimable_balance.go:40`
reads `balanceEntry.BalanceId.MustEncodeToStrkey()`, and `ClaimableBalanceID` has exactly
one arm in the current schema, so it cannot panic. `exp/orderbook/utils.go:9` reads
`pool.Body.MustConstantProduct()`, and `LiquidityPoolType` likewise has one. Both are
correct today and both are a line that stops being correct the day the protocol adds an arm.
This project wrote the identical pattern into its own JavaScript adapter and had it found by
a reviewer rather than by this linter, which is the most honest thing that can be said for
the rule: the shape is real, and the people who write it are not careless.

The second shape is a method dispatched by a type switch, where the subject is reached
through the receiver rather than through a parameter. `internal/transform/effects.go:85`
switches on `xdr.OperationTypePathPaymentStrictReceive` and calls
`wrapper.pathPaymentStrictReceiveEffects()`, which then reads
`e.operation.operation.Body.MustPathPaymentStrictReceiveOp()`. The arm is established, by
the switch, one frame up. The caller-following pass does not see it because it follows
parameters, and a receiver field is not one.

That could be made to suppress, and it is deliberately not. Matching a switch to a union
reached through two field accesses, with no type information, is loose enough that one
union's guard would start silencing another's reads, which is a mistake this check has
already made once and had corrected out of it. A finding that is noise costs a reviewer a
minute. A rule that goes quiet on the case it was written for costs everything the tool is
for. So the shape is written down here instead, and `corpus/limits.json` records the
residual under `linter-residual`.
