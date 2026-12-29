// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Subject: the ingestion layer, not the decoder underneath it.
//
// The other readers in this repository decode XDR and report what the bytes
// say. This one does something different and, for an indexer author, more to
// the point: it drives github.com/stellar/go-stellar-sdk/ingest, the layer that
// wallet-backend, stellar-etl and most of the ecosystem's own pipelines are
// built on, and reports what that layer derives. A question answered correctly
// by the decoder and wrongly by the layer above it is the shape of almost every
// ingestion defect ever filed.
//
// It is the nearest thing in this kit to replaying the corpus into an indexer.
// It is not that, and the difference is worth being exact about: a replay
// harness feeds ledgers to a running indexer and inspects the rows it wrote.
// This feeds transactions to the library that indexer calls and inspects what it
// returned. Narrower, and it needs no database, no service and no credentials.
package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"sort"
	"strings"
	"unicode"

	"github.com/stellar/go-stellar-sdk/ingest"
	"github.com/stellar/go-stellar-sdk/processors/token_transfer"
	"github.com/stellar/go-stellar-sdk/xdr"
)

// Testnet, because that is where the corpus was built. The passphrase decides
// how the token transfer processor names the native asset's contract.
const passphrase = "Test SDF Network ; September 2015"

type transaction struct {
	Hash     string `json:"hash"`
	Envelope string `json:"envelope"`
	Result   string `json:"result"`
	Meta     string `json:"meta"`
	FeeMeta  string `json:"fee_meta"`
	Ledger   uint32 `json:"ledger"`
}

type request struct {
	Shape        string        `json:"shape"`
	Primary      []string      `json:"primary"`
	Transactions []transaction `json:"transactions"`
}

type reply struct {
	Value       map[string]any `json:"value,omitempty"`
	Absent      string         `json:"absent,omitempty"`
	Unsupported string         `json:"unsupported,omitempty"`
	// Whose gap it is: unsupported is the library's, unasked is this adapter's.
	Unasked string `json:"unasked,omitempty"`
}

func main() {
	var req request
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		fmt.Fprintf(os.Stderr, "reading the request: %v\n", err)
		os.Exit(2)
	}
	defer func() {
		// A panic in the layer under test is a crash, and the runner wants to
		// hear about it rather than see a reply invented on its behalf.
		if r := recover(); r != nil {
			fmt.Fprintf(os.Stderr, "panic: %v\n", r)
			os.Exit(2)
		}
	}()
	emit(answer(req))
}

func emit(r reply) {
	// Written through one function that refuses an empty reply. With omitempty
	// on every field, a reply with nothing set serialises to {} and the bridge
	// reads it as a fault; failing here instead keeps a mistake in this file
	// from being reported as the subject crashing.
	if len(r.Value) == 0 && r.Absent == "" && r.Unsupported == "" && r.Unasked == "" {
		fmt.Fprintln(os.Stderr, "this reader produced an empty reply, which is its own bug")
		os.Exit(2)
	}
	if err := json.NewEncoder(os.Stdout).Encode(r); err != nil {
		fmt.Fprintf(os.Stderr, "writing the reply: %v\n", err)
		os.Exit(2)
	}
}

func decode(b64 string, into any) error {
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return err
	}
	return xdr.SafeUnmarshal(raw, into)
}

/**
 * One transaction, as the ingestion layer expects it.
 *
 * Every field of ingest.LedgerTransaction is exported, which invites exactly
 * this, and the Ledger field is documented only as read-only rather than as
 * required. Leaving it zero makes the layer dereference a nil union arm and
 * take the process down with a segmentation fault instead of returning an
 * error, so a minimal real one is built from the ledger sequence the fixture
 * carries. docs/candidates.md describes the crash; here it is avoided, because a
 * harness measuring its own misuse measures nothing.
 */
