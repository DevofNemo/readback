# Indexer hardening guide

<!-- generated: review status, by scripts/hardening-check.mjs -->
> **Not yet reviewed, and not ready for the Stellar developer documentation.**
>
> This guide is written to be published on developers.stellar.org, and it should not be
> until someone who works on stellar-core or the platform has read it. Nobody has. Each
> lesson below cites the shape that shows it and every shape has a transaction on the
> ledger, so each one is checkable, but checkable is not the same as checked by the people
> who maintain the implementation. Treat it as a reading of the corpus, not as guidance
> from the protocol team. `npm run hardening -- --export` refuses to produce a submission
> bundle while this notice stands.
<!-- end generated -->

The lessons here came out of running the corpus. Each one names the shape that shows it, so you can
put the same bytes to your own reader before you change anything. The two tables near the end were
read from stellar-core's source and the XDR schema instead, and say so.

```
git clone https://github.com/DevofNemo/readback && cd readback
git checkout <the commit this guide was published from>
npm ci && node src/cli.mjs run --shape H1
```

On a fresh clone with a network connection you should see `handled 2, wrong 0, crashed 0, not covered 0`.
`horizon` and `js-sdk` need nothing built, and both read this shape correctly. The other four
readers are listed as skipped, each with the command that builds it. These shapes show mistakes
that are easy to make on valid but rare bytes. They are not a list of defects in the readers
measured here: no graded answer in the published run disagrees with the ledger.

Pin a commit rather than following `main`. This repository publishes no tags yet, so a commit
hash is the only thing to pin to.

The kit is not on any package registry. The npm package named `readback` is an unrelated project,
so do not use `npx readback`.

The guide is ordered by the kind of mistake. If you are hardening an existing indexer, read the
first three sections first: they are the mistakes that quietly change numbers. The end of the
guide has a table of what stellar-core checks, a table of limits and a checklist.

## Read the result, not just the operation

Some facts are in the transaction result or the ledger entry changes and not in the operation. An
indexer that reads operations alone reports a confident figure that is not the right one.

**A failed transaction still charged a fee.** An indexer that ingests only successful transactions
reports fees short and balances long, and the gap widens with every failure. Ingest failures, and
charge their fees. `F1`

**An account merge has no amount in the operation.** The operation names a destination. The amount
is in the result, as `account_merge.success`, in stroops. Software that reads the operation alone
reports the transfer as zero, an error as large as the merged balance. On Horizon, read the
`account_debited` effect: the operation record has no amount field. `H1`

**A signer is not always an account.** CAP-40 adds a signed-payload signer: a P-strkey holding a
32-byte account key, a length and up to 64 bytes of payload. The other three signer kinds are 32
bytes, so a column sized for an account key cannot hold this one. In wallet-backend, before its
fix, the row could not be encoded and the ledger that held it was not stored. Size signer storage
for the key, not for an account. `D7`

**A trustline can appear with no `change_trust` operation.** CAP-73 gives a Stellar Asset Contract
a `trust(address)` entry point. Calling it for a classic account creates that account's trustline.
The captured transaction holds one contract call and no contract event about the trustline. An
indexer that learns about trustlines from operations or events misses it. Read the ledger entry
changes for trustlines that were created. `G6`

**A pool withdrawal names minimums, not amounts.** The operation carries `min_amount_a` and
`min_amount_b`, the least the submitter would accept, and the shares being burned. What came back
is in the ledger entry changes, not in the operation. Showing the operation's two numbers shows
the user the wrong figures, with nothing marking them as minimums. `H7`

**A claimable balance gets its id from the result.** The creating operation says who may claim it
and under what conditions, not which balance it is. The id is in
`create_claimable_balance.success`, and nothing can be claimed without it. On Horizon it is in the
`claimable_balance_created` effect and not in the operation record. That effect gives it as 72
hexadecimal characters, while other tools print a strkey that starts with B: convert to one form
before you store or compare. `H6`

**The reason for a failure may need decoding.** For a stored failed transaction, Horizon serves
`successful: false` and leaves the codes for each operation in `result_xdr`. If your pipeline
records failures, decode the result rather than storing a boolean. `D5`

**The fee charged is on the outer result.** From protocol 25 the inner result's `feeCharged` reads
zero; before it, stellar-core wrote another figure there. The fee charged is `fee_charged` on the
outer result. The envelope holds only the most the payer would pay. `H2`

## Keep amounts exact

