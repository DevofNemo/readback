# Whether the checks would notice

Every other document here answers whether this kit measures correctly. None of
them answers whether the checks would catch it if it stopped. A suite can pass
on a hundred and forty assertions and be blind to the line that decides a
verdict, and the only way to find out is to break that line on purpose and see
whether anything says so.

`node scripts/mutate.mjs` changes one operator or one literal in the measuring
code, re-runs the measurement, and reports what nothing noticed. It works in a
copy of the repository rather than in the repository itself, because the first
version mutated the tree in place, and a test being written at the time
reported a function throwing on every input, which was the mutation and not the
function.

A mutation is caught in one of three ways, tried in order so that the cheap
check runs first:

| stage | what it is | cost |
| --- | --- | --- |
| the result hash | the whole corpus re-measured, hashed cell by cell | about eight seconds |
| the module's own test file | `test/<module>.test.mjs`, when there is one | about one second |
| the full suite | everything in `test/` | about nineteen seconds |

A mutation that gets past all three is reported as a path and a line. It is not
reported as a score, and the script exits 0 whatever it finds: a gate at zero
survivors would be met by deleting mutation operators, which is the one change
that improves the number without improving anything else.

## src/verdict.mjs

This is the file that decides what a verdict is, so it was measured first.

| run | sites | caught by hash | caught by suite | not noticed |
| --- | --- | --- | --- | --- |
| First | 62 | 23 | 21 | 15 |
| After removing two terms that could not decide a condition | 60 | 24 | 23 | 11 |
| After `test/verdict.test.mjs` | 58 | 24 | 34 | 0 |

Two mutations in each run do not parse, and are set aside rather than counted
as caught: counting them would flatter the result.

The first run is the useful one to read. Twenty-three of its mutations changed
an answer and the hash said so immediately, which is the engine working as
intended. The fifteen that survived divided into two kinds, and only one kind
was a missing test.

Four were not changes at all. `sameValue` opened its structure branch with
`Array.isArray(a) || Array.isArray(b) || typeof a === 'object' || ...`, and
arrays are objects, and null has already returned a line above, so neither
`Array.isArray` call could ever decide that condition. Inverting a term that
cannot change the result is not a change, and the tool was right to report it:
a condition carrying terms that cannot fail is a condition nobody can reason
about. They were removed, and the result hash did not move.

The other eleven were branches no test entered. Every optional chain in `grade`
guards against a malformed reply, and a run only reaches the paths the corpus
contains: the corpus contains well-formed replies about real values. So an
adapter returning `null`, or a bare string, would have thrown inside the
measurement and taken the run down with it, rather than being reported as this
kit's own fault, which is what it is. The same held for a shape missing the
fields it grades by, for a thrown value that is not an `Error`, for a `BigInt`
nested in an answer rather than standing on its own, and for an object compared
against the literal text a careless stringify produces.

Writing those tests turned up a real defect rather than a hypothetical one. The
guard that refuses to grade a shape with an empty list of compared keys sat
after two places that already walk that list, so it was unreachable for exactly
the case it was written for, and such a shape threw instead of being reported.
It runs first now.

## How to repeat it

    node scripts/mutate.mjs                      the measuring core
    node scripts/mutate.mjs src/verdict.mjs      one file
    node scripts/mutate.mjs --quick              the hash stage only, no suite
    node scripts/mutate.mjs --limit 20           stop after twenty mutations

The copy it works in is removed when it exits. The repository is compared
against what it held at the start, and the script fails rather than reports if
anything in it changed.
