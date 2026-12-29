// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Each check has to fire on the mistake and stay quiet on the correct version
// of the same code. The pairs in testdata differ only in the thing being
// checked, so a check that passes both tests is distinguishing the mistake
// rather than recognising the subject matter.
package main

import (
	"errors"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func analyse(t *testing.T, name string) []Finding {
	t.Helper()
	path := filepath.Join("testdata", name)
	src, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, path, src, parser.SkipObjectResolution)
	if err != nil {
		t.Fatalf("parsing %s: %v", path, err)
	}
	return Analyse(fset, file, path)
}

func countOf(findings []Finding, check string) int {
	n := 0
	for _, f := range findings {
		if f.Check == check {
			n++
		}
	}
	return n
}

func TestEachCheckFiresOnItsMistake(t *testing.T) {
	cases := []struct {
		file  string
		check string
	}{
		{"unvalidated_bad.go", "unvalidated-field"},
		{"recursion_bad.go", "uncapped-recursion"},
		{"participants_bad.go", "participants-from-envelope"},
		// The check follows a call site to see whether a caller established the
		// arm, which is what keeps it quiet on an ordinary dispatch table. This
		// file has a dispatch table whose branches and reads are swapped, so
		// every helper panics on the first transaction of its kind. If
		// following the caller ever starts suppressing on the shape of the
		// dispatch rather than on the arm it names, this is the case that
		// catches it.
		{"unvalidated_bad_mismatch.go", "unvalidated-field"},
		// The guard-clause version of the same mistake: the guard names one
		// arm and the helper reads another, so every entry that passes the
		// guard panics.
		{"unvalidated_bad_guard_mismatch.go", "unvalidated-field"},
		// The guard constant contains, and ends with, the arm being read:
		// LedgerEntryTypeContractData against the Data arm. Both a substring and
		// a suffix comparison treat those as the same arm and go silent, and the
		// two fixtures above chose pairs where neither name sits inside the
		// other, so they passed under both. Without this entry the fixture
		// existed and nothing read it.
		{"unvalidated_bad_substring_guard.go", "unvalidated-field"},
		// A pointer field dereferenced with no nil test. Checks[0] has published
		// this since the first release and Analyse never implemented it: the
		// dereferences and the nil tests were both collected and neither was
		// read. Half the rule the RFP names first was a sentence in the JSON.
		{"unvalidated_bad_deref.go", "unvalidated-field"},
		// Reading a discriminant, or assigning to it, or switching on a sibling
		// field, all used to count as testing it, so a print statement above an
		// unguarded read silenced the finding.
		{"unvalidated_bad_read_not_test.go", "unvalidated-field"},
		// Recursion whose only comparisons are a loop index and a look at the
		// data. Any comparison at all used to count as a bound, so the ordinary
		// way to walk an ScVec turned this check off.
		{"recursion_bad_comparison.go", "uncapped-recursion"},
		// Participants derived from the envelope, written three ways real code
		// writes it: into a Participants field, with an unread meta parameter,
		// and named only in the result. All three were silent.
		{"participants_bad_naming.go", "participants-from-envelope"},
		{"unvalidated_bad_plain_variable.go", "unvalidated-field"},
	}
	for _, c := range cases {
		got := countOf(analyse(t, c.file), c.check)
		if got == 0 {
			t.Errorf("%s: %s did not fire", c.file, c.check)
		}
	}
}

