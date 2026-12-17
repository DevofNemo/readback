// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
package main

import (
	"encoding/json"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// analyseFixture runs the checks over one file in testdata and returns a
// report shaped the way main builds one.
func analyseFixture(t *testing.T, name string) report {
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
	return report{
		Tool:     "readback-lint",
		Checks:   Checks,
		Scanned:  1,
		Findings: Analyse(fset, file, path),
	}
}

// The log has to parse as JSON and carry the parts code scanning looks for. A
// SARIF file that is almost right is rejected whole, with one line of error
// from a service that is not in front of you, so it is worth testing here.
func TestSARIFIsWellFormed(t *testing.T) {
	rep := analyseFixture(t, "participants_bad.go")
	if len(rep.Findings) == 0 {
		t.Fatal("the fixture produced no findings, so there is nothing to render")
	}

	raw, err := json.Marshal(toSARIF(rep))
	if err != nil {
		t.Fatalf("marshalling: %v", err)
	}
	var back map[string]any
	if err := json.Unmarshal(raw, &back); err != nil {
		t.Fatalf("the log does not parse: %v", err)
	}
	if back["version"] != "2.1.0" {
		t.Errorf("version is %v, want 2.1.0", back["version"])
	}

	log := toSARIF(rep)
	if len(log.Runs) != 1 {
		t.Fatalf("runs = %d, want 1", len(log.Runs))
	}
	run := log.Runs[0]
	if run.Tool.Driver.Name != "readback-lint" {
		t.Errorf("driver name is %q", run.Tool.Driver.Name)
	}
	if len(run.Tool.Driver.Rules) != len(Checks) {
		t.Errorf("rules = %d, want one per check (%d)", len(run.Tool.Driver.Rules), len(Checks))
	}
	if len(run.Results) != len(rep.Findings) {
		t.Errorf("results = %d, findings = %d", len(run.Results), len(rep.Findings))
	}
}

// Every result has to point at a rule that is actually in the driver, by both
// id and index. A ruleIndex that is off by one attributes a finding to the
// wrong check, which is worse than not reporting it.
func TestEveryResultPointsAtItsRule(t *testing.T) {
	rep := analyseFixture(t, "participants_bad.go")
	run := toSARIF(rep).Runs[0]

	for i, res := range run.Results {
		if res.RuleIndex < 0 || res.RuleIndex >= len(run.Tool.Driver.Rules) {
			t.Fatalf("result %d has ruleIndex %d, outside the rule list", i, res.RuleIndex)
		}
		if got := run.Tool.Driver.Rules[res.RuleIndex].ID; got != res.RuleID {
			t.Errorf("result %d says %q but its index points at %q", i, res.RuleID, got)
		}
		if res.Level != "note" {
			t.Errorf("result %d is at level %q; findings are questions, not defects, "+
				"and are reported as notes", i, res.Level)
		}
		loc := res.Locations[0].PhysicalLocation
		if loc.Region.StartLine < 1 {
			t.Errorf("result %d has no line", i)
		}
		if strings.HasPrefix(loc.ArtifactLocation.URI, "./") {
			t.Errorf("result %d keeps a leading ./ in %q", i, loc.ArtifactLocation.URI)
		}
		if res.PartialFingerprints["readbackCheckLine/v2"] == "" {
			t.Errorf("result %d carries no fingerprint, so code scanning will show it "+
				"again every time the line moves", i)
		}
	}
}

// The message a reviewer reads is the finding's own words followed by what it
// would take to be sure. The two must not run into one another.
func TestMessageDoesNotRunSentencesTogether(t *testing.T) {
	rep := analyseFixture(t, "participants_bad.go")
	run := toSARIF(rep).Runs[0]
	for i, res := range run.Results {
		text := res.Message.Text
		if !strings.Contains(text, " To be sure: ") {
			t.Fatalf("result %d does not carry what it would take to be sure", i)
		}
		before := text[:strings.Index(text, " To be sure: ")]
		last := before[len(before)-1]
		if last != '.' && last != '!' && last != '?' && last != ':' && last != ';' {
			t.Errorf("result %d runs two sentences together at %q", i, before[len(before)-20:])
		}
	}
}

// The fingerprint has to survive the line moving, which is the whole reason it
// is not built from the line number.
func TestFingerprintIgnoresTheLineNumber(t *testing.T) {
	a := Finding{Check: "unvalidated-field", File: "a.go", Line: 10, Snippet: "x.MustFoo()"}
	b := a
	b.Line = 4000
	if fingerprint(a, 0) != fingerprint(b, 0) {
		t.Error("the fingerprint changed when the line moved")
	}

	c := a
	c.File = "b.go"
	if fingerprint(a, 0) == fingerprint(c, 0) {
		t.Error("two files share a fingerprint")
	}
}

func TestRuleNameIsAnIdentifier(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"unvalidated-field", "UnvalidatedField"},
		{"uncapped-recursion", "UncappedRecursion"},
		{"participants-from-envelope", "ParticipantsFromEnvelope"},
	} {
		if got := ruleName(c.in); got != c.want {
			t.Errorf("ruleName(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

// Two findings alike in everything but their line must not share a
// fingerprint. Code scanning keys an alert on the rule and the fingerprint
// together, so a collision is an alert that is never shown.
//
// Against one real indexer this mattered: three functions in one file all read
// prevLedgerEntryState.Data.MustAccount(), and two reads of entries.Val.MustB()
// sat in another. Ten findings produced seven fingerprints, so three of them
// were invisible to anyone reading the alerts.
func TestFingerprintsAreUniqueAcrossAReport(t *testing.T) {
	rep := report{Findings: []Finding{
		{Check: "unvalidated-field", File: "a.go", Line: 10, Function: "readA", Snippet: "x.MustAccount()"},
		{Check: "unvalidated-field", File: "a.go", Line: 20, Function: "readB", Snippet: "x.MustAccount()"},
		{Check: "unvalidated-field", File: "a.go", Line: 30, Function: "readC", Snippet: "x.MustAccount()"},
		{Check: "unvalidated-field", File: "a.go", Line: 40, Function: "readC", Snippet: "x.MustAccount()"},
		{Check: "unvalidated-field", File: "b.go", Line: 10, Function: "readA", Snippet: "x.MustAccount()"},
	}}
	log := toSARIF(rep)
	seen := map[string]int{}
	for _, r := range log.Runs[0].Results {
		for _, fp := range r.PartialFingerprints {
			seen[fp]++
		}
	}
	if len(seen) != len(rep.Findings) {
		t.Fatalf("%d findings produced %d fingerprints; findings alike in function and snippet collided",
			len(rep.Findings), len(seen))
	}
}
