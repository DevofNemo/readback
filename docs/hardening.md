# Indexer hardening guide

<!-- generated: review status, by scripts/hardening-check.mjs -->
> **Not yet reviewed, and not ready for the Stellar developer documentation.**
>
> This guide is written to be published on developers.stellar.org, and it should not be
> until someone who works on stellar-core or the platform has read it. Nobody has. Every
> claim below cites the shape that produced it and every shape has a transaction on the
> ledger, so each one is checkable, but checkable is not the same as checked by the people
> who maintain the implementation. Treat it as a reading of the corpus, not as guidance
> from the protocol team. `npm run hardening -- --export` refuses to produce a submission
> bundle while this notice stands.
<!-- end generated -->

Everything here came out of running the corpus. Each item names the shape that produced it, so
you can put the same bytes to your own reader before you change anything:

```
git clone https://github.com/DevofNemo/readback && cd readback
git checkout <the commit this guide was published from>
npm ci && node src/cli.mjs run --shape D7
```

What you should see on a fresh clone is `handled 1, wrong 0, not covered 5`: of the six readers,
only the JavaScript SDK answers D7 without anything built first, and it agrees with the ledger.
That is the normal case, and it is worth stating plainly, because the recipe here used to name
`H1` and invite you to "reproduce the failure", where H1's stronger claim had been withdrawn in
December and there was no failure left to see. These shapes show a mechanism that readers get
wrong, on bytes that are valid and rare. They are not a list of defects in the readers measured
here: at the run this guide was built from, one cell in three hundred and twenty-four disagreed
with the ledger, and that one was withdrawn too.

Check out a commit rather than following `main`: this repository publishes no tags yet, so a
commit hash is the only thing to pin to, and a guide that tells you to run the current tip of
somebody's personal repository is a guide you should not follow.

This kit is not published to a package registry, and the name `readback` on npm belongs to an
unrelated project, so there is no `npx` shortcut and following one would run somebody else's
code.

The guide is organized the way the mistakes happen, not the way the protocol is documented. If
you are hardening an existing indexer and want a reading order, start with the first three: they
are the ones that quietly change numbers.

## Read the result, not just the operation

Some information exists only in the transaction result. An indexer that walks operations and
stops there is not incomplete, it is wrong, because it reports a confident figure that is not
the figure.

**A failed transaction still charged a fee.** This is the most common of these errors in
practice and the least often tested. A transaction can fail and the fee is taken anyway. An
indexer that ingests only successful transactions reports fees short and balances long, and the
gap widens with every failure. Ingest failures, and charge their fees. `F1`

**An account merge has no amount.** The operation names a destination. The amount transferred is
in the result, as `account_merge.success`, an int64 of stroops. A reader that walks
operations reports the transfer as zero, and the error equals the entire balance of the merged
account. Horizon's own operation record carries no amount field at all, so an indexer built on
that record alone inherits the gap. Horizon does serve the figure, as the `account_debited`
effect, so the lesson is about which endpoint you read rather than about missing data: an
operations-only pipeline loses it and an effects-aware one does not. This project published the
stronger claim first, that the amount was not served at all, and withdrew it; the retraction is
in `corpus/withdrawn.json` under F-001. `H1`

**A signer is not always an account.** CAP-40 adds a signed-payload signer: a P-strkey carrying
a 32-byte account key, a declared length and up to sixty-four bytes of payload. The other three
signer kinds are all 32 bytes, so a column sized for an account key cannot hold this one. The
consequence is not a wrong value, it is a stop: wallet-backend's own fix for this records that
the row can never be encoded and the whole ledger fails to persist. One account adding one
signer halts ingestion, and nothing about the transaction looks unusual. Size signer storage for
the key, not for an account. `D7`

**A trustline can appear with no operation to key on.** CAP-73 gives a Stellar Asset Contract a
`trust(address)` entry point. Calling it for a classic account creates that account's trustline,
and the transaction holds one host function invocation and nothing else: no `change_trust` to
key on, and for a classic account no contract event either. An indexer that learns about
trustlines from operations or from events records that something was invoked, and not that an
account can now hold an asset it could not hold a moment ago. Read the ledger entry changes for
trustlines where the pre-image is absent and the post-image is not. `G6`

