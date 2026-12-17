// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The same checks, in a browser, over code that never leaves it.
//
// A linter is only run by somebody who has already decided to install it, and
// deciding to install something in order to find out whether it is worth
// installing is a circle most people do not walk round. This is the way out of
// it: drop a Go file on a page and read the findings, with the file staying on
// your machine. There is no upload and no service, because there is nothing
// here but a parser compiled to WebAssembly.
//
// Everything it reports comes from checks.go, unchanged. The browser build
// differs from the command line one in what it is given, a string instead of a
// directory to walk, and in nothing else, and the page's claim to that effect
// is checked on every build by comparing what this produces with what the
// command line produces over the same files.

//go:build js && wasm

package main

import (
	"encoding/json"
	"go/parser"
	"go/token"
	"syscall/js"
)

// lint takes a file's name and its contents and gives back the report as JSON.
// A file that will not parse is reported as that rather than as no findings,
// because silence is how a linter tells you something is fine.
func lint(this js.Value, args []js.Value) any {
	if len(args) < 2 {
		return fail("readback-lint: give it a name and some source")
	}
	name := args[0].String()
	src := args[1].String()
	if name == "" {
		name = "pasted.go"
	}

	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, name, src, parser.SkipObjectResolution)
	if err != nil {
		return fail(err.Error())
	}

	// Analyse hands back a nil slice when it finds nothing, and a nil slice
	// marshals as null rather than as an empty list. A page that reads the
	// field would then fail on the files that are fine, which is the worst
	// possible set of files to fail on.
	found := Analyse(fset, file, name)
	if found == nil {
		found = []Finding{}
	}

	rep := report{
		Tool:    "readback-lint",
		Checks:  Checks,
		Scanned: 1,
		Note: "A finding is a place where correctness depends on an assumption this tool " +
			"cannot see established. It is not a defect, and nothing here should be reported " +
			"to a maintainer as one without first reading the code and confirming it.",
		Findings: found,
	}
	out, err := json.Marshal(rep)
	if err != nil {
		return fail(err.Error())
	}
	return string(out)
}

func fail(message string) any {
	out, _ := json.Marshal(map[string]any{"error": message})
	return string(out)
}

// describe hands the page the checks themselves, so that what a check looks
// for and what it cannot see are read from the same place the findings are.
func describe(this js.Value, args []js.Value) any {
	out, _ := json.Marshal(Checks)
	return string(out)
}

func main() {
	js.Global().Set("readbackLint", js.FuncOf(lint))
	js.Global().Set("readbackChecks", js.FuncOf(describe))
	js.Global().Set("readbackLintReady", js.ValueOf(true))
	// The runtime exits when main returns, taking the exported functions with
	// it, so it waits here instead.
	select {}
}