func TestEachCheckStaysQuietOnCorrectCode(t *testing.T) {
	cases := []struct {
		file  string
		check string
	}{
		{"unvalidated_good.go", "unvalidated-field"},
		{"recursion_good.go", "uncapped-recursion"},
		{"participants_good.go", "participants-from-envelope"},
		// Added after the check fired on a real indexer's corrected code. Two
		// functions here: one that tests the outcome before attributing, and one
		// that only enumerates and delegates. Neither is the mistake.
		{"participants_good_outcome.go", "participants-from-envelope"},
		// Correct code in the shape real ingestion is written in: a dispatch
		// table with one helper per arm, and a lookup whose switch tests a
		// parameter. Before the check followed call sites, this pattern was
		// most of what it reported on a real indexer.
		{"unvalidated_good_dispatch.go", "unvalidated-field"},
		// A guard clause rather than a dispatch case, which is how a loop over
		// mixed ledger entries filters. Also the fixture for the
		// case-insensitive arm match: MustTrustLine against
		// LedgerEntryTypeTrustline.
		{"unvalidated_good_guard.go", "unvalidated-field"},
		// A Must... helper that is not an XDR arm accessor at all: it takes an
		// argument, which no arm accessor does. These were reported with a
		// message asserting a union and a discriminant that do not exist in the
		// code it pointed at.
		{"unvalidated_good_not_xdr.go", "unvalidated-field"},
		// A guard on a plain variable, and a package call beside one.
		{"unvalidated_good_plain_variable.go", "unvalidated-field"},
	}
	for _, c := range cases {
		if got := countOf(analyse(t, c.file), c.check); got != 0 {
			t.Errorf("%s: %s fired %d time(s) on correct code", c.file, c.check, got)
		}
	}
}

// Every way of declaring a variable, because each is found by its own case in
// the scan and one of them going quiet would leave the others to pass.
func TestAReadThroughAnyPlainVariableIsReported(t *testing.T) {
	seen := map[string]bool{}
	for _, f := range analyse(t, "unvalidated_bad_plain_variable.go") {
		seen[f.Function] = true
	}
	for _, fn := range []string{"parameter", "receiver", "local", "declared", "ranged",
		"closure", "packageVar", "shadowed"} {
		if !seen[fn] {
			t.Errorf("a read through a plain variable went unreported in %s", fn)
		}
	}
}

func TestNoCheckFiresOnAnotherCheckSubject(t *testing.T) {
	// A linter whose checks bleed into each other reports the same code three
	// times and teaches its operator to ignore all three.
	pairs := map[string]string{
		"unvalidated_bad.go":  "unvalidated-field",
		"recursion_bad.go":    "uncapped-recursion",
		"participants_bad.go": "participants-from-envelope",
	}
	for file, own := range pairs {
		for _, c := range Checks {
			if c.ID == own {
				continue
			}
			if got := countOf(analyse(t, file), c.ID); got != 0 {
				t.Errorf("%s: %s fired %d time(s), which belongs to %s", file, c.ID, got, own)
			}
		}
	}
}

func TestEveryFindingSaysHowToBeSure(t *testing.T) {
	// A finding without that line is an accusation, which this tool does not
	// make.
	for _, file := range []string{"unvalidated_bad.go", "recursion_bad.go", "participants_bad.go"} {
		for _, f := range analyse(t, file) {
			if f.Says == "" {
				t.Errorf("%s: a finding in %s says nothing", file, f.Function)
			}
			if f.ToBeSure == "" {
				t.Errorf("%s: a finding in %s does not say how to be sure", file, f.Function)
			}
			if f.Confidence == "" {
				t.Errorf("%s: a finding in %s states no confidence", file, f.Function)
			}
			if f.Line == 0 {
				t.Errorf("%s: a finding in %s points at no line", file, f.Function)
			}
		}
	}
}

func TestEveryCheckIsDescribedIncludingWhatItMisses(t *testing.T) {
	// The limits are published with the checks, because a check whose blind
	// spots are undocumented invites exactly the trust it cannot carry.
	if len(Checks) != 3 {
		t.Fatalf("the rfp names three mistakes, this tool describes %d", len(Checks))
	}
	for _, c := range Checks {
		if c.Named == "" || c.Detects == "" || c.Misses == "" {
			t.Errorf("%s is incompletely described", c.ID)
		}
	}
}