**A pool withdrawal's amounts are floors, not totals.** The operation carries `min_amount_a`
and `min_amount_b`, the least the submitter was willing to accept, and the shares being burned.
What actually came back out of the pool is in the meta and nowhere else, and it is normally well
above those floors. A reader that shows the operation's own two numbers shows a user figures that
are almost always wrong, with nothing marking them as approximate. `H7`

**A claimable balance gets its identity from the result.** The creating operation says who may
claim it and under what conditions, but not which balance it is. The id is assigned in
`create_claimable_balance.success`. Nothing can be claimed without it, and Horizon's create
operation record does not carry it; the `claimable_balance_created` effect does, in the 72
character XDR encoding rather than the strkey, which is its own trap for anyone storing one form
and querying with the other. If you index claimable balances, take the id from the result or
from effects, not from the create operation, or you have rows you cannot join. Withdrawn claim
F-003 said the id was not served at all. `H6`

**A failed transaction still tells you why it failed, but only in the XDR.** A stored failed
transaction may serve `successful: false` and nothing else about the cause. The per-operation
codes are in `result_xdr`. If your pipeline records failures, decode the result rather than
storing a boolean. `D5`

**Fees are on the outer result.** For a fee-bumped transaction the inner result's `feeCharged`
is a placeholder the specification fixes at zero for binary compatibility. The fee actually paid
is on the envelope. Reading the inner field reports a transaction that cost nothing. `H2`

## Keep amounts exact

**Never let a float touch an amount.** The largest amount the ledger accepts is
`9223372036854775807` stroops. Through a 64-bit float it comes back as
`922337203685.4775391`, and there is no way back. Keep amounts as strings or big integers from
decode to storage to display, and keep arithmetic off them until you have to. `B1`

**A total is not a balance.** No single balance can exceed the 64-bit ceiling and the ledger
enforces that. A transaction's total is not stored anywhere, so nothing enforces it. One
hundred payments, each individually valid, can sum past the ceiling. If you compute "how much
moved in this transaction", use wider arithmetic. In Go that means `big.Int`; in Rust, `i128`;
in JavaScript, `BigInt`. `B5`

**Contract amounts are twice as wide.** Classic amounts are int64; contract token amounts are
i128. A contract transfer can legitimately carry a number above the classic ceiling. Storing
every amount in a 64-bit column truncates it silently. The value is `hi << 64 | lo`, and reading
`lo` alone loses everything above the boundary. `G3`

**A price is a ratio, not a decimal.** Offers hold a price as two int32 fields. Dividing them to
store a decimal loses the exact price. Keep `n` and `d`. `B3`

## Zero and one are values, not absences

**One stroop is a real payment.** The smallest representable amount is `1` stroop, which is
`0.0000001`. Rounding or thresholding it away loses real movements. `B2`

**A destination minimum of zero means zero, not unspecified.** A path payment that accepts any
amount at all states that as a value. Treating it as absent and substituting a default changes
what the sender agreed to. `B4`

## Identity is not what it looks like

**The account that did it is the operation's source, not the transaction's.** Any operation may
carry its own source account. Attributing the effect to the transaction source credits the wrong
account, and the error accumulates in every balance history built that way. `A3`

**A muxed address carries a customer id that the result throws away.** The envelope's
destination may be an `M` address holding a uint64 subaccount number. Several places report only
the underlying `G` address, with the number stripped. For a custodian that number is the
customer; losing it is not a display bug. Note also that the strkey byte order is the contract
id or public key first and the identifier last, while the XDR struct is the other way round:
feeding one to the other produces a well-formed address that names something else, with no
error. An account merge can also land on a muxed address, and so can a path payment filled by a
liquidity pool, where the route and the subaccount number live in two different places: the route
in the result, the number only in the envelope. `A1` `A2` `A5` `X1` `X3`

**A signature does not identify the actor.** An account can authorise another key to sign for
it, so the signing key and the account that owns the action are not the same thing. Derive
identity from the source account. `A6`

**On the contract side, the authoriser is in the credentials.** A contract transfer moves the
balance of whichever address authorised it, which is not necessarily the caller and is never the
contract. The authorising address is in the operation's authorization entries. Note that the
credentials union now has four arms, and the network records ordinary address authorization as
`SOROBAN_CREDENTIALS_ADDRESS_V2`, not the older single-address arm that most examples show. A
reader that switches on the old arm and treats anything else as unknown fails on everyday
contract calls. `G2`

