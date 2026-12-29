# Reporting what this kit finds

Readback looks for defects in software other people maintain. This page says how to report one, how
to report a defect in Readback, and what the kit trusts when it runs.

## If a run turns up a defect in software you do not own

Report it to that project's maintainers before publishing it anywhere. A finding is ready to
report when it has all four of these:

- a single transaction hash on a public network
- the question that was asked, and the answer the software gave
- the expected answer, derived from the canonical decoder rather than from another library
- a reproduction that fits in a few lines

If it looks exploitable, tell the maintainers privately and publish nothing until they have
answered.

## If you find a defect in Readback itself

A wrong expected answer here produces a false accusation against somebody else's software, so these
reports come first. Open an issue with the shape id and what the canonical decoder says. The fixture
holds the raw XDR, so decoding it settles the question.

If the problem looks exploitable, do not put the details in an issue. Open one that says only that
you have a security report and would like a private way to send it.

## What this kit trusts

An adapter is a program you choose to run. A JavaScript adapter runs inside the kit's process. A
compiled reader runs as your user, with your environment variables. Neither is sandboxed, so run
only adapters you would run by themselves, and keep secrets out of that environment. Replies from
readers and from Horizon are treated as data and escaped on the report page.

## What this project will not do

- Publish anything that looks exploitable before it has been reported and acknowledged.
- Publish a finding whose expected answer came from a convenience library instead of the
  canonical decoder.
- Keep a finding in the report after the maintainers have shown it to be wrong. A withdrawn
  finding is recorded as withdrawn, not deleted.

## Where this project stands on its own findings

This project has published five findings and withdrawn all five. Each was published before it was
reported, and each was then contradicted by a measurement. In three, Horizon served the value on an
endpoint the adapter had not read. One had never been measured. The fifth was about the cost of
decoding `result_xdr`, not about a wrong answer. `corpus/withdrawn.json` holds each one with the
transaction behind the withdrawal.

Publishing first was the wrong order, and the kit now refuses it for graded cells: a cell graded
wrong has to name a finding that has been disclosed, or `npm run report` stops. No graded cell is
wrong today, so the disclosure register is empty.

One observation is outside that rule. `sightings/F-006-report.md` describes a disagreement in a
Horizon effect that is not graded. It is public in this repository and has not been filed with the
maintainers yet. It repeats a public ledger fact wrongly and does not look exploitable.

## Credentials

The corpus is generated from testnet accounts created for that purpose and thrown away. No secret
key belongs in this repository. If you generate your own corpus, keep the account secrets outside
the working tree.
