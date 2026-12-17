// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The same read, with the discriminant established first.
package sample

import "github.com/stellar/go-stellar-sdk/xdr"

func creditPaymentChecked(op xdr.Operation) (string, int64, bool) {
	switch op.Body.Type {
	case xdr.OperationTypePayment:
		p := op.Body.MustPaymentOp()
		return p.Destination.Address(), int64(p.Amount), true
	default:
		return "", 0, false
	}
}