// A scan where nothing could be parsed is not a clean scan.
//
// The exit code was 0 whenever there were no findings, including the case
// where every file named had failed to parse. A gate in somebody's CI would
// pass while nothing had been examined, which is the failure this tool looks
// for in other people's code, sitting in this tool's own exit code.
//
// Run as a subprocess, because the behaviour under test is an exit code and
// os.Exit would take the test binary with it.
func TestNothingScannedIsNotACleanScan(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "readback-lint")
	build := exec.Command("go", "build", "-o", bin, ".")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("building the linter: %v\n%s", err, out)
	}

	dir := t.TempDir()
	notGo := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(notGo, []byte("this is not Go\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	broken := filepath.Join(dir, "broken.go")
	if err := os.WriteFile(broken, []byte("package ???\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	good := filepath.Join(dir, "good.go")
	if err := os.WriteFile(good, []byte("package p\n\nfunc F() {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	empty := t.TempDir()

	code := func(args ...string) int {
		cmd := exec.Command(bin, args...)
		out, err := cmd.CombinedOutput()
		if err == nil {
			return 0
		}
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return ee.ExitCode()
		}
		t.Fatalf("running the linter: %v\n%s", err, out)
		return -1
	}

	// A file that cannot be parsed, named on its own: nothing was checked.
	if got := code(notGo); got != 2 {
		t.Errorf("a named file that will not parse exited %d, want 2", got)
	}
	if got := code(broken); got != 2 {
		t.Errorf("a Go file that will not parse exited %d, want 2", got)
	}

	// A directory with no Go files in it: there was nothing to scan, which is
	// a different thing and stays clean.
	if got := code(empty); got != 0 {
		t.Errorf("an empty directory exited %d, want 0", got)
	}

	// One file parsed out of three is a scan that happened.
	if got := code(dir); got != 0 {
		t.Errorf("a directory with one parsable file exited %d, want 0", got)
	}
}

// A directory named on the command line and found to hold no Go files exits 0,
// which is right: a glob that legitimately matches nothing is ordinary, and
// failing on it would make this tool useless in a loop. It was also silent,
// and the report's own "scanned 0 files" is easy to read past, so a gate
// pointed at a directory since renamed or emptied passed with nothing
// examined. That is the failure this tool looks for in other people's code.
func TestAnEmptyDirectoryIsNamedRatherThanPassedOver(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "readback-lint")
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("building the linter: %v\n%s", err, out)
	}

	empty := t.TempDir()
	full := t.TempDir()
	if err := os.WriteFile(filepath.Join(full, "a.go"), []byte("package p\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	run := func(args ...string) (int, string) {
		cmd := exec.Command(bin, args...)
		out, err := cmd.CombinedOutput()
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			return exit.ExitCode(), string(out)
		}
		if err != nil {
			t.Fatalf("running the linter: %v\n%s", err, out)
		}
		return 0, string(out)
	}

	code, out := run(empty)
	if code != 0 {
		t.Errorf("an empty directory exited %d; a glob matching nothing is ordinary", code)
	}
	if !strings.Contains(out, "holds no Go files") {
		t.Errorf("an empty directory was passed over in silence:\n%s", out)
	}
	if !strings.Contains(out, "nothing was scanned") {
		t.Errorf("a run that scanned nothing did not say so:\n%s", out)
	}

	// One barren path beside one that held code is named, and the stronger
	// line is not printed, because something was scanned.
	code, out = run(empty, full)
	if code != 0 {
		t.Errorf("a mixed run exited %d", code)
	}
	if !strings.Contains(out, "holds no Go files") {
		t.Errorf("the barren path was not named in a mixed run:\n%s", out)
	}
	if strings.Contains(out, "nothing was scanned") {
		t.Errorf("a run that scanned a file claimed it scanned nothing:\n%s", out)
	}

	// And a directory that holds code says neither.
	if _, out := run(full); strings.Contains(out, "holds no Go files") {
		t.Errorf("a directory holding Go files was called barren:\n%s", out)
	}
}
