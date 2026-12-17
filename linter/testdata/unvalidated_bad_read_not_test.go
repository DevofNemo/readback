// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
package testdata

import (
	"fmt"

	"github.com/stellar/go-stellar-sdk/ingest"
	"github.com/stellar/go-stellar-sdk/xdr"
)

// Prints the discriminant, then reads an arm without testing it.
func printsThenReads(change ingest.Change) string {
	fmt.Println(change.Type)
	return change.Post.Data.MustAccount().AccountId.Address()
}

// Switches on an unrelated sibling field, then reads an arm.
func switchesSibling(change ingest.Change) string {
	switch change.Post.LastModifiedLedgerSeq {
	case 0:
	}
	return change.Post.Data.MustAccount().AccountId.Address()
}
