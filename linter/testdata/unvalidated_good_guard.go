// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Correct code where a guard clause establishes the arm.
//
// This is the other half of how real ingestion filters a mixed stream. A
// dispatch table switches on the type; a loop over ledger entry changes writes
// a guard instead, rejecting everything that is not the entry it handles and
// then calling a helper. The helper reads the arm with a Must accessor and
// names no type, exactly like the dispatch case, and is just as safe.
//
// The capitalisation here is not incidental. The accessor is MustTrustLine and
// the constant is LedgerEntryTypeTrustline, with the L capitalised in one and
// not the other, which is how the generated names actually are. An exact
// comparison walked past every trustline guard in a real indexer over that one
// letter, so the match is case-insensitive and this file is the fixture that
// says so.
package testdata

import (
	"github.com/stellar/go-stellar-sdk/ingest"
	"github.com/stellar/go-stellar-sdk/xdr"
)

type guardProcessor struct {
	seen []string
}

func (p *guardProcessor) process(changes []ingest.Change) {
	for _, change := range changes {
		if change.Type != xdr.LedgerEntryTypeTrustline {
			continue
		}
		p.handleTrustline(change)
	}
}

// Reached only for trustline changes, so the arm is established before this
// runs even though nothing here names a type.
func (p *guardProcessor) handleTrustline(change ingest.Change) {
	entry := change.Post
	if entry == nil {
		entry = change.Pre
	}
	line := entry.Data.MustTrustLine()
	p.seen = append(p.seen, line.AccountId.Address())
}

// The same shape with an early return rather than a continue, and on an
// accessor rather than a field.
func accountAddresses(changes []ingest.Change) []string {
	var out []string
	for _, change := range changes {
		out = append(out, oneAccount(change)...)
	}
	return out
}

func oneAccount(change ingest.Change) []string {
	if change.Type != xdr.LedgerEntryTypeAccount {
		return nil
	}
	if change.Post == nil {
		return nil
	}
	return []string{change.Post.Data.MustAccount().AccountId.Address()}
}
