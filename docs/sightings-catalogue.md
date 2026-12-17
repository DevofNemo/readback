# The eighteen sightings, checked one at a time

The request for proposals lists eighteen public sightings across the Stellar ecosystem as
supporting signals. This is what each one turned out to be, and how that was established.

The method matters more than the list. Another project answering the same request publishes
a catalogue of the same eighteen, and copying a reading of an issue from somebody else's
document would be assembling evidence out of hearsay. So nothing here comes from an issue
page. Each entry was looked for in the repository's own history, by cloning it and finding
the commit that references the number, and what could not be established that way is
recorded as not established rather than filled in.

That method has a limit worth stating first, because it shapes the whole table. GitHub
numbers issues and pull requests in one sequence. A number that names a merged pull request
appears in the commit that merged it and resolves immediately; a number that names an issue
appears only if the fixing commit happens to cite it, and several of these projects do not
cite issues in commit messages. Seven of the eighteen are therefore unresolved here. That is
a property of how those projects write commit messages, not evidence that the sightings are
not real.

The sections below hold twenty-one rows between them, not eighteen, because three sightings
appear twice: a sighting established from a commit and then reproduced on pinned builds is
listed under both, since each section records a different kind of evidence rather than a
different sighting. The distinct count is eighteen, and `node sightings/run.mjs` reports the
subset reproduced here rather than the whole list.

## Established from the repository's own history

| Sighting | Commit | Date | What it was |
| --- | --- | --- | --- |
| `stellar-core#5435` | `1b9d421f` | 2026-09-25 | `--check-lcm` mode, to verify captured LedgerCloseMeta golden data in CI |
| `rs-stellar-xdr#581` | `7b7d39f` | 2026-09-10 | capacity reserved when decoding a `VecM` was taken from the declared length |
| `rs-stellar-xdr#598` | `a7018f6` | 2026-09-29 | the same class again, on the serde path: `VecM` max length not enforced on deserialize (fixes `#594`) |
| `rs-soroban-sdk#2099` | `5ad4708` | 2026-09-29 | `MuxedAddress` panicked on an `ScVal` that is not an address |
| `js-stellar-sdk#1766` | `c103c9b` | 2026-09-30 | asset issuers and `ScVal` map keys ordered as text rather than as the network orders them |
| `wallet-backend#729` | `2c87335` | 2026-09-08 | CAP-40 signed-payload signers not handled in ingestion |
| `js-xdr#165` | `96862ad` | 2026-10-16 | `Writer` primitive methods coerced invalid input through `DataView` instead of refusing it. Established through pull request `#173`, whose body opens "Closes `#165`" |
| `js-stellar-sdk#1823` | `c997839` | 2026-10-20 | the `.value` getter on `string<N>` union arms decodes leniently and can change bytes. Established through pull request `#1824`, which closes it by **documenting** the behaviour rather than changing it, so the lenient decode is still there and a reader still meets it |
| `wallet-backend#731` | `c152783` | 2026-09-18 | a trustline created by a Stellar Asset Contract's `trust()` recorded no state change |

`stellar-core#5435` is the odd one, and the most useful. It is not a defect at all: it is
stellar-core gaining a mode that verifies golden LedgerCloseMeta data. The request for
proposals lists it as a supporting signal and its own first acceptance check leans on it,
asking that corpus entries match those goldens. This was a gap here, recorded as one, and it
is closed: the goldens `--check-lcm` verifies are committed in stellar-core's own repository,
866 files across ten test suites, and `npm run check:goldens` reads them with no core binary
and no `--check-lcm` run at all. All 866 decode under this kit's canonical decoder. The
sighting is the reason that check exists, which makes it the most useful of the eighteen.

## Established from the code, without the number resolving

One sighting was found by reading the file rather than the number, and it is the one worth
reading in full.

`wallet-backend` commit `9538b3c`, 2026-09-25, `fix(indexer): derive Soroban participants
from executed meta, not the auth tree`. The commit message states the defect plainly: the
declared authorization tree is submitter input, the host never checks entries that no
`require_auth` call matched, and so an address placed in it could be written into a victim's
transaction history for a fraction of a cent. The same commit fixes the second half, that
operation participants for a failed transaction were read from the envelope, so a failed
payment attributed any account it named at base-fee cost.

This corresponds to one of `#716`, `#731` or `#753`, and which of the three cannot be said
from the history, so it is not claimed as any of them.

