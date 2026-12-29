# Whether the checks would notice

> The figures and the table on this page are filled in when the site is built, from what
> `scripts/mutate.mjs` wrote, so the markdown here reads with gaps where they go. The page with
> them in it is at https://devofnemo.github.io/readback/mutation.html

The other pages say what this kit measured. This one asks a different question: if a line of the
measuring code broke, would anything say so? The only way to find out is to break it on purpose.

`node scripts/mutate.mjs` changes one operator or one literal at a time, in a copy of the
repository, and runs the checks again. A change that nothing notices is reported with its file and
line. The most recent run was on <!--mutation-date-->. The release chain does not repeat it, because
it takes hours; the chain only refuses a figure whose file has changed since it was measured.

## The figures

<!--mutation-table-->

The record holds <!--mutation-total-->.

An unnoticed change is a place where the checks are blind. Some are harmless: a comparison no input
stands on, or a message whose wording nothing tests. Others are gaps. The lines are listed in
`corpus/mutation.json`, so you can see which are which.

The script does not fail when it finds survivors. A gate at zero would be met by removing mutation
operators, which improves the number and nothing else.

## What the older figures were worth

Until 29 December 2026 this page said that almost nothing went unnoticed. That was wrong. The copy
the last stage ran in left out `.git`, one test needs `.git`, and so the test suite failed there on
unmodified code. Every change that reached that stage was counted as caught. Two more faults
pointed the same way: the digest used for the page builders contained the time of the build, and
Horizon was asked live, so a dropped request counted as a catch.

The script now runs every stage on unmodified code first and refuses to start unless all of them
pass. It asks Horizon once and keeps the answers, resets the copy after each change, and requires a
failing test to fail twice. Every file in the table was measured again with it.

## How a change is noticed

| stage | what it asks |
| --- | --- |
| the measurement | does the run's hash, a re-derived answer, a coverage count or a built page change? |
| the check's planted defects | for a check script: do all of the defects planted for it still make it fail? |
| the tests | does a test in `test/` fail that passed before? |

A change that makes the code run forever is stopped after a time limit and counted separately. A
change that does not parse is set aside and not counted.

## The six subject adapters

These put the corpus to each reader, so a mistake in one could accuse software this project does not
own.

<!--mutation-section:adapters-->

## The Go linter

The question for the linter is its own Go tests, and whether its findings on the pinned
wallet-backend revision stay the same by file, line and check.

<!--mutation-section:linter-->

## The checks themselves

A check cannot test itself. `scripts/check-guards.mjs` plants a defect for most checks in the release
chain, requires the check to fail with the message that names the defect, restores the file, and
moves on. It also weakens one check on purpose and requires itself to say so.

What that leaves is a defect nobody has thought of planting.

## What is not measured this way

<!--mutation-unmeasured--> are outside it.

Most are the builders under `generate/`. They wrote the corpus once, and every figure is measured
against the stored bytes, so breaking them changes no figure here. `crosscheck/run.mjs` depends on
live public traffic, so a difference between two runs says nothing about the code. The last are the
two instruments, `scripts/mutate.mjs` and `scripts/check-guards.mjs`, and the modules in
`scripts/lib` that only they load.

## How to repeat it

    node scripts/mutate.mjs                      the measuring core
    node scripts/mutate.mjs src/verdict.mjs      one file
    node scripts/mutate.mjs --all --sample 8 --jobs 2   every file, eight changes in each
    node scripts/mutate.mjs --again FILE         a file that already has a current figure
    node scripts/mutate.mjs --line 57 FILE       only the changes on one line
    node scripts/mutate.mjs --help               the other options
