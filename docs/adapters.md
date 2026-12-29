# Measuring your own reader

The six readers on the report are the ones wired up here. They are not the point. The point
is the software you maintain, and this page is how you put it on the matrix beside them.

Nothing in the corpus needs a network or an account. The fixtures carry the raw XDR and the
answer the ledger recorded, frozen into the repository, so a run against your reader is a
local run you can do on a laptop with no credentials.

One subject is the exception, and it is not yours: `horizon` asks a live Horizon, so a default
run that includes it does touch the network. Measuring your own reader does not. Point
`READBACK_HORIZON` at an unreachable address for a run that cannot touch anything.

```
git clone https://github.com/DevofNemo/readback && cd readback
npm ci
node src/cli.mjs subjects          # the readers currently wired up
node src/cli.mjs list              # the 54 shapes and what each one asks
```

## Before you write anything

If you only want to know whether this is worth an afternoon, you do not have to clone it.
Run your indexer, take what it answered for one shape, and paste it into
[the try page](try.html): it grades the answer with this kit's own grader, in your browser,
and shows you what the ledger recorded beside it. The same page will run the JavaScript
subject over the frozen corpus in front of you, which is the quickest way to see what a
subject actually does.

## Two ways in

If your reader is reachable from JavaScript, write a subject file. Copy
`src/subjects/template.mjs.example` to `src/subjects/<your-id>.mjs`, drop the `.example`
suffix, and fill in the shapes you care about. The runner picks up every `.mjs` file in that
directory on its own.

If it is not, your reader is a separate program and stays one. It receives one fixture as
JSON on standard input and prints one reply as JSON on standard output. That is the whole
protocol, and it is deliberately small: adding a reader in a fourth language should be an
afternoon, not a project. It is also how the Go, Rust and ingestion subjects already on the
report are measured, so the language boundary stays a real process boundary and the Go
decoder is measured as the Go decoder rather than as something a Node library did on its
behalf.

## Answering

Answer with the keys named in the shape's `primary` field. Those are the ones compared, and
anything else you return is ignored rather than held against you.

The fixture also carries `truth.answer`. Do not read it. Reading the answer and handing it
back tests nothing, and the one thing this kit cannot survive is a subject that appears to
agree because it was told what to say.

```js
export default {
  id: 'my-indexer',
  subject_class: 'indexer',
  describe: 'our ledger indexer, reading from its own database',

  async answer(shape, fixture) {
    if (shape.id === 'H1') {
      const row = await myIndexer.getOperation(fixture.transactions[0].hash);
      if (row.amount === undefined) {
        return { absent: 'our operation row has no amount column for account merges' };
      }
      return { value: { amount_stroops: row.amount } };
    }
    return { unasked: 'no adapter written for this shape' };
  },
};
```

Each value has one exact spelling, given for every key in the section "The format of every
answer" below. Read that before you decide a
disagreement is real: a right answer in another notation is graded wrong.

### The six replies

Which one you choose is the whole of this kit's judgment:

| reply | what it means | how it is graded |
| --- | --- | --- |
| `{ value: { ... } }` | your reader answered | handled, or wrong if it disagrees with the ledger |
| `{ absent: 'reason' }` | your reader serves a record here, the field belongs in it, and it is not there | **wrong**, because the omission is silent |
| `{ elsewhere: 'reason' }` | the answer is in what you serve, in a form that costs a decode to read | not covered, because a representation that hands over bytes is not a wrong answer |
| `{ unsupported: 'reason' }` | your reader has no surface for this question at all | not covered |
| `{ unasked: 'reason' }` | this kit's adapter does not put this question to your reader | not covered, and marked as this kit's gap rather than yours |
| `{ unmeasured: 'reason' }` | the question could not be put: a service was down, a build was missing | unmeasured, and it counts against nobody |

`absent` is graded as wrong on purpose. An omission nobody is told about is the failure this
kit exists to find: whoever reads your output gets a record that looks complete and is not, and
nothing downstream can detect it. `unsupported` is the honest answer when you have no endpoint,
no column and no claim here, and it costs you nothing.

`absent` and `elsewhere` are the two to think hardest about, and the difference between them is
what this project exists to measure. `absent` is an accusation and is published as one.
`elsewhere` says the answer is reachable and reading it costs something, which belongs in a
hardening guide and not on a defect report. The one finding this kit carried longest was graded
`absent` and should have been `elsewhere`, and it was withdrawn for exactly that.

