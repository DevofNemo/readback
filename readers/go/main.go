// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// A Readback subject written in Go.
//
// It reads one fixture on stdin and prints one reply on stdout, so the language
// boundary is a process boundary and the Go decoder is genuinely the thing
// being measured rather than a Node library pretending to be one.
//
// It covers the groups where the answer depends on how a language carries
// numbers: 64-bit amounts, a price held as two integers, a sum that overflows,
// and a 128-bit contract amount. For everything else it says so plainly rather
// than guessing.
package main

import (
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"strings"

	"github.com/stellar/go-stellar-sdk/strkey"
	"github.com/stellar/go-stellar-sdk/xdr"
)

type transaction struct {
	Hash     string `json:"hash"`
	Envelope string `json:"envelope"`
	Result   string `json:"result"`
	Meta     string `json:"meta"`
	FeeMeta  string `json:"fee_meta"`
}

type request struct {
	Shape        string        `json:"shape"`
	Transactions []transaction `json:"transactions"`
}

type reply struct {
	Value       map[string]any `json:"value,omitempty"`
	Absent      string         `json:"absent,omitempty"`
	Unsupported string         `json:"unsupported,omitempty"`
	// Whose gap it is: unsupported is the library's, unasked is this adapter's.
	Unasked string `json:"unasked,omitempty"`
}

// roundTrip decodes every stored blob and encodes it again, byte for byte.
//
// The Rust reader does the same thing behind the same flag, and the point of
// having both is that they are different implementations by different people.
// A corpus whose bytes survive one decoder proves that decoder self-consistent;
// a corpus whose bytes survive two independent ones is evidence about the bytes
// themselves.
//
// This is not the acceptance check that asks for agreement with stellar-core's
// own golden data. Two SDKs agreeing is weaker than an SDK agreeing with the
// implementation that produced the ledger, and the difference is recorded as a
// limit rather than blurred.
func roundTrip(req request) reply {
	checked := 0
	var failures []string

	for _, tx := range req.Transactions {
		blobs := []struct {
			name string
			b64  string
			into func() (any, error)
		}{
			{"envelope", tx.Envelope, func() (any, error) {
				var v xdr.TransactionEnvelope
				return &v, xdr.SafeUnmarshalBase64(tx.Envelope, &v)
			}},
			{"result", tx.Result, func() (any, error) {
				var v xdr.TransactionResult
				return &v, xdr.SafeUnmarshalBase64(tx.Result, &v)
			}},
			{"meta", tx.Meta, func() (any, error) {
				var v xdr.TransactionMeta
				return &v, xdr.SafeUnmarshalBase64(tx.Meta, &v)
			}},
			{"fee_meta", tx.FeeMeta, func() (any, error) {
				var v xdr.LedgerEntryChanges
				return &v, xdr.SafeUnmarshalBase64(tx.FeeMeta, &v)
			}},
		}

		for _, b := range blobs {
			if b.b64 == "" {
				continue
			}
			value, err := b.into()
			if err != nil {
				failures = append(failures, fmt.Sprintf("%s/%s: %v", tx.Hash, b.name, err))
				continue
			}
			again, err := xdr.MarshalBase64(value)
			if err != nil {
				failures = append(failures, fmt.Sprintf("%s/%s: re-encoding failed: %v", tx.Hash, b.name, err))
				continue
			}
			if again != b.b64 {
				failures = append(failures, fmt.Sprintf(
					"%s/%s: re-encoded to %d bytes of base64, not the %d it came from",
					tx.Hash, b.name, len(again), len(b.b64)))
				continue
			}
			checked++
		}
	}

	if len(failures) == 0 {
		return reply{Value: map[string]any{
			"round_trips":   true,
			"blobs_checked": checked,
		}}
	}
	return reply{Value: map[string]any{
		"round_trips":   false,
		"blobs_checked": checked,
		"failures":      failures,
	}}
}

func main() {
	// One flag, for the one other job this binary has: showing that the stored
	// bytes survive a second, independent decoder unchanged.
	round := false
	for _, a := range os.Args[1:] {
		if a == "--round-trip" {
			round = true
		}
	}

	var req request
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		emit(reply{Unsupported: fmt.Sprintf("could not read the request: %v", err)})
		return
	}
	defer func() {
		// A panic in a decoder is a crash, and the runner wants to hear about
		// it as a crash rather than as a silent nothing.
		if r := recover(); r != nil {
			fmt.Fprintf(os.Stderr, "panic: %v\n", r)
			os.Exit(2)
		}
	}()
	if round {
		emit(roundTrip(req))
		return
	}
	emit(answer(req))
}

func emit(r reply) {
	out, _ := json.Marshal(r)
	fmt.Println(string(out))
}

func envelope(t transaction) xdr.TransactionEnvelope {
	var env xdr.TransactionEnvelope
	if err := xdr.SafeUnmarshalBase64(t.Envelope, &env); err != nil {
		panic(fmt.Sprintf("envelope: %v", err))
	}
	return env
}

