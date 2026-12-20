# What nothing here runs

> The figures on this page are filled in when the site is built, from
> `corpus/cold.json`, so the markdown here reads with gaps where the numbers go. The page with
> the numbers in it is at https://devofnemo.github.io/readback/cold.html

Every defect found in this kit was found by running something and pushing it to an edge. Not one
was found by reading the code. That makes "what has never been run" the question worth being able
to answer, and until this page there was no answer to it.

The usual answer, test coverage, would have been misleading here. Most of this project is not
imported by the test suite at all: the checks are commands the release chain runs, the capture
scripts are commands a person runs, and a figure taken from the suite alone would have reported
them as absent rather than as covered or uncovered. So the measurement is taken over the chain.
`npm run cold` runs the whole of `npm run release` with V8's coverage collection switched on, every
process the chain starts writes its own profile, and `scripts/check-cold.mjs` merges them.

The first version of this measurement had a blind spot of its own, and it is worth recording
because it pointed the wrong way. The guard suite copies the project into a temporary directory,
so that a planted defect cannot be left behind, and 495 of the 1146 profiles from one chain run
came from there. The merge kept only paths inside the repository and dropped all of them, which
made the figure for `scripts/` 150 lines worse than the truth by counting every failure path as
unreached at the moment the guards had just run all 31 of them. A run from a copy of this project
is a run of this project, and those profiles are merged now.

<!--cold-total-->

<!--cold-table-->

This number is not a score, and it does not only go down. Adding a guard to a function adds a
branch a successful run does not take, so the day the pure functions here were given generated
input and six of them learned to refuse it properly, the figure for `src/` went up by sixty-six
lines. Code that exists for a case that has not happened is cold by construction, and that is what
it should be.

The three areas mean different things and should not be added together.

Cold code in `generate/` is dormant, not dead. Capturing a shape needs the network and rewrites the
fixtures, so those files ran when the corpus was built and have not run since. That is the largest
single blind spot in the project: if one of the shape builders is broken today, the next person to
add a shape finds out, and nobody before them.

Cold code in `scripts/` is mostly what a check does when it has something to complain about, and
it is the smallest of the three because of the guard suite: every check in the chain is planted
with the defect it exists to catch and shown to fail on it, which runs 31 failure paths that
nothing else reaches. Those runs are counted here. The guards are on
[their own page](mutation.html). What is left is the handful of complaints no planted defect
produces.

Cold code in `src/` is the product and the instrument, and the chain exercises both end to end, so
there is less of it and it matters more. What is left is mostly error handling for conditions a
successful run does not reach: a service that answers nothing, a decoder that is not installed.

## The one rule this fails on

`npm run cold -- --require` fails on a single thing: a name exported from `src/` that no process
entered and that nothing in the project names. Both halves are needed. Entered by nothing is not
enough, because `CanonicalDecoderMissing` is constructed only when the canonical decoder is absent,
which a successful run never is, and five files depend on it. Named by nothing is not enough
either, because a name can be reached through a re-export. Together they say the path cannot be
reached at all.

The rule exists because the measurement found one: `decode` in `src/canonical.mjs`, superseded by
`decodeStdin` after the mechanism it used turned out to be unreliable on some platforms, left
exported for the next person to pick up. It has been removed.

Writing the rule produced two of its own, both worth recording. The first version searched for the
bare word rather than for a call or an import, and cleared `decode` because the string `decode` is
an argument to the canonical decoder's command line and the word appears in a dozen comments. The
second counted this check's own source as a reference, which it cannot be: a check that searches
the project for a name necessarily names it, in its own patterns and in the example it documents,
so it cleared every name it was asked about and reported nothing while the dead export sat in front
of it. A check that reports nothing looks exactly like good news.