**Never let a float touch an amount.** The largest amount the ledger accepts is
`9223372036854775807` stroops. Through a 64-bit float it comes back as
`922337203685.4775391`, and there is no way back. Keep amounts as strings or big integers from
decode to storage to display, and keep arithmetic off them until you have to. `B1`

**A total is not a balance.** The ledger keeps every single balance within signed 64 bits. It
stores no total for a transaction, so nothing limits one. One hundred valid payments can add up to
more. For totals use wider arithmetic: `big.Int` in Go, `i128` in Rust, `BigInt` in JavaScript.
`B5`

**Contract amounts are twice as wide.** Classic amounts are int64; contract token amounts are i128.
A contract transfer can carry a number above the classic ceiling, and a 64-bit column cannot hold
it. The value is `hi << 64 | lo`, and reading `lo` alone loses everything above 64 bits. The
captured amount is above the int64 ceiling and below 2^64, so it does not test the high word.
`G3`

**A price is a ratio, not a decimal.** Offers hold a price as two int32 fields. Dividing them to
store a decimal loses the exact price. Keep `n` and `d`. `B3`

## Small values are values, not absences

**One stroop is a real payment.** The smallest representable amount is `1` stroop, which is
`0.0000001`. Rounding or thresholding it away loses real movements. `B2`

**A tiny destination minimum is a real choice.** A sender who will accept almost anything says so
with a minimum of one stroop. stellar-core refuses a minimum of zero, so a zero in your table came
from your reader. Do not replace a small minimum with a default. `B4`

## Identity is not what it looks like

**The account that acted is the operation's source, not the transaction's.** Any operation may carry
its own source account. Crediting the transaction source puts the effect in the wrong account's
history. `A3`

**A muxed address carries a customer number.** The destination may be an `M` address holding a
uint64 subaccount number. Many places show only the `G` address under it. For a custodian that
number is the customer. It is in the envelope and, since protocol 23, in the transfer event's
`to_muxed_id`. An account merge can go to a muxed address too, and so can a path payment, where
the route is in the result and the subaccount number is not. In a muxed strkey the key comes first
and the number last; in the XDR struct the number comes first. Copying one layout into the other
gives a well-formed address that names somebody else. `A1` `A2` `A5` `X1` `X3`

**A signature does not identify the actor.** An account can authorise another key to sign for
it, so the signing key and the account that owns the action are not the same thing. Derive
identity from the source account. `A6`

**Take the payer from the event and the authoriser from the credentials.** Whose balance fell is
the transfer event's `from`. Who authorised it is in the operation's authorization entries, and the
credentials have four arms. `source_account` means the operation's source account. `address`,
`address_v2` and `address_with_delegates` each name an address. Handle all four: both plain address
arms are in use, and the client picks which one. With `transfer_from` the authoriser is the spender,
not the account whose balance fell. A contract that moves its own balance has no entry at all.
`G2`

**Authorization can be delegated.** An address may approve through a delegate. That arrives as
`SOROBAN_CREDENTIALS_ADDRESS_WITH_DELEGATES`, which carries a tree of delegates. This capture shows
the layout; the network refused it. `G5`

## An asset is a code and an issuer, never a code

**Two assets can share a code.** Same four characters, different issuers, both in one transaction.
They are two assets. Keying on the code alone merges two balances and can credit someone with money
that is not theirs. Always key on the pair. `C3`

**An issued asset may be called XLM.** Anyone can issue an asset whose code is `XLM`. It is not
the native asset. Decide nativeness from the asset type, never from the code. `C2`

**Codes come in two widths and are text, not numbers.** One to four characters live in one XDR
type, five to twelve in another, right-padded with zero bytes you must strip. A code of digits
only is still text: parsing it as a number loses leading zeros and corrupts ordering. `C1` `C5`

**A pool share has no issuer.** A trustline to a liquidity pool share names a pool, not an
issuer. A schema that makes the issuer column non-null cannot store it, and a parser that
assumes an issuer field crashes on it. `C4`

## Balances change without payments

**Clawback lowers a balance with no payment operation.** An issuer can take back what it
distributed. Accounting built on payments misses it. Read the clawback operation, or the `clawback`
event that both captures carry in the meta. `D2` `X2`

**A set-aside balance can vanish unclaimed.** The issuer can claw back a claimable balance before
anyone claims it. A reader that waits for a claim keeps a row that never resolves. `D3` `X4`

**A claim condition is a tree, not a date.** A claimable balance can name several claimants,
each under its own predicate, and a predicate is recursive: `and` and `or` take arrays, `not`
takes another predicate. Storing a single expiry per balance cannot represent it, and the party
who may claim is not necessarily the party who created it. `E3` `E4` `E5`

