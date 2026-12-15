# Next version candidates

Shapes considered and not added. The corpus grows only when a real finding needs a new shape to
be reproduced properly, and this file is where everything else waits, with the reason it is
waiting. The point of keeping it is that a corpus with no visible queue looks either finished or
arbitrary, and it is neither.

Current ceiling: 57 shapes, which from 54 leaves room for three. The rule was written when the
corpus held 53 and allowed ten more, and the two numbers never agreed; the hard stop is the one
that counts, because it is the one that keeps the corpus a corpus rather than a backlog.

## Blocked on the protocol

**Contract signers for classic accounts.** A classic account whose signer is a contract, so a
running program rather than a key authorises the transaction. This was briefly in the corpus as
A7 and was removed: CAP-72 is still a draft with no protocol version. It goes back in the day it
ships, because it is the deepest possible attack on the assumption that a signer is a public
key. A reader that cannot represent it shows a broken address or nothing.

**Memo-carrying authorization.** A memo that means something in a contract call rather than
being a free-text note. This was briefly in the corpus as G6 and was removed: CAP-64 is
*rejected*. It returns only if the idea is revived under another number, and the entry stays
here so nobody re-adds it from an old draft. The id `G6` now names a different shape, the
trustline a contract creates under CAP-73, which is a reuse this project's finding register
exists to prevent. It is recorded rather than quietly renumbered, since renumbering a published
id would be the same mistake twice.

## Have the evidence, need the shape written

**Post-quantum signature verification.** CAP-87 added ML-DSA host functions and is implemented
in protocol 30. A probe contract calling `ml_dsa_44_verify` with a real keypair is already
deployed and verified on testnet, so the evidence exists. What is missing is the reading
question: it is not obvious yet what a ledger reader gets *wrong* about a post-quantum
signature, as distinct from simply not supporting it. A shape with no wrong answer to catch is
not a shape. Left here until the question is sharp.

**Millisecond ordering within one ledger.** `F6` covers reading the millisecond close time.
It does not cover the consequence: two transactions in the same ledger whose order is only
recoverable at millisecond resolution. Constructing that reliably needs two transactions landing
in one ledger with a measurable gap, which is a timing problem rather than a protocol one.

## Need a construction we have not managed

**One operation filled from both the order book and a pool.** This was `H3`'s outstanding gap,
and it is closed. A liquidity pool does not cross against the order book, so filling one
operation from both at once needs a path whose hops differ in kind, and five constructions each
produced a single pool atom before one worked. The fixture now carries both an order book atom
and a liquidity pool atom, `mixed_types_present` is true, and the corpus reports no partial
shapes. The entry is kept as the record of what was wanted and how it was closed, rather than
deleted, because this file is where the gaps are named.

**Muxed contract address as a source.** `A2` covers a muxed contract address as a transfer
destination. Whether it can appear as the party being debited, and what a reader does with that,
has not been tried.

**A fee bump wrapping a Soroban transaction.** `A4` and `H5` cover fee bumps around classic
transactions. The Soroban case adds resource fees to the arithmetic and may expose a different
set of assumptions.

## Worth doing, nobody has started

**State archival and restoration.** Soroban ledger entries expire and can be restored. An entry
that exists, then does not, then does again, with no operation that looks like a deletion, is
the same family as `G4` and probably worse. This is the largest gap in the corpus as it stands.

**Allowance semantics in SEP-41 tokens.** Approve and transfer-from have their own events and
their own notion of who authorised what, separate from `G2`.

**Multi-hop path payments across several pools.** `X3` crosses one pool. Several, with
intermediate assets, produces a longer route in the result and more ways to lose it.

**Classic and contract movement of the same asset in one transaction.** `G1` shows the same
asset visible in both worlds. Doing both in a single transaction, and asking what the net
movement was, is a harder question and a common one for anybody reconciling balances.

## Deliberately out of scope

**Anything that needs mainnet.** The corpus is captured from testnet on purpose. A shape that
can only be built with real value is not worth a shape.