func result(t transaction) xdr.TransactionResult {
	var res xdr.TransactionResult
	if err := xdr.SafeUnmarshalBase64(t.Result, &res); err != nil {
		panic(fmt.Sprintf("result: %v", err))
	}
	return res
}

// firstOpResult looks through a fee bump, whose operation results sit in the
// inner result.
func firstOpResult(res xdr.TransactionResult) (xdr.OperationResultTr, bool) {
	rs, ok := res.OperationResults()
	if !ok || len(rs) == 0 {
		return xdr.OperationResultTr{}, false
	}
	return rs[0].GetTr()
}

// assetName spells an asset the way the ledger names it: native, or the code
// and the issuer that together make it a different asset from every other code
// that happens to be spelled the same.
func assetName(a xdr.Asset) string {
	if a.Type == xdr.AssetTypeAssetTypeNative {
		return "native"
	}
	// The code is a fixed-width array in the wire format, so a four-character
	// code inside a twelve-byte field comes back with eight NULs attached. Left
	// on, they travel into the answer and read as a disagreement with every
	// other reader, which would have been published as a defect in this one.
	code, issuer := strings.TrimRight(a.GetCode(), "\x00"), a.GetIssuer()
	return fmt.Sprintf("%s:%s", code, issuer)
}

// filled renders the claimed atoms of a fill. A pool is named by its L-strkey,
// the way the ledger names it, rather than by the hex of the same 32 bytes; the
// rendering is this adapter's, and the atoms are the reader's.
func filled(atoms []xdr.ClaimAtom) reply {
	fills := make([]string, 0, len(atoms))
	for _, atom := range atoms {
		var kind, who, sold, amount string
		switch atom.Type {
		case xdr.ClaimAtomTypeClaimAtomTypeOrderBook:
			a := atom.MustOrderBook()
			kind, who = "order_book", a.SellerId.Address()
			sold, amount = assetName(a.AssetSold), fmt.Sprintf("%d", int64(a.AmountSold))
		case xdr.ClaimAtomTypeClaimAtomTypeLiquidityPool:
			a := atom.MustLiquidityPool()
			encoded, err := strkey.Encode(strkey.VersionByteLiquidityPool, a.LiquidityPoolId[:])
			if err != nil {
				panic(fmt.Sprintf("pool id: %v", err))
			}
			kind, who = "liquidity_pool", encoded
			sold, amount = assetName(a.AssetSold), fmt.Sprintf("%d", int64(a.AmountSold))
		case xdr.ClaimAtomTypeClaimAtomTypeV0:
			a := atom.MustV0()
			kind = "v0"
			who = xdr.AccountId{Type: xdr.PublicKeyTypePublicKeyTypeEd25519, Ed25519: &a.SellerEd25519}.Address()
			sold, amount = assetName(a.AssetSold), fmt.Sprintf("%d", int64(a.AmountSold))
		default:
			return reply{Absent: fmt.Sprintf("a claimed atom has arm %v", atom.Type)}
		}
		fills = append(fills, fmt.Sprintf("%s:%s:%s:%s", kind, who, sold, amount))
	}
	return reply{Value: map[string]any{
		"fills":       fills,
		"trade_count": len(atoms),
	}}
}

func muxedID(m xdr.MuxedAccount) (string, bool) {
	if m.Type != xdr.CryptoKeyTypeKeyTypeMuxedEd25519 {
		return "", false
	}
	return fmt.Sprintf("%d", uint64(m.Med25519.Id)), true
}

