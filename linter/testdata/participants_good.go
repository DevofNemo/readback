// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Builds it from whose balances actually moved.
package sample

import "github.com/stellar/go-stellar-sdk/xdr"

func participantsFromMeta(meta xdr.TransactionMeta) []string {
	var accounts []string
	for _, change := range meta.LedgerEntryChanges() {
		if entry, ok := change.GetCreated(); ok {
			accounts = append(accounts, entry.Data.Account.AccountId.Address())
		}
	}
	return accounts
}
