// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// readback-lint: the three ingestion mistakes, looked for in Go source.
//
// Usage:
//
//	readback-lint [--json] [--sarif] [--checks] <file-or-directory>...
//
// It reads Go source and nothing else. No build, no module resolution, no
// network, no dependency beyond the standard library, so it runs over a
// repository it has never seen and over code that does not compile.
//
// It exits 0 when it found nothing, 1 when it found something, and 2 when it
// could not read what it was given. A finding is not a defect: see checks.go
// for why, and read the two lines each finding carries before believing it.
//
// Built for a browser this file is left out, because there is no command line
// there and no files to walk. wasm.go is the entry point in its place, and the
// checks themselves are shared between the two without modification.

//go:build !js

package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

func main() {
	asJSON := flag.Bool("json", false, "write the report as JSON")
	asSARIF := flag.Bool("sarif", false, "write the report as SARIF 2.1.0, for code scanning")
	listChecks := flag.Bool("checks", false, "describe the checks and exit")
	record := flag.String("record", "", "also write the run's totals to this file, as JSON")
	flag.Parse()

	if *listChecks {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(Checks)
		return
	}

	paths := flag.Args()
	if len(paths) == 0 {
		fmt.Fprintln(os.Stderr, "readback-lint: name at least one file or directory")
		fmt.Fprintln(os.Stderr, "  readback-lint ./path/to/indexer")
		fmt.Fprintln(os.Stderr, "  readback-lint --checks      what it looks for, and what it cannot see")
		os.Exit(2)
	}

	var files []string
	// Paths that turned out to hold nothing this tool reads. A directory named
	// on the command line and found empty of Go files is not an error: a glob
	// that legitimately matches nothing is ordinary, and exiting non-zero for
	// it would make this tool useless in a loop. But it was silent, and the
	// report's own "scanned 0 files" is easy to read past, so a gate pointed at
	// a directory that has since been renamed or emptied passed with nothing
	// examined. Each such path is named now, on stderr, where a human reads it.
	var barren []string
	for _, p := range paths {
		info, err := os.Stat(p)
		if err != nil {
			fmt.Fprintf(os.Stderr, "readback-lint: %v\n", err)
			os.Exit(2)
		}
		before := len(files)
		if !info.IsDir() {
			files = append(files, p)
			continue
		}
		err = filepath.WalkDir(p, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				// Vendored and generated trees are somebody else's code, and
				// reporting them to the operator of this repository wastes the
				// only attention a linter ever gets.
				switch d.Name() {
				case "vendor", "node_modules", "testdata", ".git":
					return fs.SkipDir
				}
				return nil
			}
			// A link can lead out of the folder this was pointed at.
			if d.Type().IsRegular() && strings.HasSuffix(path, ".go") && !strings.HasSuffix(path, "_test.go") {
				files = append(files, path)
			}
			return nil
		})
		if err != nil {
			fmt.Fprintf(os.Stderr, "readback-lint: %v\n", err)
			os.Exit(2)
		}
		if len(files) == before {
			barren = append(barren, p)
		}
	}
	for _, p := range barren {
		fmt.Fprintf(os.Stderr, "readback-lint: %s holds no Go files this tool reads\n", p)
	}
	if len(barren) == len(paths) {
		fmt.Fprintln(os.Stderr,
			"readback-lint: nothing was scanned, so nothing below is evidence about any code")
	}
	sort.Strings(files)

	fset := token.NewFileSet()
	rep := report{
		Tool:   "readback-lint",
		Checks: Checks,
		Note: "A finding is a place where correctness depends on an assumption this tool " +
			"cannot see established. It is not a defect, and nothing here should be reported " +
			"to a maintainer as one without first reading the code and confirming it.",
		Findings: []Finding{},
	}

	for _, f := range files {
		src, err := os.ReadFile(f)
		if err != nil {
			rep.Skipped = append(rep.Skipped, fmt.Sprintf("%s: %v", f, err))
			continue
		}
		// Parsing alone, with no type information, is what lets this run over a
		// repository that does not build. A file that will not parse is
		// recorded rather than skipped in silence.
		parsed, err := parser.ParseFile(fset, f, src, parser.SkipObjectResolution)
		if err != nil {
			rep.Skipped = append(rep.Skipped, fmt.Sprintf("%s: %v", f, err))
			continue
		}
		var file *ast.File = parsed
		rep.Scanned++
		rep.Findings = append(rep.Findings, Analyse(fset, file, f)...)
	}

	// A record of what this run found, for the documents that quote it.
	//
	// Two of them, docs/linter.md and linter/MEASURED.md, carry a table of
	// what each run reported, and both sat at a figure two corrections out of
	// date while every other check passed. They are prose and stay prose; this
	// gives the test suite something measured to hold them against.
	if *record != "" {
		recordRun(*record, rep)
	}

	switch {
	case *asSARIF:
		writeSARIF(rep)
	case *asJSON:
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(rep)
	default:
		writeText(rep)
	}

	// Files were named and not one of them could be read. Exiting 0 there says
	// the scan was clean, and a gate in somebody's CI passes while nothing was
	// examined at all: the failure this tool exists to find in other people's
	// code, in this tool's own exit code. An empty directory is different and
	// stays 0, because there was nothing to scan rather than nothing scanned.
	if len(files) > 0 && rep.Scanned == 0 {
		fmt.Fprintf(os.Stderr,
			"\nreadback-lint: %d file%s named and none could be parsed, so nothing was checked\n",
			len(files), plural(len(files)))
		os.Exit(2)
	}

	if len(rep.Findings) > 0 {
		os.Exit(1)
	}
}