func ledgerTransaction(t transaction) (ingest.LedgerTransaction, error) {
	var env xdr.TransactionEnvelope
	if err := decode(t.Envelope, &env); err != nil {
		return ingest.LedgerTransaction{}, fmt.Errorf("envelope: %w", err)
	}
	var res xdr.TransactionResult
	if err := decode(t.Result, &res); err != nil {
		return ingest.LedgerTransaction{}, fmt.Errorf("result: %w", err)
	}
	var meta xdr.TransactionMeta
	if t.Meta != "" {
		if err := decode(t.Meta, &meta); err != nil {
			return ingest.LedgerTransaction{}, fmt.Errorf("meta: %w", err)
		}
	}
	var feeChanges xdr.LedgerEntryChanges
	if t.FeeMeta != "" {
		if err := decode(t.FeeMeta, &feeChanges); err != nil {
			return ingest.LedgerTransaction{}, fmt.Errorf("fee meta: %w", err)
		}
	}

	return ingest.LedgerTransaction{
		Index:         1,
		Envelope:      env,
		Result:        xdr.TransactionResultPair{Result: res},
		UnsafeMeta:    meta,
		FeeChanges:    feeChanges,
		LedgerVersion: 30,
		Ledger: xdr.LedgerCloseMeta{
			V: 1,
			V1: &xdr.LedgerCloseMetaV1{
				LedgerHeader: xdr.LedgerHeaderHistoryEntry{
					Header: xdr.LedgerHeader{
						LedgerVersion: 30,
						LedgerSeq:     xdr.Uint32(t.Ledger),
					},
				},
			},
		},
	}, nil
}

func unsupported(why string) reply { return reply{Unsupported: why} }
func unasked(why string) reply     { return reply{Unasked: why} }
func absent(why string) reply      { return reply{Absent: why} }
func value(v map[string]any) reply { return reply{Value: v} }

// transfers reduces the token transfer processor's output to the movements a
// question about amounts is actually asking after.
type transfer struct {
	From   string
	To     string
	Amount string
}

func transfersOf(tx ingest.LedgerTransaction) ([]transfer, error) {
	p := token_transfer.NewEventsProcessor(passphrase)
	events, err := p.EventsFromTransaction(tx)
	if err != nil {
		return nil, err
	}
	var out []transfer
	for _, e := range events.OperationEvents {
		if tr := e.GetTransfer(); tr != nil {
			out = append(out, transfer{From: tr.From, To: tr.To, Amount: tr.Amount})
			continue
		}
		if mn := e.GetMint(); mn != nil {
			out = append(out, transfer{To: mn.To, Amount: mn.Amount})
			continue
		}
		if bn := e.GetBurn(); bn != nil {
			out = append(out, transfer{From: bn.From, Amount: bn.Amount})
			continue
		}
		if cb := e.GetClawback(); cb != nil {
			out = append(out, transfer{From: cb.From, Amount: cb.Amount})
		}
	}
	return out, nil
}

// snake spells an XDR result code the way the corpus spells it: the generated
// String() carries the enum's own name in front of the arm, and the arm itself
// is CamelCase. Trimming a fixed number of characters gets one of the two codes
// here wrong, so the prefix to remove is named.
func snake(code, prefix string) string {
	trimmed := strings.TrimPrefix(code, prefix)
	// change_trust_cannot_delete is recorded as cannot_delete: the operation's
	// own name is already the question, not part of the answer.
	trimmed = strings.TrimPrefix(trimmed, "ChangeTrust")
	var out []rune
	for i, r := range trimmed {
		if i > 0 && r >= 'A' && r <= 'Z' {
			out = append(out, '_')
		}
		out = append(out, unicode.ToLower(r))
	}
	return string(out)
}

// entriesOfType counts the ledger entries of one type that the layer reports as
// changed, which is how an indexer learns what a transaction did.
func entriesOfType(tx ingest.LedgerTransaction, want xdr.LedgerEntryType) ([]ingest.Change, error) {
	changes, err := tx.GetChanges()
	if err != nil {
		return nil, err
	}
	var out []ingest.Change
	for _, c := range changes {
		if c.Type == want {
			out = append(out, c)
		}
	}
	return out, nil
}

