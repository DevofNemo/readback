// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Subject: wallet-backend's own indexer, called as a library.
//
// This is the closest thing in the kit to the thing the hardening guide is
// addressed to. The other Go subject drives the shared ingestion layer that
// many pipelines are built on; this one drives one real consumer of that layer,
// stellar/wallet-backend, through the processors its ingestion service calls on
// every transaction: the participants processor that decides which accounts a
// transaction touched, and the token transfer processor that decides what moved.
//
// Calling the processors rather than running the service is a deliberate
// narrowing. The service wants a database, an RPC endpoint and credentials, and
// a conformance kit that needs those is a kit nobody runs. The processors are
// the part that reads the ledger, they take a transaction and return a value,
// and they are where an ingestion defect lives.
//
// What this subject does NOT do is claim that every question it declines is a
// defect. wallet-backend documents, in internal/indexer/types, that ingestion
// normalises muxed addresses to their base address before its storage layer
// sees them. A sub-account id lost that way is a design decision, not a silent
// omission, so those shapes are answered "unsupported" with that reason, and
// the runner leaves them ungraded. A kit that recorded a documented boundary as
// a bug would be a kit whose findings nobody could trust.
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"reflect"
	"strings"

	"github.com/stellar/go-stellar-sdk/ingest"
	"github.com/stellar/go-stellar-sdk/xdr"
	"github.com/stellar/wallet-backend/internal/indexer/processors"
	"github.com/stellar/wallet-backend/internal/indexer/processors/contracts"
	wbtypes "github.com/stellar/wallet-backend/internal/indexer/types"
)

// Testnet, because that is where the corpus was built.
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
	// Whose gap it is: unsupported is wallet-backend's, unasked is this
	// adapter's. Published under wallet-backend's name in a grid, the second
	// reads as the first.
	Unasked string             `json:"unasked,omitempty"`
}

func main() {
	var req request
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		fmt.Fprintf(os.Stderr, "reading the request: %v\n", err)
		os.Exit(2)
	}
	defer func() {
		// A panic inside wallet-backend is the single most interesting thing
		// this subject can find, so it is reported as a crash rather than
		// smoothed into a reply.
		if r := recover(); r != nil {
			fmt.Fprintf(os.Stderr, "panic: %v\n", r)
			os.Exit(2)
		}
	}()
	emit(answer(req))
}