**A contract can create an account.** A Stellar Asset Contract transfer of the native asset can
create the receiving account, with no `create_account` operation. A reader of the operation list
sees only a contract call. The created account is in the ledger entry changes, and Horizon shows it
as an `account_created` effect. `G4`

**The owner and the reserve payer can be two accounts.** Both are on the ledger entry: the owner in
its data, the sponsor in its extension. Sponsorship can end later with no payment, so do not keep
the sponsor you saw first. Report the two separately. `E1` `E2` `E6`

## Authorization is a bitfield, not a boolean

**There is a third state.** A trustline can be authorised, unauthorised, or authorised only to
maintain its existing offers. Testing the first bit reports the third state as unauthorised. It
is not unauthorised. `D1`

**Revoking authorization closes offers without saying so.** When an issuer fully deauthorises a
trustline, the account's open offers in that asset are removed. The operation result says only
`success`, and the removal appears only in the ledger entry changes. An indexer that tracks offers
from operations keeps them open forever. A full revocation also takes the account out of liquidity
pools that hold the asset and pays its share into claimable balances; that part is in CAP-38 and is
not captured here. `D4`

**A trustline can be opened and authorised in one transaction.** Two operations, in order, with an
unauthorised state in between. A reader that keeps only the final state loses the first one, which
matters when the order is what is being audited. `D6`

**A zero-balance trustline is not always closable.** If a liquidity pool share trustline stands
on it, closing it is refused. An interface that offers the action based on the balance alone
offers something that will fail. `D5`

## The seam between the two worlds

**Take each movement from one source, not two.** Since protocol 23 (CAP-67) the meta can carry a
transfer, mint or burn event for classic operations as well as for contract calls. A contract
transfer has an event and no classic operation. A classic payment can have both: the two payments in
`A3` come with two transfer events. Use the events for everything, or operations for classic and
events only for contract calls. Adding the two counts every classic payment twice. `F7` `G1`

**Do not count every event as a movement.** The meta carries transaction events, events for each
operation, and diagnostic events. Diagnostics are for debugging and may be missing. Transaction
events hold the fee: a contract call has one `fee` event for the charge and another for the refund.
`F7`

## Things that are simply not where you expect

**Transaction meta is not always served.** Horizon returned `result_meta_xdr: null` for every
transaction in this corpus. The Stellar RPC method `getTransaction` returns the meta, for about
seven days. Horizon's operations and effects carry part of the same facts: the state in `D1` and the
amounts in `H4` can be read there. The offers removed in `D4` cannot. If you need the entry changes,
take them from RPC or from a ledger stream while they are still there.

**A fee-bumped transaction has two hashes.** One for the envelope and one for the inner transaction.
A wallet may show either. Index both, as Horizon does. `H5` `A4`

**An empty path does not mean a direct payment.** A path payment filled by a liquidity pool can
report an empty `path` on the operation. The claimed trades in the result, and Horizon's
`liquidity_pool_trade` effect, name the pool. `X3`

**One operation can produce many trades, of mixed kinds.** An offer or path payment returns a list of
claimed trades, and each entry is an order book fill or a pool fill. Taking the first, or skipping
a kind you do not know, undercounts volume. `H3`

**A pool deposit moves two balances and the pool at once.** One operation, four ledger entries
changed: the account, the asset trustline, the pool share trustline and the pool. `H4`

**Sequence numbers can jump.** A bump can move the number far forward, and a reader that waits for
the gap to fill waits forever. A bump to a number that is not above the current one succeeds and
changes nothing. `F4`

**Absent, empty and present are three states.** A memo may be absent, present and empty, or a hash.
Treating the first two as one can break customer matching. The captures here hold no memo, a text
and a hash; an empty text is not captured. Data entry values are bytes, not text: a string decoder
fails on them or changes them. `F5` `F8`

**Preconditions are easy to drop.** Minimum sequence age, minimum ledger gap and extra signers are
fields of the transaction, beside the familiar time bounds. `F2`

**Close times now have milliseconds.** Protocol 30 added `closeTimeMs` to the ledger header. The
older field is the same time cut to whole seconds, up to 999 ms early. All transactions in a ledger
share one close time, so it does not order them; use their position in the ledger. `F6`

**One hundred operations is the limit, and it is reachable.** A reader that stops earlier drops real
operations. `F3`

## Who took part, and who was only named

An envelope is what the submitter wrote. It can name accounts that nothing happened to.