If you leave out a compared key, this rule applies: **a `value` document that does not mention one of the shape's compared keys is
graded as this kit's gap, not as a wrong answer.** You are this kit's code. You decide which
fields to pull out of the reader, so a key missing from your reply says that you did not extract
it and says nothing about whether the reader could have answered. The cell comes out as not
covered, marked `adapter_scope`, naming the keys you left out.

That rule exists because of a measurement. When the questions in `corpus/shapes.json` were
widened to ask what they claimed to ask, 48 cells turned wrong
overnight, every one of them because an adapter here had not been taught the new field. Grading
those would have been 48 false accusations, which is the one outcome this project treats as
worse than measuring nothing.

So if your reader really was asked and really has nothing to say, use `absent` and say so: that
is the accusation, and it is graded as one. Leaving the key out is the other statement, and it
is about you.

If a question has more than one compared key, your reader may be able to answer only part of it:
the reader answers one of them and genuinely cannot answer the other. Half an
answer to a two-part question is not an answer, and returning the half leaves the missing key
looking like your omission when it is the reader's limit. Return `unsupported` instead, and name
both parts: what the reader did report, and what it has no surface for. Two cells in the
published run are exactly this. wallet-backend reports how much left a balance but keeps one
balance book, so it cannot place a movement on either side of the classic and contract seam; and
its state change vocabulary has no reserve or sponsorship entry, so it cannot distinguish a
reserve that held still from one it never looked at. Both decline in wallet-backend's own terms,
which is a different fact from this kit never having asked.

An adapter that throws is graded as a crash. That is a better outcome than a wrong answer, and
is counted apart from one: a decoder that falls over is telling its operator something. A value
JSON cannot carry, such as a promise that was never awaited or a `Set`, is recorded as the
adapter's own fault and not graded.

`unsupported` and `unasked` both land on not covered and they say different things. The first is
about your software, the second about the harness. Of the 181 not-covered cells in the published
run, 171 are this kit's own gap: adapters written for part of the corpus, or asked for a field
they were never taught to extract. Marking them apart is what keeps the biggest number on the
page from reading as a verdict on six libraries.

Start with one shape. A subject that answers one question honestly is worth more than a
subject that answers all of them by guessing.

### What the fixture holds

A JavaScript subject gets the parsed fixture, and an external reader gets a request built from
it, and the two name the same bytes differently. In a JavaScript subject the envelope is at
`fixture.transactions[0].xdr.envelope`, with `xdr.result`, `xdr.meta` and `xdr.fee_meta` beside
it; over the stdin protocol below it arrives as `transactions[].envelope`. The example above
only touches `.hash`, which is why this is worth stating.

F6 asks for something that is in the ledger header and in no transaction, so its fixture also
carries `fixture.ledger_header`, with the `sequence` and the base64 `xdr` of a
`LedgerHeaderHistoryEntry`. Over the protocol it arrives as `ledger_header`, with the same two
fields.

You get a copy of the fixture, so changing it changes nothing for anybody else.

The `truth` path in the shape register, such as
`result.tx_success[0].op_inner.account_merge.success`, is the canonical decoder's notation. It
reads like a property path in `@stellar/stellar-sdk` and it is not one: the same value in the
JavaScript SDK is at `result.results[0].tr.value.value`. The register says where the ledger keeps
the answer, not how your library spells it.

## The format of every answer

The examples are invented and only show the spelling. Common to all of them:

- **An integer** may be a JSON string or a JSON number, in decimal, with no sign unless it is
  negative and no leading zeros. Above 2^53 send a string. An amount in stroops is the integer
  the ledger holds: one whole unit is 10000000.
- **True and false** are JSON booleans. The text `"false"` is not one.
- **An address** is its text form: `G...` for an account, `C...` for a contract, `L...` for a
  liquidity pool, `B...` for a claimable balance id. The hexadecimal form of an id is a
  different string and does not match.
- **A hash** is 64 hexadecimal characters in lower case.
- **An asset** is `native`, or `code:issuer`.
- **A code or a kind** is the schema's name in lower case with underscores: `txFAILED` is
  `tx_failed`.
- **A list** is compared in order unless its row says any order, and always with its
  repetitions.
