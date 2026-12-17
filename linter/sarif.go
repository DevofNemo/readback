// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The same findings, in the format code scanning reads.
//
// A linter that prints to a terminal is run once by whoever installed it. A
// linter that speaks SARIF appears on the pull request that introduced the
// line, next to the line, for everyone on the team, without anybody learning a
// new tool. That is the whole reason this file exists.
//
// Every finding is emitted at level "note" rather than "warning" or "error",
// and that is deliberate rather than timid. This tool cannot know that a
// program is wrong. It knows that correctness there rests on an assumption it
// cannot see established, which is a thing worth a second look and is not a
// defect. Shipping these as warnings would put a red mark on correct code in
// somebody else's repository, and a linter that does that gets switched off,
// after which it finds nothing at all. The help text on every rule says what
// the check cannot see, so a reader who meets one finding meets its limits at
// the same time.
//
// Paths are emitted exactly as they were given on the command line, so run it
// from the root of the repository being scanned and the locations will line up
// with the files code scanning knows about.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type sarifLog struct {
	Schema  string     `json:"$schema"`
	Version string     `json:"version"`
	Runs    []sarifRun `json:"runs"`
}

type sarifRun struct {
	Tool        sarifTool         `json:"tool"`
	Results     []sarifResult     `json:"results"`
	Invocations []sarifInvocation `json:"invocations"`
	ColumnKind  string            `json:"columnKind"`
}

type sarifTool struct {
	Driver sarifDriver `json:"driver"`
}

type sarifDriver struct {
	Name           string      `json:"name"`
	InformationURI string      `json:"informationUri"`
	Rules          []sarifRule `json:"rules"`
}

type sarifRule struct {
	ID               string           `json:"id"`
	Name             string           `json:"name"`
	ShortDescription sarifText        `json:"shortDescription"`
	FullDescription  sarifText        `json:"fullDescription"`
	Help             sarifText        `json:"help"`
	DefaultConfig    sarifConfig      `json:"defaultConfiguration"`
	Properties       sarifRuleProfile `json:"properties"`
}

type sarifRuleProfile struct {
	Confidence string   `json:"confidence"`
	Tags       []string `json:"tags"`
}

type sarifConfig struct {
	Level string `json:"level"`
}

type sarifText struct {
	Text string `json:"text"`
}

type sarifResult struct {
	RuleID              string            `json:"ruleId"`
	RuleIndex           int               `json:"ruleIndex"`
	Level               string            `json:"level"`
	Message             sarifText         `json:"message"`
	Locations           []sarifLocation   `json:"locations"`
	PartialFingerprints map[string]string `json:"partialFingerprints"`
}

type sarifLocation struct {
	PhysicalLocation sarifPhysical `json:"physicalLocation"`
}

type sarifPhysical struct {
	ArtifactLocation sarifArtifact `json:"artifactLocation"`
	Region           sarifRegion   `json:"region"`
}

type sarifArtifact struct {
	URI string `json:"uri"`
}

type sarifRegion struct {
	StartLine int        `json:"startLine"`
	Snippet   *sarifText `json:"snippet,omitempty"`
}

type sarifInvocation struct {
	ExecutionSuccessful bool `json:"executionSuccessful"`
}

// ruleName turns a check id into the identifier-shaped name SARIF asks a rule
// to carry alongside its id: unvalidated-field becomes UnvalidatedField.
func ruleName(id string) string {
	parts := strings.Split(id, "-")
	for i, p := range parts {
		if p == "" {
			continue
		}
		parts[i] = strings.ToUpper(p[:1]) + p[1:]
	}
	return strings.Join(parts, "")
}

