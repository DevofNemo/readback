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
)

type report struct {
	Tool     string      `json:"tool"`
	Checks   []CheckInfo `json:"checks"`
	Scanned  int         `json:"files_scanned"`
	Skipped  []string    `json:"files_skipped,omitempty"`
	Findings []Finding   `json:"findings"`
	Note     string      `json:"note"`
}

func main() {
	asJSON := flag.Bool("json", false, "write the report as JSON")
	asSARIF := flag.Bool("sarif", false, "write the report as SARIF 2.1.0, for code scanning")
	listChecks := flag.Bool("checks", false, "describe the checks and exit")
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
	for _, p := range paths {
		info, err := os.Stat(p)
		if err != nil {
			fmt.Fprintf(os.Stderr, "readback-lint: %v\n", err)
			os.Exit(2)
		}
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
			if strings.HasSuffix(path, ".go") && !strings.HasSuffix(path, "_test.go") {
				files = append(files, path)
			}
			return nil
		})
		if err != nil {
			fmt.Fprintf(os.Stderr, "readback-lint: %v\n", err)
			os.Exit(2)
		}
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

	if len(rep.Findings) > 0 {
		os.Exit(1)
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
