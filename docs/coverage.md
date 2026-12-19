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

**230 of 493** arms that a
transaction corpus could reach are reached by at least one fixture.
Across every XDR definition in the protocol, including the ones no corpus of transactions
can reach, it is 252 of 583.

A union arm is a case in an XDR union: a payment operation, a pool-share trustline, a muxed
account. Most readers break on an arm they have never seen, so the arms a corpus never
exercises are an honest statement of what it does not test. Fifty-four transactions cannot
reach most of the protocol, and the number is published so that is visible rather than
implied.

> Arms are matched by the field name the canonical decoder renders them under, which is how a
> reader actually meets them. The narrower figure leaves out these definitions, which
> describe things no transaction corpus can reach: Stellar-overlay.x, Stellar-SCP.x, Stellar-internal.x, Stellar-exporter.x, Stellar-contract-config-setting.x, Stellar-contract-spec.x, Stellar-contract-meta.x, Stellar-contract-env-meta.x.

> As a check on the denominator: XDRProof, a separate project answering the same request for
> proposals, publishes 499 union arms reachable from LedgerCloseMeta at v30.0, counted by a
> parser of its own. This one counts 493. The two are not
> measuring quite the same thing, since that count starts at LedgerCloseMeta and this one
> starts by excluding the definitions listed above, so the gap of six is not a disagreement to
> be resolved. What it does say is that two parsers written independently put the reachable
> protocol at roughly five hundred arms rather than three hundred or eight hundred, which is
> the only outside check available on a denominator this project computes itself.

> Where the denominator comes from: the 13 `.x` files vendored in `schema-xdr/`, which
> `node scripts/protocol-diff.mjs --to v30.0 --verify` compares with the tagged release,
> file by file. That check found two differences the first time it was run. One file,
> Stellar-contract-env-meta.x, was missing here entirely, and Stellar-types.x was short a
> test-only struct. Neither changed the reachable figure, and the wider one moved from 582
> to 583. A denominator taken from a directory nobody checked is a number with a story
> rather than a source, so the check is now part of the release.

> The first version of this script used a regular expression that required a union to be
> named, which silently skipped every anonymous union, including the one holding every
> operation type. It reported 292 arms where there are 582. The denominator of a coverage
> number has to be right or the number is worse than no number, so it walks the braces now.

> Walking the braces was not enough on its own. The schema puts a case and the field it
> carries on separate lines, and only the case line was read, so every arm looked like a
> void arm. An arm with no field is known by its own name, so arms that differed only by
> field collapsed onto one id: seventy-seven of the 583 shared an id with another arm, one
> file held fourteen different unions all called anonymous(int), and the protocol diff
> labelled the entire protocol void. Anonymous unions are now named for the field they are
> declared as under the definition that holds them, nesting included, which no two of them
> share and which a protocol revision does not renumber. All 583 arms now have an id of
> their own, and the reached figure moved from 245 to 252.

