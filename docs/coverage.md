# Coverage

What this corpus of 54 shapes reaches, measured by `npm run coverage`.

## Per CAP

Which protocol changes the corpus exercises. Every number here can be checked against
Stellar's own protocol repository by hand.

| CAP | shapes |
| --- | --- |
| CAP-15 | A4, H2, H5, X1 |
| CAP-18 | D1, D4 |
| CAP-21 | F2 |
| CAP-23 | E3, E4, E5, H6, X4 |
| CAP-27 | A1, A5, X1, X3 |
| CAP-33 | E1, E2, E6, X2 |
| CAP-35 | D2, D3, X2, X4 |
| CAP-38 | C4, D5, H3, H4, H7, X3 |
| CAP-40 | D7 |
| CAP-71 | G5 |
| CAP-73 | G4, G6 |
| CAP-84 | A2 |
| CAP-88 | F6 |

## Other bases

| basis | shapes |
| --- | --- |
| SAC | 1 shape |
| SEP-41 | 1 shape |
| Soroban | 2 shapes |
| core | 18 shapes |

## XDR union arms

**177 of 493** arms that a
transaction corpus could reach are reached by at least one fixture.
Across every XDR definition in the protocol, including the ones no corpus of transactions
can reach, it is 177 of 583.

A union arm is a case in an XDR union: a payment operation, a pool-share trustline, a muxed
account. Most readers break on an arm they have never seen, so the arms a corpus never
exercises are an honest statement of what it does not test. Fifty-four transactions cannot
reach most of the protocol, and the number is published so that is visible rather than
implied.

> An arm counts when a stored value holds it, by type and not by name: many results have an
> arm called success, and only the one that is there counts. The types come from the values
> `@stellar/stellar-sdk` decodes, since the JSON of the canonical decoder does not carry them,
> and a value that matches no declared arm stops the count. The narrower figure leaves out these
> definitions, which describe things no transaction corpus can reach:
> Stellar-overlay.x, Stellar-SCP.x, Stellar-internal.x, Stellar-exporter.x, Stellar-contract-config-setting.x, Stellar-contract-spec.x, Stellar-contract-meta.x, Stellar-contract-env-meta.x.

> As a check on the denominator: [XDRProof](https://xdrproof.dev), a separate project answering the same request for
> proposals, publishes 499 union arms reachable from LedgerCloseMeta at v30.0, counted by a
> parser of its own. This one counts 493. The two are not
> measuring quite the same thing, since that count starts at LedgerCloseMeta and this one
> starts by excluding the definitions listed above, so the gap of six is not a disagreement to
> be resolved. What it does say is that two parsers written independently put the reachable
> protocol at roughly five hundred arms rather than three hundred or eight hundred, which is
> an outside check on a denominator this project computes itself. Other projects count
> differently: [shapecov](https://github.com/ABS-gmbh/shapecov) publishes 538 reachable cells and
> [istravex](https://github.com/hackcat29/istravex) 603, and neither has been reconciled with this
> figure.

> Where the denominator comes from: the 13 `.x` files vendored in `schema-xdr/`, which
> `node scripts/protocol-diff.mjs --to v30.0 --verify` compares with the tagged release,
> file by file. That check found two differences the first time it was run. One file,
> Stellar-contract-env-meta.x, was missing here entirely, and Stellar-types.x was short a
> test-only struct. Neither changed the reachable figure, and the wider one moved from 582
> to 583. A denominator taken from a directory nobody checked is a number with a story
> rather than a source, so the check is now part of the release.

> A union with no name of its own is named for the field it is declared as under the definition
> that holds it, as in `Operation.body`, so every arm has an id of its own and a protocol
> revision does not renumber them.

