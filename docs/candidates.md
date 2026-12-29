# Next version candidates

Shapes we have considered and not added, with the reason each one waits. A shape is added when it
asks something the corpus does not ask yet, and when a transaction for it can be built.

Current ceiling: 57 shapes, which from 54 leaves room for three. The ceiling keeps the corpus small
enough to read. Adding a shape changes the corpus digest, so the run has to be recorded on the
ledger again.

## Ten shapes to add first

In order of how likely the mistake is and how much harm it does. The first three and the eighth
need no new transaction: the bytes are already in the corpus. The capture steps for the other six
have not been tried.

The traffic figures come from 8,000 consecutive public transactions in ledgers 66252960 to 66252984,
read on 29 December 2026. That is one window of two minutes, so read them as rough.

1. **One movement, recorded twice.** Since protocol 23 (CAP-67) a classic payment can also have a
   transfer event. Question: how much moved, counting each movement once? The transaction behind
   `A3` holds two payments and two matching events. Adding both gives 60000000 stroops where
   30000000 moved.
2. **A fee charged, then partly refunded.** Question: what was charged first, what came back, and
   what did the transaction cost? The transaction behind `G2` was charged 369434 stroops, got
   357735 back and cost 11699.
3. **A memo that arrives as a muxed id.** Question: what amount moved, and what kind of identifier
   does the event attach to the destination? In the second transaction of `F5` the event data is a
   map and `to_muxed_id` holds the text of the memo.
4. **A contract call inside a fee bump.** Question: who paid, who got the refund, and what was the
   net fee? 27% of the sampled transactions were of this kind, and the corpus has none.
5. **A buy offer that disappears because it was filled.** Question: was the offer cancelled or
   filled? Both end in the same result code, and only the list of claimed trades tells them apart.
   `manage_buy_offer` was in 25% of the sampled transactions, and the corpus has none.
6. **A fee bump whose inner transaction failed.** Question: why did it fail, who paid, and was the
   inner sequence number used? 2% of the sample.
7. **A revocation that turns pool shares into claimable balances.** Question: where did the holder's
   deposit go? A public example is
   `6b1d2cb88a2d225a4d54b598be9038184ddd52265c1299a097d8bfaccaa82201`.
8. **A payment by the issuer.** Question: did this payment move existing units or create new ones?
   The transaction behind `B1` already carries a `mint` event and no `transfer` event.
9. **An entry that returns from the archive.** Question: which entries were restored, and were any
   of them new? This needs a contract entry left to expire, which takes about seven days on testnet.
10. **A spender moves somebody else's tokens.** Question: whose balance fell, and who authorised it?
    With `transfer_from` in a SEP-41 token these are two different accounts.

After those: strict receive path payments, updated and deleted offers, memos of kind id and return,
text memos that are not valid UTF-8, a bump sequence that changes nothing, `allow_trust`, and a path
through several pools.

## Captures that would complete a shape we have

Seven shapes are captured only in part. Five can be completed with a new transaction:

- `E1`: a sponsor that is not also the account paying the fee.
- `F2`: a minimum sequence age above zero.
- `F5`: a memo that is present and empty.
- `G3`: an amount of 2^64 or more, so that the high word is not zero.
- `G5`: a delegated authorization that the network accepts.

Two cannot. `B4` is named for a destination minimum of zero, and stellar-core refuses zero. `G1` is
named for one asset moving in both worlds in one transaction, and a transaction with a contract call
holds exactly one operation.

## Waiting for the protocol

**Contract signers for classic accounts.** A classic account whose signer is a contract. CAP-72 is
a draft with no protocol version, so no network accepts it yet.

**Post-quantum signatures.** CAP-87 added ML-DSA host functions in protocol 30. We do not know yet
what a ledger reader would get wrong about one, as distinct from not supporting it. A shape needs a
wrong answer to catch.

## Out of scope

**Shapes that cannot exist:**

- *A transaction in a ledger with `STELLAR_VALUE_EMPTY_TX_SET_MS`.* CAP-83 uses that value for a
  ledger with no transactions.
- *Two transactions of one ledger ordered by milliseconds.* All transactions in a ledger share one
  close time.
- *A muxed contract address as the account being debited.* CAP-84 allows it only as the destination
  of `transfer`.
- *A memo that means something to a contract.* That was CAP-64, which was rejected.

**Anything that needs the public network.** The corpus is captured from testnet.

**Malformed or invalid transactions.** Every transaction here was accepted into a ledger. Some of
them failed, and each has valid XDR. Software that breaks on hostile input needs a different test.

**Speed.** This kit does not measure how fast a reader is.

## Linter checks for the next version

The linter covers the three mistakes the request for proposals names. These came up while reading
its output on a real indexer:

- **Indexing a decoded list with no length test.** `entries[0]`, `[1]`, `[2]` on a map that arrived
  with fewer entries panics.
- **A guard established in a caller.** Most of the remaining findings are correct code whose guard
  is in another function. Separating them needs a call graph, and so code that builds.
- **Recursion through two functions that call each other.** The depth check sees direct self-calls
  only.