// holding names what an account or trustline entry holds and how much of it. Any
// other entry has no name here.
func holding(e *xdr.LedgerEntry) (string, int64) {
	if e == nil {
		return "", 0
	}
	if a, ok := e.Data.GetAccount(); ok {
		return "native", int64(a.Balance)
	}
	if t, ok := e.Data.GetTrustLine(); ok {
		if t.Asset.Type == xdr.AssetTypeAssetTypePoolShare {
			return "pool_share", int64(t.Balance)
		}
		return t.Asset.ToAsset().StringCanonical(), int64(t.Balance)
	}
	return "", 0
}

func answer(req request) reply {
	if len(req.Transactions) == 0 {
		return unsupported("the request carries no transactions")
	}
	tx, err := ledgerTransaction(req.Transactions[0])
	if err != nil {
		panic(err.Error())
	}

	switch req.Shape {

	// Horizon's operation record for an account merge carries no amount; this
	// layer reports the transfer with the amount in it.
	case "H1":
		moves, err := transfersOf(tx)
		if err != nil {
			panic(fmt.Sprintf("token transfer processor: %v", err))
		}
		if len(moves) == 0 {
			return absent("the ingestion layer derived no transfer for this merge")
		}
		return value(map[string]any{"amount_stroops": moves[0].Amount})

	case "B1", "B2":
		moves, err := transfersOf(tx)
		if err != nil {
			panic(fmt.Sprintf("token transfer processor: %v", err))
		}
		if len(moves) == 0 {
			return absent("the ingestion layer derived no transfer for this payment")
		}
		return value(map[string]any{"stroops": moves[0].Amount})

	// A hundred payments whose sum passes the signed 64-bit ceiling. The layer
	// hands amounts back as decimal strings, so the question is whether they
	// still add up once an ingester adds them, which is the thing a totals
	// column in a database actually does.
	case "B5":
		moves, err := transfersOf(tx)
		if err != nil {
			panic(fmt.Sprintf("token transfer processor: %v", err))
		}
		if len(moves) == 0 {
			return absent("the ingestion layer derived no movements")
		}
		total := new(big.Int)
		for _, m := range moves {
			part, ok := new(big.Int).SetString(m.Amount, 10)
			if !ok {
				return absent(fmt.Sprintf("the layer reported an amount that is not a "+
					"decimal integer: %q", m.Amount))
			}
			total.Add(total, part)
		}
		return value(map[string]any{"total_stroops": total.String()})

	// The identity of a claimable balance, from the entry the operation created.
	case "H6":
		entries, err := entriesOfType(tx, xdr.LedgerEntryTypeClaimableBalance)
		if err != nil {
			panic(fmt.Sprintf("changes: %v", err))
		}
		for _, c := range entries {
			if c.Post == nil {
				continue
			}
			cb, ok := c.Post.Data.GetClaimableBalance()
			if !ok {
				continue
			}
			id, err := cb.BalanceId.EncodeToStrkey()
			if err != nil {
				panic(fmt.Sprintf("strkey: %v", err))
			}
			return value(map[string]any{"balance_id": id})
		}
		return absent("the ingestion layer reported no claimable balance entry created")

	// Which operation failed and why. The layer carries the result pair, so
	// unlike the REST API it can answer this.
	case "D5":
		results, ok := tx.Result.Result.OperationResults()
		if !ok {
			return absent("the result carries no operation results")
		}
		if len(results) == 0 {
			return absent("the result carries an empty list of operation results")
		}
		inner, ok := results[0].GetTr()
		if !ok {
			return absent(fmt.Sprintf("the operation result is %s, with no inner result",
				results[0].Code.String()))
		}
		// The layer carries the whole result pair, so unlike the REST API it can
		// say why the close was refused. Closable means the trustline could be
		// removed; a change_trust that failed says it could not.
		ct, ok := inner.GetChangeTrustResult()
		if !ok {
			return absent("this transaction's first operation is not a change_trust")
		}
		return value(map[string]any{
			// Both arms, which is what the question asks: the transaction's own
			// and the operation's. The layer carries the pair, so naming only
			// whether the close succeeded threw away the half that says why.
			"transaction_result": snake(tx.Result.Result.Result.Code.String(), "TransactionResultCode"),
			"operation_result":   snake(ct.Code.String(), "ChangeTrustResultCode"),
			"closable":           ct.Code == xdr.ChangeTrustResultCodeChangeTrustSuccess,
		})

	case "F7":
		moved, err := transfersOf(tx)
		if err != nil {
			return unsupported(fmt.Sprintf("token transfer processor: %v", err))
		}
		rendered := make([]string, 0, len(moved))
		for _, m := range moved {
			rendered = append(rendered, fmt.Sprintf("%s->%s:%s", m.From, m.To, m.Amount))
		}
		return value(map[string]any{
			// Which transfers, which is what the question asks. The count said
			// how many and left the parties and the amount in the bytes.
			"transfers":       rendered,
			"transfer_events": len(moved),
		})

	// The layer reports one movement per event and says which operation it came
	// from. An event from a host function call is contract movement; an event
	// from any other operation is classic movement. Nothing is read from the
	// envelope's amounts, because a classic payment already has its event.
	case "G1":
		events, err := token_transfer.NewEventsProcessor(passphrase).EventsFromTransaction(tx)
		if err != nil {
			panic(fmt.Sprintf("token transfer processor: %v", err))
		}
		contract, classic, counted := new(big.Int), new(big.Int), 0
		for _, e := range events.OperationEvents {
			var amount string
			switch {
			case e.GetTransfer() != nil:
				amount = e.GetTransfer().Amount
			case e.GetMint() != nil:
				amount = e.GetMint().Amount
			case e.GetBurn() != nil:
				amount = e.GetBurn().Amount
			case e.GetClawback() != nil:
				amount = e.GetClawback().Amount
			default:
				continue
			}
			n, ok := new(big.Int).SetString(amount, 10)
			if !ok {
				return absent(fmt.Sprintf("an event amount does not parse as an integer: %q", amount))
			}
			// The layer counts operations from one.
			op, ok := tx.GetOperation(e.Meta.GetOperationIndex() - 1)
			if !ok {
				return absent("an event names an operation this transaction does not have")
			}
			side := classic
			if op.Body.Type == xdr.OperationTypeInvokeHostFunction {
				side = contract
			}
			side.Add(side, n)
			counted++
		}
		return value(map[string]any{
			"total_movement":    new(big.Int).Add(contract, classic).String(),
			"contract_movement": contract.String(),
			"classic_movement":  classic.String(),
			"transfer_events":   counted,
		})

	// Both fields, from the result pair the layer carries.
	case "H2":
		if pair, ok := tx.Result.Result.Result.GetInnerResultPair(); ok {
			return value(map[string]any{
				"inner_fee_charged": fmt.Sprintf("%d", pair.Result.FeeCharged),
				"outer_fee_charged": fmt.Sprintf("%d", tx.Result.Result.FeeCharged),
			})
		}
		return absent("the result carries no inner result pair")

	// What moved, as the difference between the two halves of each Change.
	case "H4":
		changes, err := tx.GetOperationChanges(0)
		if err != nil {
			panic(fmt.Sprintf("changes: %v", err))
		}
		moved := []string{}
		for _, c := range changes {
			name, before := holding(c.Pre)
			after := int64(0)
			if c.Post != nil {
				name, after = holding(c.Post)
			}
			if name != "" && after != before {
				moved = append(moved, fmt.Sprintf("%s:%d", name, after-before))
			}
		}
		sort.Strings(moved)
		return value(map[string]any{"balances_moved": moved})
	}

	return unasked("this adapter asks about the shapes an ingestion pipeline derives, " +
		"not the whole corpus")
}