**Authorization can be delegated.** A smart account may hold no key at all and approve by
forwarding the decision to a delegate, which arrives as `SOROBAN_CREDENTIALS_ADDRESS_WITH_DELEGATES`
carrying a recursive delegate tree. There is no signature on the account itself. `G5`

## An asset is a code and an issuer, never a code

**Two assets can share a code.** Same four characters, different issuers, both in one
transaction. They are two assets. Keying on the code alone merges two balances, which is not a
display problem but a way to credit someone with money that is not theirs. Always key on the
pair. `C3`

**An issued asset may be called XLM.** Anyone can issue an asset whose code is `XLM`. It is not
the native asset. Decide nativeness from the asset type, never from the code. `C2`

**Codes come in two widths and are text, not numbers.** One to four characters live in one XDR
type, five to twelve in another, right-padded with zero bytes you must strip. A code of digits
only is still text: parsing it as a number loses leading zeros and corrupts ordering. `C1` `C5`

**A pool share has no issuer.** A trustline to a liquidity pool share names a pool, not an
issuer. A schema that makes the issuer column non-null cannot store it, and a parser that
assumes an issuer field crashes on it. `C4`

## Balances change without payments

**Clawback moves a balance with no payment anywhere.** An issuer can take back what it
distributed. The balance falls and no payment record exists. Accounting built on the payments
view misses every clawback, which for a regulated issuer is the one operation that must be in
the audit trail. `D2` `X2`

**A set-aside balance can vanish unclaimed.** A claimable balance can be clawed back before
anyone claims it. A reader that assumes every claimable balance is eventually claimed or expires
keeps a row that will never resolve. `D3` `X4`

**A claim condition is a tree, not a date.** A claimable balance can name several claimants,
each under its own predicate, and a predicate is recursive: `and` and `or` take arrays, `not`
takes another predicate. Storing a single expiry per balance cannot represent it, and the party
who may claim is not necessarily the party who created it. `E3` `E4` `E5`

**A contract can create a balance with no classic operation.** A Stellar Asset Contract can open
a trustline and create an account, so a balance and even an account entry can come into
existence with no `change_trust` and no `create_account` anywhere. Following the operation list
never shows it. It is in the ledger and absent from the record. `G4`

**Sponsorship separates ownership from who paid.** The reserve behind an account or a trustline
may belong to someone else, and sponsorship can be handed back later with no payment visible.
Report the owner and the reserve holder as two different things, and do not cache the
sponsorship from first sight. `E1` `E2` `E6`

## Authorization is a bitfield, not a boolean

**There is a third state.** A trustline can be authorised, unauthorised, or authorised only to
maintain its existing offers. Testing the first bit reports the third state as unauthorised. It
is not unauthorised. `D1`

**Revoking authorization closes offers with no operation that says so.** When an issuer fully
deauthorises a trustline, the account's open offers are pulled from the book. The operation
result says only `success`. The removal appears only in the ledger entry changes. An indexer
that tracks offers from operations keeps offers open forever that the ledger closed. `D4`

**A trustline can be opened and authorised in one transaction.** Two operations, in order, with
an unauthorised state in between. A reader that collapses a transaction to its final state loses
the intermediate one, which matters whenever the order is the thing being audited. `D6`

**A zero-balance trustline is not always closable.** If a liquidity pool share trustline stands
on it, closing it is refused. An interface that offers the action based on the balance alone
offers something that will fail. `D5`

## The seam between the two worlds

**Contract events have no matching operation.** Value moves through a transfer event with no
classic payment anywhere in the transaction. A reader that walks operations never sees it. Read
events independently of the operation list. `F7` `G1`

**Exclude diagnostic events.** The meta carries transaction events, per-operation events, and
diagnostic events. Diagnostics are a debugging channel, are not guaranteed to be present, and
counting them inflates any answer about what a transaction emitted, which is a mistake that is
easy to make and was made here before it was written down. `F7`

## Things that are simply not where you expect

**Transaction meta is not always served.** Horizon returns `result_meta_xdr: null` on every
transaction this corpus put to it, while still returning the result and the fee meta; the
Soroban RPC `getTransaction` method returns it. Anything that derives truth from ledger entry
changes has to take them from the RPC, or capture them at submission time. Several shapes in
this corpus are unanswerable from Horizon alone for exactly this reason: seven of them, where
the answer is in the ledger entry changes and Horizon reports no surface for the question.
`D1`, `D4`, `H4`

