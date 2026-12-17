// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// A guard whose constant merely contains, or ends with, the arm name.
//
// The shape of unvalidated_bad_guard_mismatch.go, with the one difference
// that used to decide everything: the guard is on LedgerEntryTypeContractData
// and the helper reads the Data arm. "ledgerentrytypecontractdata" contains
// "data" and also ends with it, so neither a substring nor a suffix
// comparison sees that these are different arms, and the finding went silent.
//
// docs/linter.md promises that a guard on one type protecting a read of
// another is still reported. The two fixtures that existed for that promise
// chose arm pairs where neither name sits inside the other, so they passed
// while this went unreported. It is here so that a future loosening of the
// comparison fails a test rather than going quiet on a real defect.
package testdata

import (
	"github.com/stellar/go-stellar-sdk/ingest"
	"github.com/stellar/go-stellar-sdk/xdr"
)

func contractDataGuard(changes []ingest.Change) []string {
	var out []string
	for _, change := range changes {
		if change.Type != xdr.LedgerEntryTypeContractData {
			continue
		}
		out = append(out, readsPlainData(change)...)
	}
	return out
}

func readsPlainData(change ingest.Change) []string {
	if change.Post == nil {
		return nil
	}
	d := change.Post.Data.MustData()
	return []string{string(d.Name)}
}
