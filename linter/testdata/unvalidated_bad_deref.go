package testdata

import "github.com/stellar/go-stellar-sdk/xdr"

// Dereferences an optional field with no nil test anywhere.
func readMuxed(op xdr.Operation) string {
	src := *op.SourceAccount
	return src.Address()
}
