# Reporting what this kit finds

Readback exists to find defects in software other people maintain. That puts an obligation on
anyone running it, and on this project.

## If a run turns up a defect in software you do not own

Report it to that project's maintainers before publishing it anywhere. A finding is ready to
report when it has all four of these:

- a single transaction hash on a public network
- the question that was asked, and the answer the software gave
- the expected answer, derived from the canonical decoder rather than from another library
- a reproduction that fits in a few lines

Anything that looks exploitable, rather than merely wrong, is held until it has been reported
and acknowledged. A wrong balance in a block explorer is a bug. The same wrong balance in the
accounting path of something that settles money is not, and the difference is whose money it
is.

## If you find a defect in Readback itself

A wrong expected answer in this corpus is worse than a missing one, because it produces a false
accusation against somebody else's software. Open an issue with the shape id, the fixture, and
what the canonical decoder actually says. These are treated as the highest priority defects in
the project.

If the problem is in a fixture rather than in the code, say so plainly: the fixture carries the
raw XDR, so the disagreement can be settled by decoding it.

## What this project will not do

- Publish anything that looks exploitable before it has been reported and acknowledged.
- Publish a finding whose expected answer came from a convenience library instead of the
  canonical decoder.
- Keep a finding in the report after the maintainers have shown it to be wrong. A withdrawn
  finding is recorded as withdrawn rather than quietly deleted.

## Where this project stands on its own findings

This project has published five findings and withdrawn all five. Each was published before it
was reported, and each was contradicted by a measurement before anybody had to act on it: four
because Horizon served the value on an endpoint the adapter had not read, and the fifth because
the claim was about what decoding `result_xdr` costs rather than about a wrong answer. The
record of each is in `corpus/withdrawn.json`, with the transaction that disproved it.

Publishing first and reporting afterwards is the order that produced that, and it is the wrong
order. A finding that is wrong four times out of five is a finding that should meet its
maintainer before it meets a web page. So the rule is now enforced rather than promised: a cell
graded wrong has to name a finding whose disclosure status is something other than `none`, and
`npm run report` refuses to publish one that does not. The disclosure register is empty today
because there is nothing to disclose, and the next finding this kit raises cannot reach the page
ahead of the people who maintain the software it names.

None of the five was exploitable. Each was read from data the network already serves to anyone
who asks, and the claim was that a reader repeats it back wrongly, not that it exposes something
it should not. Anything that did look exploitable would be held, under the rule above, and would
not appear on the page at all.

## Credentials

The corpus is generated from accounts created for that purpose and thrown away. No secret key
belongs in this repository, and `.gitignore` is set up to keep generation output out of it. If
you generate your own corpus, keep the account secrets outside the working tree.