// recordRun writes the totals the documents quote, and nothing else: a count
// per check and the total, with no file names or line numbers, so that a
// document can be held to it without the record itself going stale every time
// a line moves.
func recordRun(file string, rep report) {
	byCheck := map[string]int{}
	for _, f := range rep.Findings {
		byCheck[f.Check]++
	}
	out, err := json.MarshalIndent(struct {
		MeasuredAt string         `json:"measured_at"`
		Scanned    int            `json:"files_scanned"`
		Findings   int            `json:"findings"`
		ByCheck    map[string]int `json:"by_check"`
	}{
		MeasuredAt: time.Now().UTC().Format(time.RFC3339),
		Scanned:    rep.Scanned,
		Findings:   len(rep.Findings),
		ByCheck:    byCheck,
	}, "", "  ")
	if err != nil {
		fmt.Fprintf(os.Stderr, "recording the run: %v\n", err)
		return
	}
	if err := os.WriteFile(file, append(out, '\n'), 0o644); err != nil {
		fmt.Fprintf(os.Stderr, "recording the run: %v\n", err)
	}
}

func writeText(rep report) {
	fmt.Printf("scanned %d file%s\n", rep.Scanned, plural(rep.Scanned))
	byCheck := map[string][]Finding{}
	for _, f := range rep.Findings {
		byCheck[f.Check] = append(byCheck[f.Check], f)
	}
	for _, c := range rep.Checks {
		hits := byCheck[c.ID]
		fmt.Printf("\n%s  (%s confidence)  %d finding%s\n",
			c.ID, c.Confidence, len(hits), plural(len(hits)))
		fmt.Printf("  the rfp calls this: %s\n", c.Named)
		for _, f := range hits {
			fmt.Printf("\n  %s:%d  in %s\n", f.File, f.Line, f.Function)
			fmt.Printf("    %s\n", f.Snippet)
			fmt.Printf("    %s\n", wrap(f.Says, "    "))
			fmt.Printf("    to be sure: %s\n", wrap(f.ToBeSure, "    "))
		}
	}
	if len(rep.Skipped) > 0 {
		fmt.Printf("\n%d file%s could not be parsed:\n", len(rep.Skipped), plural(len(rep.Skipped)))
		for _, s := range rep.Skipped {
			fmt.Printf("  %s\n", s)
		}
	}
	fmt.Printf("\n%s\n", wrap(rep.Note, ""))
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

// wrap keeps the output readable in a terminal without pulling in a dependency
// to do it.
func wrap(text, indent string) string {
	const width = 76
	words := strings.Fields(text)
	var lines []string
	line := ""
	for _, w := range words {
		if line != "" && len(line)+1+len(w) > width {
			lines = append(lines, line)
			line = w
			continue
		}
		if line == "" {
			line = w
		} else {
			line += " " + w
		}
	}
	if line != "" {
		lines = append(lines, line)
	}
	return strings.Join(lines, "\n"+indent)
}