- **A predicate** is one line of text without spaces: `unconditional`,
  `before_relative_time:seconds`, `before_absolute_time:unix seconds`, `not(p)`, `and(p,q)`,
  `or(p,q)`, nested as deep as it goes.

| shape | key | format | example |
| --- | --- | --- | --- |
| A1 | `subaccount_id` | the 64-bit id inside the muxed address, integer | `"31337"` |
| A2 | `multiplexing_id` | the 64-bit id inside the muxed contract address, integer | `"31337"` |
| A3 | `operation_sources` | list, any order: `index` is the operation's position from 0, a number; `source` its account | `[{"index":4,"source":"G..."}]` |
| A4 | `identity_hash` | hash of the inner transaction | `"0a1b...9f"` |
| A4 | `fee_paid_by` | account | `"G..."` |
| A5 | `subaccount_id` | the 64-bit id inside the muxed address, integer | `"31337"` |
| A6 | `action_owner` | account | `"G..."` |
| B1 | `stroops` | amount in stroops, integer | `"12345"` |
| B2 | `stroops` | amount in stroops, integer | `"12345"` |
| B3 | `price_n` | numerator as stored, a number | `7` |
| B3 | `price_d` | denominator as stored, a number | `3` |
| B4 | `dest_min_stroops` | amount in stroops, integer | `"12345"` |
| B5 | `total_stroops` | amount in stroops, integer, which may pass 64 bits | `"12345"` |
| C1 | `asset_code` | the code without trailing zero bytes | `"EURC"` |
| C1 | `issuer` | account | `"G..."` |
| C2 | `asset_code` | the code without trailing zero bytes | `"EURC"` |
| C2 | `issuer` | account | `"G..."` |
| C2 | `is_native` | true or false | `true` |
| C3 | `asset_count` | a number | `5` |
| C3 | `distinct_assets` | list of assets, any order, each once | `["EURC:G..."]` |
| C4 | `asset_type` | `native`, `credit_alphanum4`, `credit_alphanum12` or `pool_share` | `"native"` |
| C4 | `asset_a` | asset, the pool's first | `"native"` |
| C4 | `asset_b` | asset, the pool's second | `"EURC:G..."` |
| C5 | `asset_codes` | list of codes as text, one per payment, any order | `["007","15"]` |
| D1 | `state` | `authorized`, `maintain_liabilities` or `unauthorized` | `"authorized"` |
| D2 | `fell_because` | the operation, in the schema's name without its prefix: `payment`, `clawback` | `"payment"` |
| D2 | `amount_stroops` | amount in stroops, integer | `"12345"` |
| D3 | `balance_id` | claimable balance id | `"B..."` |
| D3 | `claimed` | true or false | `true` |
| D3 | `clawback_succeeded` | true or false | `false` |
| D4 | `offers_removed` | a number | `5` |
| D5 | `transaction_result` | transaction result code, `tx_` kept | `"tx_bad_seq"` |
| D5 | `operation_result` | operation result code without the operation's name: `CHANGE_TRUST_LOW_RESERVE` is `low_reserve` | `"low_reserve"` |
| D5 | `closable` | true or false | `true` |
| D6 | `states` | list, in the order they happened: `absent`, `unauthorized`, `maintain_liabilities`, `authorized` | `["absent","authorized"]` |
| D7 | `signer_kind` | `ed25519`, `pre_auth_tx`, `hash_x` or `ed25519_signed_payload` | `"hash_x"` |
| D7 | `payload_bytes` | length in bytes, a number | `12` |
| E1 | `owner` | account | `"G..."` |
| E1 | `reserve_paid_by` | account | `"G..."` |
| E2 | `revoked` | `ledger_entry` or `signer` | `"signer"` |
| E2 | `payment_present` | true or false | `true` |
| E3 | `claimant_count` | a number | `5` |
| E3 | `claimants` | list of accounts, in the operation's order | `["G...","G..."]` |
| E3 | `conditions` | list of predicates, the first belonging to the first claimant | `["before_relative_time:60","not(before_absolute_time:1700000000)"]` |
| E4 | `claimed_by` | account | `"G..."` |
| E4 | `balance_id` | claimable balance id | `"B..."` |
| E5 | `predicate` | predicate | `"or(not(before_relative_time:60),and(before_absolute_time:1700000000,before_relative_time:90))"` |
| E6 | `revoked_entry` | `account`, `trustline`, `offer`, `data` or `claimable_balance` | `"offer"` |
| E6 | `reserve_now_held_by` | account | `"G..."` |
| F1 | `succeeded` | true or false | `true` |
| F1 | `failure_arm` | transaction result code, `tx_` kept | `"tx_bad_seq"` |
| F1 | `fee_charged_stroops` | amount in stroops, integer | `"12345"` |
| F2 | `min_seq_age` | seconds, integer, `0` when not set | `"60"` |
| F2 | `min_seq_ledger_gap` | a number, 0 when not set | `5` |
| F2 | `extra_signers` | list of signer keys, in the envelope's order | `["G..."]` |
| F3 | `operation_count` | a number | `5` |
| F4 | `to` | sequence number, integer | `"12345"` |
| F5 | `states` | list, any order, one per transaction: its `hash`; the memo's `kind`, which is `none`, `text`, `id`, `hash` or `return`; and its `value` as text, hexadecimal for `hash` and `return`, null for `none` | `[{"hash":"0a1b...9f","kind":"none","value":null},{"hash":"0a1b...9f","kind":"text","value":"hello"},{"hash":"0a1b...9f","kind":"hash","value":"0a1b...9f"}]` |
| F6 | `close_time_ms` | milliseconds since 1970, integer | `"1700000000123"` |
| F7 | `transfers` | list of `from->to:amount`, in the order of the events | `["G...->G...:12345"]` |
| F8 | `bytes_hex` | hexadecimal, lower case | `"00ff10"` |
| G1 | `total_movement` | amount in stroops, integer | `"12345"` |
| G1 | `contract_movement` | amount in stroops, integer | `"12345"` |
| G2 | `authorized_by` | account | `"G..."` |
| G3 | `amount` | integer as the contract holds it, not scaled | `"12345"` |
| G3 | `called` | function name | `"transfer"` |
| G4 | `created_entries` | list of `account:asset:balance`, any order; an account entry has the asset `native` | `["G...:native:12345"]` |
| G5 | `authorized_by` | account | `"G..."` |
| G5 | `delegates` | list, in the credentials' order; `signature` is `void` for an empty one; `nested` holds that delegate's own delegates in the same form | `[{"address":"G...","signature":"void","nested":[]}]` |
| G6 | `trustlines_created` | a number | `5` |
| H1 | `amount_stroops` | amount in stroops, integer | `"12345"` |
| H2 | `inner_fee_charged` | amount in stroops, integer | `"12345"` |
| H2 | `outer_fee_charged` | amount in stroops, integer | `"12345"` |
| H3 | `fills` | list, in the order the result holds them: `order_book:seller:asset:amount` or `liquidity_pool:pool:asset:amount`, with the asset and amount the filler sold | `["order_book:G...:EURC:G...:12345","liquidity_pool:L...:EURC:G...:12345"]` |
| H4 | `balances_moved` | list of `asset:change`, any order, with a minus sign for a fall; the pool's own shares are `pool_share` | `["EURC:G...:-12345","native:-12345","pool_share:12345"]` |
| H5 | `envelope_hash` | hash of the fee bump | `"0a1b...9f"` |
| H5 | `inner_hash` | hash of the inner transaction | `"0a1b...9f"` |
| H6 | `balance_id` | claimable balance id | `"B..."` |
| H7 | `amounts_returned` | list of `asset:amount`, any order | `["EURC:G...:12345","native:12345"]` |
| X1 | `identity_hash` | hash of the inner transaction | `"0a1b...9f"` |
| X1 | `fee_paid_by` | account | `"G..."` |
| X1 | `subaccount_id` | the 64-bit id inside the muxed address, integer | `"31337"` |
| X2 | `amount_stroops` | amount in stroops, integer | `"12345"` |
| X2 | `reserve_accounting_changed` | true or false | `true` |
| X2 | `reserve_held_by` | account | `"G..."` |
| X3 | `subaccount_id` | the 64-bit id inside the muxed address, integer | `"31337"` |
| X3 | `route` | list, one per fill, in the order the result holds them: `order_book` or `liquidity_pool` | `["order_book"]` |
| X4 | `balance_id` | claimable balance id | `"B..."` |
| X4 | `created_by` | account | `"G..."` |