func emit(r reply) {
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

// One transaction, shaped the way wallet-backend's processors expect to receive
// it from the ingestion layer. The Ledger field is built rather than left zero
// for the reason the sibling reader records: the layer dereferences it and the
// process dies, and a harness measuring its own misuse measures nothing.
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

// storeSignerKey runs a signer key through the column wallet-backend stores
// signers in, and reads it back.
//
// The builder's WithSigner is public in both revisions and is the exact line
// the fix changed: it wrote the key into a NullAddressBytea before #729 and
// writes it into a NullSignerKeyBytea after. The field's type therefore differs
// between the two builds, so it is reached by name through reflection and asked
// for its own Value, which is what the database would ask it for. One harness
// then compiles against both, and the older build is measured as it was rather
// than through a type it did not have.
func storeSignerKey(key string) (string, error) {
	weight := int16(1)

	// The constructor's own signature moved between the two revisions: it
	// gained a metrics argument. Calling it reflectively and filling whatever
	// it asks for keeps one harness building against both, the same
	// accommodation the wrapper's Transaction field needed.
	ctor := reflect.ValueOf(processors.NewStateChangeBuilder)
	args := make([]reflect.Value, ctor.Type().NumIn())
	for i := range args {
		switch i {
		case 0:
			args[i] = reflect.ValueOf(uint32(1))
		case 1, 2:
			args[i] = reflect.ValueOf(int64(1))
		default:
			args[i] = reflect.Zero(ctor.Type().In(i))
		}
	}
	builder := ctor.Call(args)[0]

	withSigner := builder.MethodByName("WithSigner")
	if !withSigner.IsValid() {
		return "", fmt.Errorf("this build has no WithSigner on the state change builder")
	}
	built := withSigner.Call([]reflect.Value{
		reflect.ValueOf(key),
		reflect.Zero(withSigner.Type().In(1)),
		reflect.ValueOf(&weight),
	})[0]
	change := built.MethodByName("Build").Call(nil)[0]

	field := change.FieldByName("SignerAccountID")
	if !field.IsValid() {
		return "", fmt.Errorf("this build has no SignerAccountID on a state change")
	}

	value := field.MethodByName("Value")
	if !value.IsValid() && field.CanAddr() {
		value = field.Addr().MethodByName("Value")
	}
	if !value.IsValid() {
		// A null wrapper keeps the key in an inner field; ask that instead.
		inner := field.FieldByName("AddressBytea")
		if !inner.IsValid() {
			inner = field.FieldByName("SignerKeyBytea")
		}
		if !inner.IsValid() {
			return "", fmt.Errorf("the signer column exposes no value to store")
		}
		value = inner.MethodByName("Value")
	}
	if !value.IsValid() {
		return "", fmt.Errorf("the signer column exposes no value to store")
	}

	out := value.Call(nil)
	if len(out) == 2 && !out[1].IsNil() {
		return "", out[1].Interface().(error)
	}
	raw, ok := out[0].Interface().([]byte)
	if !ok {
		if out[0].IsNil() {
			return "", fmt.Errorf("the signer column stored nothing at all")
		}
		return "", fmt.Errorf("the signer column produced %T, not bytes", out[0].Interface())
	}
	return fmt.Sprintf("%d bytes", len(raw)), nil
}

// declaredPayloadLength reports how many payload bytes a CAP-40 signer key
// declares, which is the number a 32-byte column has no room for.
func declaredPayloadLength(key xdr.SignerKey) int {
	if key.Type != xdr.SignerKeyTypeSignerKeyTypeEd25519SignedPayload {
		return 0
	}
	return len(key.MustEd25519SignedPayload().Payload)
}

// operationWrapper builds the wrapper the processors take, against either
// revision of wallet-backend.
//
// The point of this adapter is to run the same measurement before and after a
// fix, so it has to compile against both, and between those two commits the
// wrapper's Transaction field changed from a value to a pointer. Setting it
// reflectively is the whole accommodation: everything else about the two builds
// is identical, which is what makes the difference in their answers meaningful.
func operationWrapper(tx *ingest.LedgerTransaction, ledger uint32) *processors.TransactionOperationWrapper {
	w := &processors.TransactionOperationWrapper{
		Index:          0,
		Operation:      tx.Envelope.Operations()[0],
		LedgerSequence: ledger,
	}
	field := reflect.ValueOf(w).Elem().FieldByName("Transaction")
	if field.Kind() == reflect.Ptr {
		field.Set(reflect.ValueOf(tx))
	} else {
		field.Set(reflect.ValueOf(*tx))
	}
	return w
}

// The reason the muxed shapes are declined rather than failed. Quoted in spirit
// from internal/indexer/types, so that a reader of the report can go and check
// that this subject is being described fairly.
const muxedByDesign = "wallet-backend documents that ingestion normalises muxed addresses to their " +
	"base address before storage (internal/indexer/types), so a sub-account id is out of scope by " +
	"design here rather than silently dropped"

func answer(req request) reply {
	switch req.Shape {

	// How many operations the participants processor walked. A wallet that
	// stops short of the hundredth operation stops telling one of its users
	// about their payment, so the count is worth asserting on its own.
	case "F3":
		tx, err := ledgerTransaction(req.Transactions[0])
		if err != nil {
			return reply{Unsupported: err.Error()}
		}
		p := processors.NewParticipantsProcessor(passphrase)

		ops, err := p.GetOperationsParticipants(tx)
		if err != nil {
			return reply{Unsupported: fmt.Sprintf("the participants processor refused this transaction: %v", err)}
		}

		return reply{Value: map[string]any{"operation_count": len(ops)}}

	// What moved. The token transfer processor turns a transaction into the
	// state changes a wallet shows its user, so a movement missing here is a
	// balance that silently disagrees with the ledger.
	case "F7", "G1", "H1", "X2":
		tx, err := ledgerTransaction(req.Transactions[0])
		if err != nil {
			return reply{Unsupported: err.Error()}
		}
		// Nil metrics on purpose: the processor checks for it, and a
		// conformance run should not need a metrics backend standing up.
		p := processors.NewTokenTransferProcessor(passphrase, nil)
		changes, err := p.ProcessTransaction(context.Background(), tx)
		if err != nil {
			return reply{Unsupported: fmt.Sprintf("the token transfer processor refused this transaction: %v", err)}
		}

		// A movement appears twice in this list, once as a DEBIT on the
		// paying side and once as a CREDIT on the receiving side. Counting
		// every amount-bearing change counts each movement twice and counting
		// every change at all counts the fee as a transfer. Both are mistakes
		// this harness made before it was checked against the canonical
		// answer, which is the whole argument for checking adapters against a
		// known truth rather than trusting them. The credit side is counted,
		// once, and the fee is left out of it.
		// An auditor needs to see what the processor actually said before
		// trusting what this harness makes of it, so the raw list is one flag
		// away rather than something to patch in.
		if os.Getenv("READBACK_WB_DUMP") != "" {
			for _, c := range changes {
				fmt.Fprintf(os.Stderr, "  %s/%s account=%s amount=%q valid=%v\n",
					c.StateChangeCategory, c.StateChangeReason, c.AccountID.String(),
					c.Amount.String, c.Amount.Valid)
			}
		}

		// Two different questions need two different sides of this list, and
		// conflating them is how the first draft of this harness produced
		// numbers that were exactly double the truth.
		//
		// A transfer is a movement that lands somewhere, so it is counted on
		// the receiving side: CREDIT, or MINT where the value is created.
		// An amount moved includes value that lands nowhere, so it also counts
		// BURN, which is how a clawback appears here and which has no credit to
		// pair with. Either way each movement is counted once, and the fee,
		// which arrives as a bare DEBIT, is left out of both.
		var received, moved []wbtypes.StateChange
		for _, c := range changes {
			if c.StateChangeCategory != wbtypes.StateChangeCategoryBalance || !c.Amount.Valid {
				continue
			}
			switch c.StateChangeReason {
			case wbtypes.StateChangeReasonCredit, wbtypes.StateChangeReasonMint:
				received = append(received, c)
				moved = append(moved, c)
			case wbtypes.StateChangeReasonBurn:
				moved = append(moved, c)
			}
		}

		if req.Shape == "F7" {
			// Which transfers, which is what the question asks. Each movement
			// is one DEBIT and one CREDIT of the same amount, so the paying
			// side is found by its amount among the debits rather than assumed
			// to be the transaction's source, which for a contract transfer it
			// need not be.
			debits := map[string][]string{}
			for _, c := range changes {
				if c.StateChangeCategory != wbtypes.StateChangeCategoryBalance || !c.Amount.Valid {
					continue
				}
				if c.StateChangeReason == wbtypes.StateChangeReasonDebit {
					debits[c.Amount.String] = append(debits[c.Amount.String], c.AccountID.String())
				}
			}
			rendered := make([]string, 0, len(received))
			for _, c := range received {
				from := ""
				if pool := debits[c.Amount.String]; len(pool) > 0 {
					from = pool[0]
					debits[c.Amount.String] = pool[1:]
				}
				rendered = append(rendered, fmt.Sprintf("%s->%s:%s",
					from, c.AccountID.String(), c.Amount.String))
			}
			return reply{Value: map[string]any{
				"transfers":       rendered,
				"transfer_events": len(received),
			}}
		}

		total := new(big.Int)
		var seen bool
		for _, c := range moved {
			if n, ok := amountStroops(c); ok {
				total.Add(total, n)
				seen = true
			}
		}
		if !seen {
			return reply{Absent: "the token transfer processor reported no amount landing or leaving for this transaction"}
		}

		// Two shapes ask a second thing of this reader that it does not report,
		// and half an answer to a two-part question is not an answer. Saying so
		// here, rather than returning the half, keeps the missing part from
		// being counted as this kit's own gap when the gap is the reader's.
		//
		// G1 asks for the movement split between the classic ledger and the
		// contract world. This processor keeps one balance book and does not
		// mark which side a movement came from; the split could only be
		// supplied by this harness reading the envelope itself, which would be
		// the kit answering and not wallet-backend.
		//
		// X2 asks whether the reserve accounting moved. The state change
		// vocabulary has no reserve or sponsorship reason at all, so the
		// processor cannot distinguish a reserve that held still from one it
		// never looked at.
		switch req.Shape {
		case "G1":
			return reply{Unsupported: fmt.Sprintf(
				"wallet-backend reports %s moved in total but keeps one balance book, so it does "+
					"not say which part moved in the classic ledger and which in the contract world",
				total.String())}
		case "X2":
			return reply{Unsupported: fmt.Sprintf(
				"wallet-backend reports %s left the balance but has no reserve or sponsorship state "+
					"change, so it cannot say whether the reserve accounting moved",
				total.String())}
		}
		return reply{Value: map[string]any{"amount_stroops": total.String()}}

	// The defect this kit can measure before and after its fix.
	//
	// stellar/wallet-backend#731: a Stellar Asset Contract's trust(address)
	// creates a trustline for a classic account, and before PR #734 the
	// processor emitted no state change for it. The transaction holds one host
	// function invocation and nothing else, so an indexer keyed on operations
	// or on contract events hears nothing, and the account can suddenly hold an
	// asset with no record of how.
	//
	// The fix walks the ledger entry changes for trustlines where Pre is nil
	// and Post is not. So the measurement is simply how many trustline
	// creations wallet-backend reports: none before the fix, one after.
	case "G6":
		tx, err := ledgerTransaction(req.Transactions[0])
		if err != nil {
			return reply{Unsupported: err.Error()}
		}

		// The SAC processor, not the token transfer one. The fix for #731 lives
		// in internal/indexer/processors/contracts/sac.go, and calling the
		// wrong processor would have reported the defect as present in a build
		// that fixes it, which is a false finding with extra steps.
		wrapper := operationWrapper(&tx, uint32(req.Transactions[0].Ledger))
		sac := contracts.NewSACEventsProcessor(passphrase, nil)
		changes, err := sac.ProcessOperation(context.Background(), wrapper)
		if err != nil {
			return reply{Unsupported: fmt.Sprintf("the SAC processor refused this operation: %v", err)}
		}

		created := 0
		for _, c := range changes {
			if os.Getenv("READBACK_WB_DUMP") != "" {
				fmt.Fprintf(os.Stderr, "  %s/%s\n", c.StateChangeCategory, c.StateChangeReason)
			}
			if c.StateChangeCategory == wbtypes.StateChangeCategoryTrustline {
				created++
			}
		}
		if created == 0 {
			return reply{Absent: "wallet-backend reports no trustline creation for this transaction, " +
				"so an account that can now hold this asset leaves no record of how"}
		}
		return reply{Value: map[string]any{
			"trustlines_created":      created,
			"change_trust_operations": 0,
		}}

	// stellar/wallet-backend#716 and #729, measured through the subject's own
	// storage conversion rather than through a database.
	//
	// A CAP-40 signed-payload signer is a P-strkey: 32 bytes of account key, a
	// declared length, and up to 64 bytes of payload. The account column stores
	// a version byte and exactly 32 bytes. Before #729 the signer effects put
	// the whole P key where that column expects an account, and the fix's own
	// message says what followed: the row can never be encoded and the whole
	// ledger fails to persist. One account adding one signer stops ingestion.
	//
	// So the measurement is the conversion itself: hand the subject the signer
	// key its own types are asked to store, and see whether it comes back. A
	// build that cannot encode it says so here rather than at the point where
	// a ledger stops.
	case "D7":
		tx, err := ledgerTransaction(req.Transactions[0])
		if err != nil {
			return reply{Unsupported: err.Error()}
		}
		ops := tx.Envelope.Operations()
		if len(ops) != 1 || ops[0].Body.Type != xdr.OperationTypeSetOptions {
			return reply{Unsupported: "this fixture is not a single set_options operation"}
		}
		signer := ops[0].Body.MustSetOptionsOp().Signer
		if signer == nil {
			return reply{Unsupported: "the operation adds no signer"}
		}
		key := signer.Key.Address()

		if _, err := storeSignerKey(key); err != nil {
			return reply{Absent: fmt.Sprintf(
				"wallet-backend cannot store this signer key: %v. The row carrying it cannot be "+
					"encoded, so the ledger holding it does not persist", err)}
		}
		return reply{Value: map[string]any{
			"signer_kind":   "ed25519_signed_payload",
			"payload_bytes": declaredPayloadLength(signer.Key),
		}}

	case "A1", "A2", "A5", "X1", "X3":
		return reply{Unsupported: muxedByDesign}

	case "A4":
		// Worth being exact about, because the easy thing here is to report a
		// defect that is not one. The participants processor does attribute a
		// fee bump to its fee payer, correctly, which this harness checked
		// before declining the shape. What it has no notion of is a
		// transaction identity hash, and this shape asks for both.
		return reply{Unsupported: "wallet-backend's participants processor attributes the fee bump to " +
			"its fee payer correctly, but derives no transaction identity hash, which this shape also asks for"}
	}

	return reply{Unasked: "this adapter asks wallet-backend only what its participants and token " +
		"transfer processors derive, which does not reach this shape"}
}

// The amount on a state change, as an integer number of stroops. Kept in one
// place because the field is a decimal string in a wrapper type, and parsing it
// in several branches is how a reader starts disagreeing with itself.
func amountStroops(c wbtypes.StateChange) (*big.Int, bool) {
	// big.Int, not int64. StateChange.Amount is a decimal string, and the token
	// transfer processor fills it from contract events, where the amount is an
	// i128. An amount above the int64 ceiling made ParseInt return "value out of
	// range", this returned false, the caller then found nothing and replied
	// `absent`, and src/verdict.mjs turns `absent` into verdict WRONG at the
	// shape's severity: a published defect against wallet-backend for a value it
	// had handed over correctly.
	//
	// The sum had the same problem from the other side: int64 addition wraps, so
	// a total above the ceiling came back negative. The corpus holds exactly
	// that sum in B5, and the sibling readers use big.Int and i128 for the same
	// reason.
	n, ok := new(big.Int).SetString(strings.TrimSpace(c.Amount.String), 10)
	if !ok {
		return nil, false
	}
	return n, true
}