- **Failed transaction.** Nothing the operations asked for happened, and a fee was charged. Attribute
  it to the transaction source and the account that paid the fee, not to every account the operations name.
  The failed payment in `F1` names a destination that does not exist.
- **Contract call.** The host does not check authorization entries that no contract asked for, so an
  address in an unused entry proves nothing. Take participants from the ledger entry changes and the
  events. wallet-backend made and fixed this mistake in commit `9538b3c`.
- **Everything else.** Take the accounts whose entries changed, then add each operation's source.

No shape grades this rule. A shape compares a value, and this is a choice an indexer makes.

## Address forms

One ledger holds several kinds of address. Check the kind before you store or compare one. SEP-0023
defines the text forms.

| starts with | what it is | what is inside | shape |
| --- | --- | --- | --- |
| G | account | 32-byte key | `A3` |
| M | muxed account | 32-byte key, then an 8-byte number | `A1` `A5` |
| P | signed-payload signer | 32-byte key, 4-byte length, payload padded to a multiple of 4 | `D7` |
| B | claimable balance | 1 type byte, 32-byte id | `H6` |
| C | contract | 32-byte id | `G2` |
| W | muxed contract | contract id, then an 8-byte number; CAP-84, in the form the canonical decoder prints | `A2` |

## What stellar-core checks, field by field

This is what the network guarantees about a field in an accepted transaction, and what it leaves to
you. The checks were read from stellar-core's source at commit `3c9814a3` (23 December 2026), in
`src/transactions/` and `src/util/types.cpp`. The table covers fields this corpus uses, not the
whole protocol.

| field | what stellar-core requires | what it does not promise | shapes |
| --- | --- | --- | --- |
| payment amount | above zero | that totals fit in 64 bits | `B1` `B2` `B5` |
| strict send amount, destination minimum | both above zero | that the minimum is what arrived | `B4` |
| offer price | numerator and denominator above zero | that it has an exact decimal | `B3` |
| asset code | ASCII letters and digits, zero bytes only at the end; the longer type needs at least five characters | that it is unique, or that `XLM` means the native asset | `C1` `C2` `C3` `C5` |
| muxed account number | nothing; the account is looked up by its key | that anyone is registered under it | `A1` `A5` `X1` `X3` |
| memo text | 28 bytes at most, from the schema | that it is readable text, or not empty | `F5` |
| data entry | a name of printable ASCII, one character or more | anything about the value, except 64 bytes at most | `F8` |
| new signer | not the account itself, weight up to 255, a signed payload that is not empty | that it is an account | `D7` |
| extra signers | two at most, not the same one twice | that readers show them | `F2` |
| claimants | one to ten, no account twice | that a claimant can ever meet its condition | `E3` |
| claim condition | at most four levels; `and` and `or` take exactly two; times not negative | that it is a single date | `E5` |
| sequence bump | not negative | that it changes anything | `F4` |
| pool deposit | maximums and prices above zero, minimum price not above the maximum | that the maximums were used | `H4` |
| pool withdrawal | shares above zero, minimums not negative | that the minimums are the amounts | `H7` |
| trustline flags | sent by the issuer, and no flag both set and cleared | that offers stay open | `D1` `D4` `D6` |
| clawback | sent by the issuer, amount of at least one | that a payment record exists | `D2` `X2` |
| contract authorization | the signatures of entries a contract asked for | anything about entries no contract asked for | `G2` `G5` |

## Limits to build in

Give every list and every recursive walk a limit. When data passes the limit, stop with an error
that names the transaction. Do not cut the data short in silence.

| structure | limit | where the limit comes from | shapes |
| --- | --- | --- | --- |
| operations in a transaction | 100 | XDR schema | `F3` |
| claimants of a balance | 10 | XDR schema | `E3` |
| levels in a claim condition | 4 | stellar-core | `E5` |
| signers on an account | 20 | XDR schema | `D7` |
| signed payload | 64 bytes | XDR schema | `D7` |
| extra signers | 2 | XDR schema | `F2` |
| memo text | 28 bytes | XDR schema | `F5` |
| data entry value | 64 bytes | XDR schema | `F8` |
| assets in a path, besides the two ends | 5 | XDR schema | `X3` |
| contract amount | 128 bits | SEP-41 | `G3` |
| contract values, authorization trees, delegate trees | none in the schema; pass a depth counter and stop at 1,000 | from protocol 28, stellar-core refuses an envelope nested deeper than 1,000 XDR levels | `G2` `G5` |

