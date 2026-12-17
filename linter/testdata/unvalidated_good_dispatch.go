// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Correct code where the arm is established by the caller, not by the function
// doing the read.
//
// This is how ingestion code is actually written: a dispatch table on the
// operation type, with one small helper per arm. The helper never names a type,
// so a check that reads one function at a time reports every one of them. On a
// real indexer that pattern was most of what this check reported, which is the
// same as reporting nothing, because an operator learns to skip the whole list.
//
// Both spellings of the discriminant appear here on purpose. The effects
// dispatcher reads operation.OperationType(), an accessor, while entry handling
// reads change.Type, a field, and an earlier version of the caller-following
// pass matched only the field and so suppressed nothing at all.
package testdata

import "github.com/stellar/go-stellar-sdk/xdr"

type dispatchOp struct {
	Operation xdr.Operation
}

func (o dispatchOp) OperationType() xdr.OperationType {
	return o.Operation.Body.Type
}

type dispatchWrapper struct {
	operation dispatchOp
	seen      []string
}

func (w *dispatchWrapper) dispatch() {
	switch w.operation.OperationType() {
	case xdr.OperationTypeCreateAccount:
		w.addAccountCreated()
	case xdr.OperationTypePayment:
		w.addPayment()
	}
}

// Reached only from the CreateAccount branch above, so the arm is established
// before this runs.
func (w *dispatchWrapper) addAccountCreated() {
	op := w.operation.Operation.Body.MustCreateAccountOp()
	w.seen = append(w.seen, op.Destination.Address())
}

// Likewise for Payment.
func (w *dispatchWrapper) addPayment() {
	op := w.operation.Operation.Body.MustPaymentOp()
	w.seen = append(w.seen, op.Destination.Address())
}

// The other spelling: the arm is established by the branch this read is already
// standing in, with the switch testing a parameter rather than the subject's own
// Type field.
func previousAccountState(changes []xdr.LedgerEntryChange, want xdr.LedgerEntryType) []string {
	var out []string
	for _, change := range changes {
		entry, ok := change.GetState()
		if !ok || entry.Data.Type != want {
			continue
		}
		//exhaustive:ignore
		switch want {
		case xdr.LedgerEntryTypeAccount:
			out = append(out, entry.Data.MustAccount().AccountId.Address())
		case xdr.LedgerEntryTypeTrustline:
			out = append(out, entry.Data.MustTrustLine().AccountId.Address())
		}
	}
	return out
}