It is also the sighting this project has the most direct experience of. The linter in this
repository checks for exactly this mistake, was pointed at this indexer, and reported two
functions in the file that commit touched. Both reports were against the fix, not against
the defect. What that cost and what it taught is in
[linter/MEASURED.md](https://github.com/DevofNemo/readback/blob/main/linter/MEASURED.md).

## Reproduced on the commit before the fix, and after it

Two of these are no longer read at all. `scripts/regression.mjs` builds the same adapter
against the commit that fixed a defect and against that commit's parent, feeds both the same
bytes from this corpus, and reports what each said.

| Sighting | Corpus entry | Before the fix | After |
| --- | --- | --- | --- |
| `wallet-backend#716`, `#729` | `D7` | the account column refuses a 100-byte key payload, so the row cannot be encoded | the signer is stored, and its kind and payload length read back |
| `wallet-backend#731` | `G6` | no trustline creation reported at all | one, as the ledger says |

That is a stronger claim than either of the sections above. A sighting established from a
commit message says somebody fixed something; this says what the software did before and
after, on bytes anyone can re-read.

## Reproduced rather than read

Three of the eighteen are not taken on anyone's word, including the maintainers'. They are
reproduced on pinned builds, on the release before each fix and on the release that carries
it, and the output is compared against the behaviour the issue describes.

| Sighting | Affected through | Fixed in | Reproduced |
| --- | --- | --- | --- |
| `js-stellar-sdk#1766` | 17.2.0 | 17.2.1 | yes |
| `js-stellar-sdk#1785` | 17.2.1 | 17.3.0 | yes |
| `js-stellar-sdk#1789` | 17.2.1 | 17.3.0 | yes |

These are the three the request for proposals names in its conformance-runner acceptance
check. `npm run sightings` re-runs them from scratch.

## Not established

Seven sightings could not be verified first-hand, and are listed so that the count above is
not mistaken for the whole list. Two left this table on 15 December, when the repositories'
own pull requests were read rather than only their commit subjects: `js-xdr#165` through
`#173` and `js-stellar-sdk#1823` through `#1824`. Both are now in the table above. Before that
pass this table held nine rows while the sentence above it said seven, which is the kind of
disagreement this project exists to object to, and it was published for days.

One left this table on 15 December. `wallet-backend#731` is resolved by the body of
`c152783`, which reads "`#731` Record SAC-created trustline state changes": the number is in
the repository's own history after all, in the commit message's body rather than its subject,
where the first pass did not look. That also retires the note this table used to carry, which
guessed that one of three numbers was `9538b3c`. It was not: `#731` is `c152783`, so
`9538b3c` is one of the other two, and which one is still unestablished.

| Sighting | Why not |
| --- | --- |
| `rs-stellar-xdr#604` | no commit in the repository references it; the project does cite pull request numbers, so this is an issue number |
| `stellar-etl#454` | as above |
| `stellar-etl#460` | as above |
| `stellar-etl#470` | as above |
| `wallet-backend#716` | no commit references it. Its own issue page describes it: `AddressBytea` stores a version byte and exactly 32 payload bytes, so muxed and signed-payload addresses are truncated into rows that cannot be decoded. `2c87335` fixes the signed-payload half of that, and this project reproduces it; see below |
| `wallet-backend#753` | no commit references it. `9538b3c`, "derive Soroban participants from executed meta, not the auth tree", is the one unattributed fix of the right shape left in that repository's history, and naming it as this sighting would still be a guess |
| `henyey#3941` | the repository could not be identified at all. No `henyey` project was found in the Stellar organisation or by search, so this entry is recorded as unidentified rather than guessed at |

## What this says about the corpus

The point of a catalogue is not the list. It is what the list says about the thing being
built, so each class is set against what this corpus does and does not reach.

| Class of defect | Sightings | In this corpus |
| --- | --- | --- |
| A value read from the wrong place, so the number is wrong and nothing says so | `#1766`, `#5435` as a check on it | the whole of it. This is what the fifty-four shapes are for |
| An arm read without its discriminant tested | `rs-soroban-sdk#2099` | covered as a hazard, and now also by the linter's first check |
| Length or depth taken from the input | `rs-stellar-xdr#581`, `#598` | **not covered by any shape.** The corpus holds valid transactions, and these are defects against hostile ones. The linter's second check looks for the pattern in source, which is not the same as exercising it |
| Participants derived from the envelope | `wallet-backend` `9538b3c` | **not covered by any shape**, because a shape measures what a reader returns and this is about what it attributes. The linter's third check looks for it |
| A signer type not handled in ingestion | `wallet-backend#729` | partially: CAP-40 signed payloads are a candidate, not a shape |

Two gaps there are real and are stated as such on the coverage page: this corpus is built
from valid transactions, and a whole class of these sightings is about what happens when the
input is hostile rather than merely rare. A corpus of valid ledger data cannot reach it, and
saying so is more useful than a coverage number that implies otherwise.

## How to repeat any of this

```
git clone --filter=blob:none https://github.com/stellar/rs-stellar-xdr /tmp/x
git -C /tmp/x log --all --format="%h %ad %s" --date=short --grep="#581"
```

Every row in the first table was produced that way, with the repository and number
substituted. The three reproduced rows come from `npm run sightings`.