## The protocol, for a reader in another language

One request in, one reply out. The kit starts your program once for every shape.

```
in   { shape, primary, transactions: [{ hash, envelope, result, meta, fee_meta, ledger }],
       ledger_header?: { sequence, xdr } }
out  { value } | { absent } | { elsewhere } | { unsupported } | { unasked } | { unmeasured }
```

`envelope`, `result`, `meta` and `fee_meta` are base64 XDR. `ledger` is the sequence number
of the ledger the transaction closed in. A reader working on raw bytes ignores the last two;
a reader working at the ingestion layer needs them, because that layer reads the enclosing
ledger for its sequence and close time and charges fees out of the fee meta. `ledger_header`
is there only for a shape whose answer is in the header, which today is F6.

The kit finds your program through a subject file, which can be this short:

```js
export default {
  id: 'my-reader',
  subject_class: 'indexer',
  describe: 'our reader, a separate program',
  answer: (shape, fixture, { ask }) => ask('/absolute/path/to/my-reader'),
};
```

`ask` sends the request above for the shape being asked and returns the reply. The program is
started without arguments, so a reader that needs some, or an interpreter, gets a small
executable script in front of it. In a workflow, build the path from
`process.env.GITHUB_WORKSPACE`.

Send an integer above 2^53 as a string. A JSON number that large is read digit for digit where
the engine allows it and refused where it does not, and never rounded.