**A fee-bumped transaction has two hashes.** The envelope hash and the inner transaction hash.
Both identify it and a user's wallet may show either. Index both. Horizon does. `H5` `A4`

**A pool fill is in the effects, not in the path.** A path payment that fills against a liquidity
pool reports an empty `path` on the operation, and the operation's `trades` endpoint can be empty
too, because a pool fill is not an order book trade. The `liquidity_pool_trade` effect names the
pool. An indexer that reconstructs routes from `path` and `trades` records a payment that went
through nothing. Withdrawn claim F-004 said the route was not served anywhere; it is, one endpoint
further on. `X3`

**One operation can produce many effects, of mixed kinds.** An offer or path payment returns a
variable-length list of claimed trades whose entries are a union of types, including liquidity
pool fills. Taking the first and dropping the rest, or skipping a type you do not recognize,
undercounts volume. `H3`

**A pool deposit moves two balances and the pool at once.** One operation, three ledger entries
changed. `H4`

**Sequence numbers are not contiguous.** A bump can jump the sequence arbitrarily far forward.
A reader that waits for the gap to fill waits forever. `F4`

**Absent, empty and present are three states.** A memo may be absent, present but empty text, or
a hash. Collapsing the first two into one breaks any exchange that matches customers on memos.
The same applies to data entry values, which are raw bytes and not text: forcing them through a
string decoder either crashes or corrupts them. `F5` `F8`

**Preconditions exist and are usually dropped.** Minimum sequence age, ledger gap and extra
signers are real fields that most readers never surface. `F2`

**Close times are milliseconds now.** Protocol 30 added `closeTimeMs` to the ledger header. The
legacy whole-second field is that value truncated, so a reader of it reports a close time up to
999 ms early, and two ledgers that closed inside the same second are indistinguishable by it.
Every transaction in a ledger shares that one close time, since the header carries a single
`StellarValue`: nothing in it orders transactions against each other, and a reader that needs
that order takes it from the position of the transaction in the ledger's set. `F6`

**One hundred operations is the ceiling, and it is reachable.** A single transaction may carry
the full hundred, and a reader that caps an operation list lower, or assumes a smaller practical
maximum, drops real operations from one envelope. `F3`

## What this guide covers

<!-- generated: coverage table, by scripts/hardening-check.mjs -->
| section | shapes behind it | protocol changes |
| --- | --- | --- |
| Read the result, not just the operation | F1, H1, D7, G6, H7, H6, D5, H2 | CAP-15, CAP-23, CAP-38, CAP-40, CAP-73, core |
| Keep amounts exact | B1, B5, G3, B3 | SEP-41, core |
| Zero and one are values, not absences | B2, B4 | core |
| Identity is not what it looks like | A3, A1, A2, A5, X1, X3, A6, G2, G5 | CAP-15, CAP-27, CAP-38, CAP-71, CAP-84, Soroban, core |
| An asset is a code and an issuer, never a code | C3, C2, C1, C5, C4 | CAP-38, core |
| Balances change without payments | D2, X2, D3, X4, E3, E4, E5, G4, E1, E2, E6 | CAP-23, CAP-33, CAP-35, CAP-73 |
| Authorization is a bitfield, not a boolean | D1, D4, D6, D5 | CAP-18, CAP-38, core |
| The seam between the two worlds | F7, G1 | SAC, Soroban |
| Things that are simply not where you expect | D1, D4, H4, H5, A4, X3, H3, F4, F5, F8, F2, F6, F3 | CAP-15, CAP-18, CAP-21, CAP-27, CAP-38, CAP-88, core |

Generated from `corpus/manifest.json` at corpus digest `e5aad8fd0e8bf0b9`.
Every one of the 54 shapes in the corpus is cited by some section above,
and every citation names a shape that exists; `npm run hardening` fails otherwise.
<!-- end generated -->

## What this guide does not tell you

Nothing here is a vulnerability report. These are places where a reasonable reading of the
ledger produces a wrong answer, which is a different thing from a way to steal money. If running
the corpus against your own software turns up something that looks exploitable rather than
merely wrong, see [the disclosure policy](https://devofnemo.github.io/readback/security.html) before publishing it anywhere.

Nothing here was measured against your indexer either. The corpus is static and the adapter is
twenty lines; measuring it is cheaper than reading this page twice. [Measuring your own
reader](https://devofnemo.github.io/readback/adapters.html) is the whole of what that takes.
