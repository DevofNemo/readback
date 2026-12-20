# What nothing here runs

Every defect found in this kit was found by running something and pushing it to an edge. Not one
was found by reading the code. That makes "what has never been run" the question worth being able
to answer, and until this page there was no answer to it.

The usual answer, test coverage, would have been misleading here. Most of this project is not
imported by the test suite at all: the checks are commands the release chain runs, the capture
scripts are commands a person runs, and a figure taken from the suite alone would have reported
them as absent rather than as covered or uncovered. So the measurement is taken over the chain.
`npm run cold` runs the whole of `npm run release` with V8's coverage collection switched on, every
process the chain starts writes its own profile, and `scripts/check-cold.mjs` merges them.

It has one blind spot of its own, stated here rather than left to be discovered: a process that
runs the project from a copy somewhere else, as the guard suite does, is dropped, because the
merge keeps only paths inside the repository. A figure that flatters the project is worth
suspecting; this one does the opposite, and the paragraph on `scripts/` below says by how much it
cannot say.

<!--cold-total-->

<!--cold-table-->

The three areas mean different things and should not be added together.

Cold code in `generate/` is dormant, not dead. Capturing a shape needs the network and rewrites the
fixtures, so those files ran when the corpus was built and have not run since. That is the largest
single blind spot in the project: if one of the shape builders is broken today, the next person to
add a shape finds out, and nobody before them.

Cold code in `scripts/` is mostly what a check does when it has something to complain about, and
that figure needs a caveat the measurement cannot give itself. Every check in the release chain is
also planted with the defect it exists to catch and shown to fail on it, 31 of them, so those
failure paths do run. They run inside a copy of the project in a temporary directory, which is how
the guard suite avoids leaving a planted defect behind, and this measurement drops every path
outside the repository. So the real figure for `scripts/` is lower than the one above, by an amount
this page cannot state. What it can say is which parts of a check the chain's own direct run never
reaches, and that the guard suite is the reason the gap is not as wide as it looks. The guards are
on [their own page](mutation.html).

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
