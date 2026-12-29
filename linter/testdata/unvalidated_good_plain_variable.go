// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Correct code whose union is a plain variable, tested in each way real
// ingestion code tests one, and a package call that only looks like a read.
package testdata

import "github.com/stellar/go-stellar-sdk/xdr"

func testedValue(v xdr.ScVal) int64 {
	if v.Type != xdr.ScValTypeScvI64 {
		return 0
	}
	return int64(v.MustI64())
}

func testedResult(r xdr.OperationResult) *xdr.OperationResultTr {
	if r.Code != xdr.OperationResultCodeOpInner {
		return nil
	}
	tr := r.MustTr()
	return &tr
}

func convertedTag(memo xdr.Memo) string {
	switch xdr.MemoType(memo.Type) {
	case xdr.MemoTypeMemoText:
		return memo.MustText()
	}
	return ""
}

func readsTheTag(key xdr.LedgerKeyView) bool {
	return key.MustType() == xdr.LedgerEntryTypeTtl
}

func constructor() xdr.Asset { return xdr.MustNewNativeAsset() }