The reply is the whole of standard output when that parses as JSON, so it may be printed over
several lines. Otherwise it is the one line that is a reply, so you may log before and after it
on lines of their own. The two do not combine: a reply spread over several lines with a log
line beside it cannot be read. Two replies, or a last line that is cut off, are refused.

| what happens | how it is recorded |
| --- | --- |
| the program exits with an error or is killed | a crash |
| it exits cleanly and printed none of the six replies | this kit's own fault, and not a measurement |
| it cannot be started, or a shell reports 126 or 127 | not measured |
| it does not answer in time | not measured |

## Running it

```
node src/cli.mjs run --subject my-indexer           # your reader, every shape
node src/cli.mjs run --subject my-indexer --shape H1 # one shape, while you are writing it
node src/cli.mjs run --subject my-indexer --json     # every cell, expected and actual
node src/cli.mjs report --subject my-indexer         # an HTML page and a JSON document
```

You get a verdict per shape, each carrying the transaction hash it was measured from. For a
wrong answer `run` prints what the ledger holds and what the reader said.

`report` writes `out/index.html` and `out/result.json`. When your reader has a wrong answer it
writes `out/local-report.html` and `out/local-result.json` instead, marked as not for
publication, because the page this project publishes never carries a wrong answer its
maintainers have not been told about. A wrong answer from one of the six published readers
still stops the report.

A shape gets two minutes, which `READBACK_ANSWER_TIMEOUT_MS` changes and `0` removes. The limit
cannot interrupt a JavaScript adapter stuck in a loop that never awaits, because the adapter
runs in the kit's own process; a separate program is stopped.

The result hash covers the verdicts and the compared answers, sorted, with no
timestamps, so two runs of the same corpus against the same software produce the same hash
and a change in it means a change in behaviour.

## Keeping it from coming back

A run tells you where you stand today. A baseline turns the same measurement
into something that keeps working: record the verdicts once, and every later
run is compared against them.

```
node scripts/baseline.mjs write --subject my-indexer --file my-baseline.json
node scripts/baseline.mjs check --subject my-indexer --file my-baseline.json
```

`--file` matters: without it both commands use `baseline.json` at the repository root, which is
this project's own baseline for `js-sdk` and is what its workflow checks against. Writing over it
leaves a modified tracked file and replaces a published measurement with yours.

`check` exits 1 when a cell that agreed with the ledger has stopped agreeing, which
is the only thing it treats as a regression. Two other kinds of change are reported
and do not fail on their own:

- **Coverage lost**, where your subject used to answer and now reports no surface for
  the question. An adapter admitting it never really supported a shape is an
  improvement wearing the clothes of a loss, so this fails only under `--strict`.
- **Not measured**, where the measurement could not be taken, or where the adapter's reply
  could not be read. One such cell fails nothing. A service that was down is not evidence
  about your software, and a kit that turned it into one would be making exactly the mistake
  it exists to find.

