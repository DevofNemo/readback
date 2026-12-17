// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The mistake that caller-following must not hide.
//
// There is a dispatch table, and every helper is reached from exactly one
// branch, so a check that suppressed a finding merely because a caller switched
// on a type would go quiet here. But the branch and the read disagree: the
// Payment branch calls a helper that reads the CreateAccount arm, and the
// CreateAccount branch calls one that reads Payment. Both panic on the first
// transaction of that kind the indexer ever sees.
//
// This is not a contrived case. Swapping two lines in a dispatch table is one of
// the easiest mistakes to make in ingestion code and one of the hardest to see
// on review, because each line reads correctly on its own.
package testdata

import "github.com/stellar/go-stellar-sdk/xdr"

type mismatchOp struct {
	Operation xdr.Operation
}

func (o mismatchOp) OperationType() xdr.OperationType {
	return o.Operation.Body.Type
}

type mismatchWrapper struct {
	operation mismatchOp
	seen      []string
}

func (w *mismatchWrapper) dispatch() {
	switch w.operation.OperationType() {
	case xdr.OperationTypeCreateAccount:
		w.readsPayment()
	case xdr.OperationTypePayment:
		w.readsCreateAccount()
	}
}

func (w *mismatchWrapper) readsPayment() {
	op := w.operation.Operation.Body.MustPaymentOp()
	w.seen = append(w.seen, op.Destination.Address())
}

func (w *mismatchWrapper) readsCreateAccount() {
	op := w.operation.Operation.Body.MustCreateAccountOp()
	w.seen = append(w.seen, op.Destination.Address())
}
