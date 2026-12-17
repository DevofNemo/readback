// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Builds the participant list from who was asked to take part.
package sample

import "github.com/stellar/go-stellar-sdk/xdr"

func participantsOf(tx xdr.TransactionEnvelope) []string {
	var accounts []string
	accounts = append(accounts, tx.SourceAccount().Address())
	for _, op := range tx.Operations() {
		if op.SourceAccount != nil {
			accounts = append(accounts, op.SourceAccount.Address())
		}
	}
	return accounts
}
