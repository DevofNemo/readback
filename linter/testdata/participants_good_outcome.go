// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Modelled on the shape of a real indexer's code, which was corrected upstream
// before this linter ever saw it. A program that distinguishes a failed
// transaction from a successful one has engaged with the exact question, since
// the mistake is attributing accounts the envelope names whatever the outcome.
package sample

import "github.com/stellar/go-stellar-sdk/xdr"

func operationParticipants(op operationWrapper) []string {
	// A failed transaction changes no state beyond its fee, so payment
	// destinations and signer keys in the envelope are unverified input.
	if !op.Transaction.Successful() {
		return []string{op.Transaction.Envelope.SourceAccount().Address()}
	}
	return attributeFromChanges(op)
}

func allOperationParticipants(tx xdr.TransactionEnvelope) map[int][]string {
	// Enumerates the operations and hands each to the function that decides,
	// which is where the envelope is read legitimately: you cannot know which
	// operations a transaction holds without reading it.
	out := map[int][]string{}
	for i, op := range tx.Operations() {
		out[i] = operationParticipants(wrap(op))
	}
	return out
}
