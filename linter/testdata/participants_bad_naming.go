// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
package testdata

import "github.com/stellar/go-stellar-sdk/xdr"

type Out struct{ Participants []string }

// Derives participants from the envelope; stores them in a Participants field.
func GetParticipantsA(tx xdr.TransactionEnvelope, out *Out) {
	for _, op := range tx.Operations() {
		out.Participants = append(out.Participants, op.SourceAccount.Address())
	}
}

// Takes a meta parameter it never reads.
func GetParticipantsB(tx xdr.TransactionEnvelope, lcm xdr.LedgerCloseMeta) []string {
	var out []string
	for _, op := range tx.Operations() {
		out = append(out, op.SourceAccount.Address())
	}
	return out
}

// Speaks of participants only in its result.
func collect(tx xdr.TransactionEnvelope) (participants []string) {
	for _, op := range tx.Operations() {
		participants = append(participants, op.SourceAccount.Address())
	}
	return
}
