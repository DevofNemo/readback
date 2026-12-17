// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// A guard that protects the wrong arm.
//
// The shape is the one the check learned to trust: a loop over mixed ledger
// entry changes, a guard rejecting everything that is not one type, and a
// helper reading an arm with a Must accessor. But the guard names Account and
// the helper reads TrustLine, so every account entry that reaches it panics.
//
// A check that went quiet merely because a guard existed would miss this. The
// guard has to name the arm being read, and this file is here so that a future
// loosening of that rule fails a test rather than going silent on a real
// defect.
package testdata

import (
	"github.com/stellar/go-stellar-sdk/ingest"
	"github.com/stellar/go-stellar-sdk/xdr"
)

func mismatchedGuard(changes []ingest.Change) []string {
	var out []string
	for _, change := range changes {
		if change.Type != xdr.LedgerEntryTypeAccount {
			continue
		}
		out = append(out, readsTheOtherArm(change)...)
	}
	return out
}

func readsTheOtherArm(change ingest.Change) []string {
	if change.Post == nil {
		return nil
	}
	line := change.Post.Data.MustTrustLine()
	return []string{line.AccountId.Address()}
}