func answer(req request) reply {
	txs := req.Transactions
	if len(txs) == 0 {
		return reply{Unsupported: "the request carries no transactions"}
	}

	switch req.Shape {

	case "A1":
		op := envelope(txs[0]).Operations()[0]
		id, ok := muxedID(op.Body.MustPaymentOp().Destination)
		if !ok {
			return reply{Absent: "the destination does not decode as a muxed account"}
		}
		return reply{Value: map[string]any{"subaccount_id": id}}

	case "A5":
		op := envelope(txs[0]).Operations()[0]
		id, ok := muxedID(op.Body.MustDestination())
		if !ok {
			return reply{Absent: "the merge destination does not decode as a muxed account"}
		}
		return reply{Value: map[string]any{"subaccount_id": id}}

	case "B1", "B2":
		op := envelope(txs[0]).Operations()[0]
		amount := op.Body.MustPaymentOp().Amount
		return reply{Value: map[string]any{"stroops": fmt.Sprintf("%d", int64(amount))}}

	case "B3":
		op := envelope(txs[0]).Operations()[0]
		price := op.Body.MustManageSellOfferOp().Price
		return reply{Value: map[string]any{
			"price_n": int32(price.N),
			"price_d": int32(price.D),
		}}

	case "B5":
		// Int64 is not wide enough for the sum, which is the point of the
		// shape. big.Int is the honest way to add them in Go.
		total := new(big.Int)
		for _, op := range envelope(txs[0]).Operations() {
			pay, ok := op.Body.GetPaymentOp()
			if !ok {
				return reply{Absent: "an operation in this transaction is not a payment"}
			}
			total.Add(total, big.NewInt(int64(pay.Amount)))
		}
		return reply{Value: map[string]any{"total_stroops": total.String()}}

	case "G3":
		op := envelope(txs[0]).Operations()[0]
		invoke, ok := op.Body.GetInvokeHostFunctionOp()
		if !ok {
			return reply{Absent: "this operation is not a host function invocation"}
		}
		call := invoke.HostFunction.MustInvokeContract()
		called := string(call.FunctionName)
		args := call.Args
		for _, arg := range args {
			parts, ok := arg.GetI128()
			if !ok {
				continue
			}
			// Hi is signed, Lo is unsigned, and the value is Hi<<64 + Lo. An
			// implementation that reads Lo alone loses everything above the
			// 64-bit boundary.
			hi := big.NewInt(int64(parts.Hi))
			lo := new(big.Int).SetUint64(uint64(parts.Lo))
			value := new(big.Int).Add(new(big.Int).Lsh(hi, 64), lo)
			return reply{Value: map[string]any{
				"amount": value.String(),
				"called": called,
			}}
		}
		return reply{Absent: "no i128 argument in this contract call"}

	case "H1":
		res := result(txs[0])
		tr, ok := firstOpResult(res)
		if !ok {
			return reply{Absent: "the result carries no operation results"}
		}
		merge, ok := tr.GetAccountMergeResult()
		if !ok {
			return reply{Absent: fmt.Sprintf("the result arm is %v", tr.Type)}
		}
		balance, ok := merge.GetSourceAccountBalance()
		if !ok {
			return reply{Absent: "the merge result carries no transferred amount"}
		}
		return reply{Value: map[string]any{"amount_stroops": fmt.Sprintf("%d", int64(balance))}}

	case "H2":
		res := result(txs[0])
		pair, ok := res.Result.GetInnerResultPair()
		if !ok {
			return reply{Absent: fmt.Sprintf("the result arm is %v, not a fee bump", res.Result.Code)}
		}
		return reply{Value: map[string]any{
			"inner_fee_charged": fmt.Sprintf("%d", int64(pair.Result.FeeCharged)),
			"outer_fee_charged": fmt.Sprintf("%d", int64(res.FeeCharged)),
		}}

	case "H3":
		res := result(txs[0])
		tr, ok := firstOpResult(res)
		if !ok {
			return reply{Absent: "the result carries no operation results"}
		}
		if send, ok := tr.GetPathPaymentStrictSendResult(); ok {
			if success, ok := send.GetSuccess(); ok {
				return filled(success.Offers)
			}
		}
		if recv, ok := tr.GetPathPaymentStrictReceiveResult(); ok {
			if success, ok := recv.GetSuccess(); ok {
				return filled(success.Offers)
			}
		}
		if offer, ok := tr.GetManageSellOfferResult(); ok {
			if success, ok := offer.GetSuccess(); ok {
				return filled(success.OffersClaimed)
			}
		}
		if offer, ok := tr.GetManageBuyOfferResult(); ok {
			if success, ok := offer.GetSuccess(); ok {
				return filled(success.OffersClaimed)
			}
		}
		if offer, ok := tr.GetCreatePassiveSellOfferResult(); ok {
			if success, ok := offer.GetSuccess(); ok {
				return filled(success.OffersClaimed)
			}
		}
		return reply{Unasked: fmt.Sprintf("this adapter does not read trades from %v", tr.Type)}

	case "H6":
		res := result(txs[0])
		tr, ok := firstOpResult(res)
		if !ok {
			return reply{Absent: "the result carries no operation results"}
		}
		create, ok := tr.GetCreateClaimableBalanceResult()
		if !ok {
			return reply{Absent: fmt.Sprintf("the result arm is %v", tr.Type)}
		}
		id, ok := create.GetBalanceId()
		if !ok {
			return reply{Absent: "the result carries no balance id"}
		}
		raw, err := id.MarshalBinary()
		if err != nil {
			panic(fmt.Sprintf("balance id: %v", err))
		}
		// The strkey payload is the one-byte id type followed by the hash,
		// while the XDR discriminant is four bytes wide.
		encoded, err := strkey.Encode(strkey.VersionByteClaimableBalance, append([]byte{0}, raw[4:]...))
		if err != nil {
			panic(fmt.Sprintf("strkey: %v", err))
		}
		return reply{Value: map[string]any{"balance_id": encoded}}
	}

	return reply{Unasked: "this adapter asks this reader about amounts, results and muxed accounts only"}
}