A run in which nothing at all was measured, where the baseline had answers, is not a pass: it
exits 2, the code for the tool failing.

Fixed disagreements and newly covered shapes are printed too. A check that only ever
reports bad news gets read as a complaint rather than as a measurement.

### On a pull request

There is an action in this repository, so the whole of it is a few lines in a
workflow:

```yaml
- uses: DevofNemo/readback@873be4a8e83306c507f93667829ca5e4c0448ae6
  with:
    ref: 873be4a8e83306c507f93667829ca5e4c0448ae6
    adapter: ci/readback-subject.mjs
    subject: my-indexer
    baseline: ci/readback-baseline.json
    strict: true
```

`adapter` is the subject file in your repository and `subject` is the `id` in it, which you may
leave out when it is also the file's name. `baseline` is optional: without one the run reports,
with one a regression fails the build. `strict` also fails it when a shape stops being covered.
Keep it on: a field that disappears from your JSON arrives as a missing key, which is lost
coverage and not a wrong answer.

The adapter is loaded from where it lies, so it can import your code and is measured with the
package versions you ship. Install those in a step before this one. An adapter that does not
load there is tried as a copy inside the kit, and the log says so.

Both the `uses` line and `ref` name a commit, and that is on purpose. This repository
publishes no tags yet, so a commit hash is the only thing there is to pin to, and the
advice here used to be "pin the action to a tag rather than to `main`", which could not
be followed: there was no tag, and `ref` defaulted to `main`. A workflow that follows a
branch of somebody else's repository fetches and runs whatever is at its tip on the
morning of every build. The action's first step refuses a `ref` that is missing or is not a
full commit hash.

## Feeding the corpus to your pipeline

Everything above measures what your reader answers when asked. The deeper question is what
your pipeline wrote while ingesting, and nobody can answer that from outside.

So the corpus can be served to it instead:

```
npm run serve            # http://127.0.0.1:8899
```

It answers these, and the root lists them too:

```
/                        what it is, and what it serves
/transactions            every transaction, in ledger order, paged
/transactions/{hash}     one transaction, as Horizon serves it
/ledgers/{sequence}      one ledger, with the shapes that closed in it
/ledgers/{sequence}/transactions
                         the transactions that closed in one ledger
/shapes                  all 54 shapes, with the transaction behind each
/shapes/{id}             one shape, with every transaction that belongs to it
```

That is the fifty-four shapes over HTTP, in the shape Horizon serves a transaction, in ledger
order, with no network and no accounts. Point your ingestion pipeline at it, let it run, then
look at what your tables hold and compare it with what the ledger recorded, which is in
[truth.json](truth.json) for every shape.

It serves transactions and ledgers and nothing else: no accounts, no operations, no effects,
no streaming. An indexer that ingests from captive core rather than from the REST API cannot
use it. And it does not look at your database; that comparison is still yours to make.

## What this does not measure

It measures what your reader returns when asked. It does not measure what your pipeline
wrote to its database, and the difference matters: a reader can answer correctly here and
still store the answer in a column that truncates it.

The replay server can feed a running indexer, but nothing here reads the result back out of its
tables. That is the deepest version of this question and it is
not built. It is written down on the report, with everything else this kit does not do,
rather than left to be discovered.

The repository does contain `adapters/wallet-backend/harness.go`, and that is a different
thing with the same word on it. It is a program that hands one fixture to wallet-backend's
own derivation code and prints what came back: no database, no running service, nothing
written to a table. The `ingest-sdk` subject is the nearest this kit gets to a replay, and
it is not one either; it drives the ingestion library an indexer calls rather than the
indexer itself. Both answer what a reader returns. Neither answers what a pipeline stored,
which is what the paragraph above says is missing.

## If a run turns something up

A finding in software you do not own needs a single transaction hash, a minimal
reproduction, and an expected answer derived from the canonical decoder rather than from
another library. Report it to the maintainers before publishing it. Anything that looks
exploitable is held until it has been reported and acknowledged. The full policy is on the
[reporting page](security.html), including where this project stands on its own findings.

If what you find is a wrong expected answer in this corpus, that is the most serious kind of
defect this project can have, because it produces a false accusation against somebody else's
software. Open an issue with the shape id and what the canonical decoder actually says. The
fixture carries the raw XDR, so the disagreement can be settled by decoding it.