The last row is a safe upper limit for envelopes. We have not measured a limit for values inside
events and ledger entries. The corpus holds valid, shallow data, so it does not test these limits.

## Checklist

For an indexer in any language. The first three are what the linter in `linter/` looks for in Go
source; the rest are answered by running the shapes.

1. No union arm is read before its type is tested.
2. Every recursive walk over a contract value, authorization tree or claim condition has a depth limit.
3. Participants come from what changed, not from what the envelope names.
4. Failed transactions are stored, with their fee. `F1`
5. The fee comes from the outer result. `H2`
6. Merge amounts, pool withdrawals and balance ids come from the result, the entry changes or the events. `H1` `H6` `H7`
7. Amounts are never floats, and totals are wider than 64 bits. `B1` `B5` `G3`
8. Assets are keyed by code and issuer. `C3`
9. Each operation's own source account is used. `A3`
10. Muxed numbers are kept, for accounts and contracts. `A1` `A2` `A5`
11. Signer columns hold a signed-payload key. `D7`
12. Classic movements are not counted once from operations and again from events. `F7` `G1`
13. Both hashes of a fee-bumped transaction are searchable. `H5`
14. Offers, trustlines and sponsors are updated from entry changes, not only from operations. `D4` `E6` `G6`

## What this guide covers

<!-- generated: coverage table, by scripts/hardening-check.mjs -->
| section | shapes behind it | protocol changes |
| --- | --- | --- |
| Read the result, not just the operation | F1, H1, D7, G6, H7, H6, D5, H2 | CAP-15, CAP-23, CAP-38, CAP-40, CAP-73, core |
| Keep amounts exact | B1, B5, G3, B3 | SEP-41, core |
| Small values are values, not absences | B2, B4 | core |
| Identity is not what it looks like | A3, A1, A2, A5, X1, X3, A6, G2, G5 | CAP-15, CAP-27, CAP-38, CAP-71, CAP-84, Soroban, core |
| An asset is a code and an issuer, never a code | C3, C2, C1, C5, C4 | CAP-38, core |
| Balances change without payments | D2, X2, D3, X4, E3, E4, E5, G4, E1, E2, E6 | CAP-23, CAP-33, CAP-35, CAP-73 |
| Authorization is a bitfield, not a boolean | D1, D4, D6, D5 | CAP-18, CAP-38, core |
| The seam between the two worlds | A3, F7, G1 | SAC, Soroban, core |
| Things that are simply not where you expect | D1, H4, D4, H5, A4, X3, H3, F4, F5, F8, F2, F6, F3 | CAP-15, CAP-18, CAP-21, CAP-27, CAP-38, CAP-88, core |
| Who took part, and who was only named | F1 | core |
| Address forms | A3, A1, A5, D7, H6, G2, A2 | CAP-23, CAP-27, CAP-40, CAP-84, Soroban, core |
| What stellar-core checks, field by field | B1, B2, B5, B4, B3, C1, C2, C3, C5, A1, A5, X1, X3, F5, F8, D7, F2, E3, E5, F4, H4, H7, D1, D4, D6, D2, X2, G2, G5 | CAP-15, CAP-18, CAP-21, CAP-23, CAP-27, CAP-33, CAP-35, CAP-38, CAP-40, CAP-71, Soroban, core |
| Limits to build in | F3, E3, E5, D7, F2, F5, F8, X3, G3, G2, G5 | CAP-21, CAP-23, CAP-27, CAP-38, CAP-40, CAP-71, SEP-41, Soroban, core |
| Checklist | F1, H2, H1, H6, H7, B1, B5, G3, C3, A3, A1, A2, A5, D7, F7, G1, H5, D4, E6, G6 | CAP-15, CAP-18, CAP-23, CAP-27, CAP-33, CAP-38, CAP-40, CAP-73, CAP-84, SAC, SEP-41, Soroban, core |

Generated from `corpus/manifest.json` at corpus digest `b9f5fb0b4964983f`.
Every one of the 54 shapes in the corpus is cited by some section above,
and every citation names a shape that exists; `npm run hardening` fails otherwise.
<!-- end generated -->

## What this guide does not tell you

Nothing here is a vulnerability report. These are places where a reasonable reading of the
ledger produces a wrong answer, which is a different thing from a way to steal money. If running
the corpus against your own software turns up something that looks exploitable rather than
merely wrong, see [the disclosure policy](https://devofnemo.github.io/readback/security.html) before publishing it anywhere.

Nothing here was measured against your indexer. [Measuring your own
reader](https://devofnemo.github.io/readback/adapters.html) says how to do that.