**Malformed or invalid transactions.** Every shape in this corpus is valid. Software that
mishandles invalid input is a separate problem with a separate kind of test, and mixing the two
would let a reader dismiss the whole corpus as fuzzing.

**Performance.** How fast something reads the ledger is not what this measures.

## Linter checks for the next version

The linter covers the three mistakes the RFP names and nothing else. These were found while
reading its output against a real indexer, and are recorded rather than added in a hurry,
because a check shipped without measurements behind it is how a linter loses its audience.

- **Indexing a decoded sequence with no length test.** `entries[0]`, `[1]`, `[2]` on an
  SCMap that arrived with fewer entries panics before any discriminant check matters. It is
  the same mistake as reading an arm without testing the discriminant, and the sharpest real
  example found so far combines both on one line.
- **A guard established in a caller.** Most of the residual findings in the
  `unvalidated-field` check are correct code whose guard sits one frame up. Following a
  call graph would separate them from the rest, and would turn the check from structural
  into something that needs the code to build.
- **Recursion through two functions that call each other.** The depth check sees direct
  self-calls only, so a walk split across `walkVal` and `walkMap` passes it unnoticed.

## Arms the last protocol added that nothing here meets

`node scripts/protocol-diff.mjs --from v28.0 --to v30.0` reports two union arms added since
v28.0, both arms of the `StellarValueType` union in the ledger header:
`STELLAR_VALUE_SIGNED_MS`, which the corpus now reaches through F6, and
`STELLAR_VALUE_EMPTY_TX_SET_MS`, which nothing here meets. The command says so itself, "the
corpus reaches 1 of the 2 reachable arms this protocol added", and the generated
[protocol page](protocol.md) marks the first as reached. This entry said both were unreached
and was the stale half of a disagreement between two published pages.

This is worth noticing because F6 already covers the millisecond close time that CAP-88
introduced, and covers it from the header field rather than from these arms. A fixture whose
ledger header carries one of them would close the gap, and until one does the coverage number
is honest about not reaching them. Neither is a defect in anybody's software; they are shapes
this corpus has not been given.

## Checking the corpus against stellar-core's own goldens

Done, and no longer in this file as a plan. `npm run check:goldens` reads stellar-core's
captured LedgerCloseMeta goldens and is in the release chain and in CI. What it found is in
`corpus/goldens.json` and summarised in the README. Left here as the record of what the gap
was and why it closed, because the reason is useful.

The gap was real: `stellar-core#5435`, one of the eighteen sightings the RFP lists, added a
`--check-lcm` mode that verifies captured golden data, the RFP's first acceptance check leans
on it, this kit did not use it, and another project answering the same request does.

What was wrong was the assumption that closing it needed stellar-core. It does not. The
goldens that `--check-lcm` verifies are committed in the stellar-core repository, under
`test-lcm-current`: 866 files of framed LedgerCloseMeta across ten test suites, with an index
naming the scenario each one captures. No binary, no build, no apt repository. They are read
with an ordinary clone and decoded with the canonical decoder this kit already uses.

## A crash found while building the ingestion subject

`ingest.LedgerTransaction` has every field exported, which invites a caller to build one by
hand, and the kit's own ingestion reader does exactly that. Leaving the `Ledger` field at its
zero value makes the layer dereference a nil union arm and take the process down with a
segmentation fault rather than return an error: `FeeCharged`, and the token transfer
processor through `NewEventMetaFromTx`, both reach `LedgerCloseMeta.LedgerSequence()`, which
calls `MustV0()` on a union whose arm was never set. The struct documents `FeeChanges` and
`UnsafeMeta` as low-level values to be left alone, and says of `Ledger` only that it is
read-only, so nothing warns a caller that it is required.

This is a crash rather than a wrong answer, which by this kit's own argument is the better
failure: it is visible. It is recorded here rather than published as a finding because the
reader avoids it by constructing a minimal real ledger, so the kit has not measured the
behaviour of any software but its own misuse of an API. Turning it into a finding would mean
a shape that deliberately hands the layer an empty ledger, and a judgement about whether a
panic on a half-built struct is a defect at all.