// fingerprint lets code scanning recognise a finding it has already shown
// after the line it sits on has moved. It is built from the check, the file,
// the function and the finding's own words rather than from the line number,
// which is the only part of a finding that changes when something is inserted
// above it.
//
// The function is in it because the snippet alone is not unique. Against one
// real indexer, ten findings produced seven distinct fingerprints: three
// different functions in effects.go all read
// prevLedgerEntryState.Data.MustAccount() and shared one, and two reads of
// entries.Val.MustB() in sac_balances.go shared another. Code scanning keys an
// alert on the rule and the fingerprint together, so three of the ten
// collapsed into one alert and the other two were never shown at all.
//
// occurrence separates findings that are alike even in the function: the same
// accessor read twice in one body is two places to look, and the count is the
// order they were found in, which is stable for an unchanged file.
func fingerprint(f Finding, occurrence int) string {
	sum := sha256.Sum256([]byte(f.Check + "\x00" + f.File + "\x00" + f.Function +
		"\x00" + strings.Join(strings.Fields(f.Snippet), " ") +
		"\x00" + strconv.Itoa(occurrence)))
	return hex.EncodeToString(sum[:])[:16]
}

// sentence closes a finding's own words before another sentence is appended to
// them, so that the two do not run together in a reader that shows the message
// as one line.
func sentence(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return s
	}
	switch s[len(s)-1] {
	case '.', '!', '?', ':', ';':
		return s
	}
	return s + "."
}

// toSARIF renders a report as a SARIF 2.1.0 log.
func toSARIF(rep report) sarifLog {
	rules := make([]sarifRule, 0, len(rep.Checks))
	index := map[string]int{}
	for i, c := range rep.Checks {
		index[c.ID] = i
		rules = append(rules, sarifRule{
			ID:               c.ID,
			Name:             ruleName(c.ID),
			ShortDescription: sarifText{Text: c.Named},
			FullDescription:  sarifText{Text: c.Detects},
			Help: sarifText{Text: fmt.Sprintf(
				"%s\n\nWhat this check cannot see: %s\n\nA finding is a place where correctness "+
					"depends on an assumption this tool cannot see established. It is not a "+
					"defect, and it should not be reported to a maintainer as one without "+
					"reading the code first.",
				c.Detects, c.Misses)},
			DefaultConfig: sarifConfig{Level: "note"},
			Properties: sarifRuleProfile{
				Confidence: c.Confidence,
				Tags:       []string{"stellar", "ingestion", "correctness"},
			},
		})
	}

	results := make([]sarifResult, 0, len(rep.Findings))
	// How many findings alike in check, file, function and snippet have been
	// seen already, so that two of them do not share a fingerprint and
	// collapse into one alert.
	seen := map[string]int{}
	key := func(f Finding) string {
		return f.Check + "\x00" + f.File + "\x00" + f.Function + "\x00" +
			strings.Join(strings.Fields(f.Snippet), " ")
	}
	for _, f := range rep.Findings {
		snippet := strings.TrimSpace(f.Snippet)
		results = append(results, sarifResult{
			RuleID:    f.Check,
			RuleIndex: index[f.Check],
			Level:     "note",
			Message:   sarifText{Text: fmt.Sprintf("%s To be sure: %s", sentence(f.Says), f.ToBeSure)},
			Locations: []sarifLocation{{
				PhysicalLocation: sarifPhysical{
					ArtifactLocation: sarifArtifact{URI: sarifURI(f.File)},
					Region: sarifRegion{
						StartLine: f.Line,
						Snippet:   &sarifText{Text: snippet},
					},
				},
			}},
			PartialFingerprints: map[string]string{"readbackCheckLine/v2": fingerprint(f, seen[key(f)])},
		})
		seen[key(f)]++
	}

	return sarifLog{
		Schema:  "https://json.schemastore.org/sarif-2.1.0.json",
		Version: "2.1.0",
		Runs: []sarifRun{{
			Tool: sarifTool{Driver: sarifDriver{
				Name:           "readback-lint",
				InformationURI: "https://github.com/DevofNemo/readback",
				Rules:          rules,
			}},
			Results:     results,
			Invocations: []sarifInvocation{{ExecutionSuccessful: true}},
			ColumnKind:  "utf16CodeUnits",
		}},
	}
}

// sarifURI writes a path the way SARIF wants it: forward slashes, and no
// leading ./, which code scanning treats as part of the name.
func sarifURI(p string) string {
	u := filepath.ToSlash(p)
	return strings.TrimPrefix(u, "./")
}

func writeSARIF(rep report) {
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	_ = enc.Encode(toSARIF(rep))
}
